import express from 'express'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { createServer as createVite } from 'vite'
import { blankProposal, uid, type Proposal } from '../shared/model.ts'
import { dailyState, fileLog, runDaily } from './daily.ts'
import { generate, refine } from './generate.ts'
import { installDaily, launchdStatus, uninstallDaily } from './launchd.ts'
import { DIRS, ROOT, getProposal, getSettings, listProposals, saveProposal, saveSettings, trashProposal } from './store.ts'

const PORT = Number(process.env.PORT) || 4747
const app = express()
app.use(express.json({ limit: '8mb' }))

// ---- jobs: long-running Claude work, polled by the UI ----
type Job = { id: string; kind: 'generate' | 'refine' | 'daily'; title: string; status: 'running' | 'done' | 'error'; log: string[]; startedAt: string; endedAt?: string; proposalIds: string[]; error?: string; expect?: number }
const jobs: Job[] = []

/** `expect`: how many proposals the job will make, so the gallery can hold a place for each. */
function startJob(kind: Job['kind'], title: string, work: (log: (l: string) => void) => Promise<Proposal[]>, expect?: number): Job {
  const job: Job = { id: uid('j_'), kind, title, status: 'running', log: [], startedAt: new Date().toISOString(), proposalIds: [], expect }
  jobs.unshift(job)
  jobs.length = Math.min(jobs.length, 30)
  work((l) => job.log.push(l))
    .then((ps) => {
      job.proposalIds = ps.map((p) => p.id)
      job.status = 'done'
    })
    .catch((e) => {
      job.status = 'error'
      job.error = String(e?.message ?? e)
      job.log.push(`failed: ${job.error}`)
    })
    .finally(() => (job.endedAt = new Date().toISOString()))
  return job
}

app.get('/healthz', (_req, res) => res.json({ ok: true }))
app.get('/api/jobs', (_req, res) => res.json(jobs))

// ---- proposals ----
app.get('/api/proposals', (_req, res) => {
  // the gallery does not need snapshot payloads
  res.json(listProposals().map((p) => ({ ...p, snapshots: p.snapshots.map((s) => ({ id: s.id, name: s.name, at: s.at })) })))
})
app.get('/api/proposals/:id', (req, res) => {
  const p = getProposal(req.params.id)
  p ? res.json(p) : res.status(404).json({ error: 'not found' })
})
app.post('/api/proposals', (req, res) => {
  const from = req.body?.duplicateOf ? getProposal(req.body.duplicateOf) : null
  const now = new Date().toISOString()
  const p: Proposal = from
    ? { ...structuredClone(from), id: uid('p_'), name: `${from.name} copy`, createdAt: now, starred: false, seen: true, snapshots: [], source: { ...from.source, kind: 'manual' } }
    : blankProposal(req.body?.name || 'Untitled')
  res.json(saveProposal(p))
})
app.put('/api/proposals/:id', (req, res) => {
  const p = req.body as Proposal
  if (!p || p.id !== req.params.id || !Array.isArray(p.colors)) return res.status(400).json({ error: 'bad proposal' })
  res.json(saveProposal(p))
})
app.delete('/api/proposals/:id', (req, res) => res.json({ ok: trashProposal(req.params.id) }))

// ---- images ----
app.post('/api/upload', express.raw({ type: 'image/*', limit: '20mb' }), (req, res) => {
  const type = String(req.headers['content-type'] ?? '')
  const ext = type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : type.includes('gif') ? 'gif' : 'jpg'
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'no image' })
  const name = `${uid('up_')}.${ext}`
  fs.writeFileSync(path.join(DIRS.uploads, name), req.body)
  res.json({ name, url: `/uploads/${name}` })
})
app.use('/uploads', express.static(DIRS.uploads))

// ---- AI ----
app.post('/api/generate', (req, res) => {
  // every design is one kit drawn for all layouts, so there is no layout to choose here
  const { prompt = '', image, variants = 3 } = req.body ?? {}
  if (!String(prompt).trim() && !image) return res.status(400).json({ error: 'give a prompt or an image' })
  const file = image ? path.join(DIRS.uploads, path.basename(String(image))) : null
  if (file && !fs.existsSync(file)) return res.status(400).json({ error: 'image not found' })
  const job = startJob(
    'generate',
    String(prompt).trim().slice(0, 60) || 'From image',
    (log) => generate({ subject: String(prompt).trim(), images: file ? [file] : [], variants, source: { kind: file ? 'image' : 'prompt', prompt: String(prompt).trim() || undefined, image: file ? `/uploads/${path.basename(file)}` : undefined } }, log),
    Math.max(1, Math.min(4, Number(variants) || 3)),
  )
  res.json(job)
})
app.post('/api/proposals/:id/refine', (req, res) => {
  const p = getProposal(req.params.id)
  const instruction = String(req.body?.instruction ?? '').trim()
  if (!p || !instruction) return res.status(400).json({ error: 'need a proposal and an instruction' })
  // `layout`: the one on screen in the editor; it joins the render the model reviews
  res.json(startJob('refine', `${p.name}: ${instruction.slice(0, 50)}`, async (log) => [await refine(p, instruction, log, String(req.body?.layout ?? ''))]))
})

// ---- settings and the daily scout ----
const settingsView = () => ({ ...getSettings(), launchd: launchdStatus(), dailyState: dailyState() })
app.get('/api/settings', (_req, res) => res.json(settingsView()))
app.put('/api/settings', (req, res) => {
  try {
    const cur = getSettings()
    const next = { ...cur, ...req.body, colors: { ...cur.colors, ...(req.body?.colors ?? {}) }, daily: { ...cur.daily, ...(req.body?.daily ?? {}) } }
    delete (next as any).launchd
    delete (next as any).dailyState
    saveSettings(next)
    if (next.daily.enabled) installDaily(next.daily.hour, next.daily.minute)
    else uninstallDaily()
    res.json(settingsView())
  } catch (e: any) {
    res.status(500).json({ error: String(e?.message ?? e) })
  }
})
app.post('/api/daily/run', (_req, res) => {
  if (jobs.some((j) => j.kind === 'daily' && j.status === 'running')) return res.status(409).json({ error: 'a daily run is already in progress' })
  const flog = fileLog(`daily-${new Date().toLocaleDateString('en-CA')}.log`)
  res.json(startJob('daily', 'Daily scout (manual run)', (log) => runDaily((l) => (log(l), flog(l)), { force: true }), getSettings().daily.count))
})

// ---- client ----
// hot reload shares the app's own port, so the whole app is one listener
const server = http.createServer(app)
const vite = await createVite({ configFile: path.join(ROOT, 'vite.config.ts'), server: { middlewareMode: true, hmr: { server } }, appType: 'spa' })
app.use(vite.middlewares)

server.listen(PORT, () => console.log(`keytastic running at http://localhost:${PORT}`))
