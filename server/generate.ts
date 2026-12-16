import fs from 'node:fs'
import { nearestStock } from '../shared/stock.ts'
import path from 'node:path'
import { Resvg } from '@resvg/resvg-js'
import { KEYS } from '../shared/keys.ts'
import { LAYOUT_BY_ID } from '../shared/layouts.ts'
import { kitState, uid, type Addon, type Color, type KitState, type Proposal, type Source } from '../shared/model.ts'
import { luminance, renderSheet } from '../shared/svg.ts'
import { parseJson, runClaude } from './claude.ts'
import { critiquePrompt, designPrompt, refinePrompt } from './prompts.ts'
import { DIRS, getSettings, saveProposal } from './store.ts'

export type Log = (line: string) => void

type RawGroup = { color: string; keys: string[] }
type RawDesign = {
  name?: string
  concept?: string
  palette?: { id: string; name?: string; hex: string; legend?: string | null }[]
  base?: string
  groups?: RawGroup[]
  addons?: { name?: string; note?: string; groups?: RawGroup[] }[]
  case?: string
}

const isHex = (s: unknown): s is string => typeof s === 'string' && /^#[0-9a-fA-F]{6}$/.test(s)

/** Model output -> kit state. Unknown keys and colours are dropped and reported. */
/** With generation set to stock colours only, every colour is moved onto the maker's nearest stock plastic. */
function toStock(kit: KitState): KitState {
  const { mode, maker } = getSettings().colors
  if (mode !== 'stock') return kit
  for (const c of kit.colors) {
    c.hex = nearestStock(c.hex, maker).hex
    c.legend = nearestStock(c.legend, maker).hex
  }
  return kit
}
/** A design made against a maker's stock is measured against that maker in the editor. */
const stockMaker = (): Partial<Proposal> => {
  const { mode, maker } = getSettings().colors
  return mode === 'free' ? {} : { maker }
}

export function rawToKit(raw: RawDesign, log: Log = () => {}): KitState {
  const colors: Color[] = []
  for (const c of raw.palette ?? []) {
    if (!c?.id || !isHex(c.hex) || colors.some((x) => x.id === c.id)) continue
    const fallback = luminance(c.hex) > 0.5 ? '#2b2b2b' : '#f2f0ea'
    colors.push({ id: String(c.id), name: c.name || c.id, hex: c.hex.toLowerCase(), legend: isHex(c.legend) ? c.legend.toLowerCase() : fallback, showLegend: c.legend !== null })
  }
  if (!colors.length) throw new Error('design has no usable palette')
  const ids = new Set(colors.map((c) => c.id))
  const base = raw.base && ids.has(raw.base) ? raw.base : colors[0].id
  const bad: string[] = []
  const toMap = (groups: RawGroup[] | undefined) => {
    const m: Record<string, string> = {}
    for (const g of groups ?? []) {
      if (!ids.has(g?.color)) continue
      for (const key of g.keys ?? []) {
        const id = String(key).toLowerCase()
        if (KEYS[id]) m[id] = g.color
        else bad.push(String(key))
      }
    }
    return m
  }
  const assign = toMap(raw.groups)
  for (const [key, col] of Object.entries(assign)) if (col === base) delete assign[key]
  const addons: Addon[] = (raw.addons ?? [])
    .map((a) => ({ id: uid('a_'), name: a.name || 'Add-on', note: a.note, enabled: false, overrides: toMap(a.groups) }))
    .filter((a) => Object.keys(a.overrides).length)
  if (bad.length) log(`ignored unknown keys: ${[...new Set(bad)].join(', ')}`)
  return { colors, base, assign, addons, caseColor: isHex(raw.case) ? raw.case.toLowerCase() : '#d9d5cc' }
}

/** Kit state -> the compact shape the model reads and writes. */
export function kitToRaw(p: KitState & { name?: string; concept?: string }): RawDesign {
  const group = (m: Record<string, string>): RawGroup[] => {
    const by: Record<string, string[]> = {}
    for (const [key, col] of Object.entries(m)) (by[col] ??= []).push(key)
    return Object.entries(by).map(([color, keys]) => ({ color, keys }))
  }
  return {
    name: p.name,
    concept: p.concept,
    palette: p.colors.map((c) => ({ id: c.id, name: c.name, hex: c.hex, legend: c.showLegend ? c.legend : null })),
    base: p.base,
    groups: group(p.assign),
    addons: p.addons.map((a) => ({ name: a.name, note: a.note, groups: group(a.overrides) })),
    case: p.caseColor,
  }
}

function sheetLayouts(focus: string): string[] {
  const ids = ['tkl', '65', '60', '40']
  return ids.includes(focus) || !LAYOUT_BY_ID[focus] ? ids : [focus, ...ids]
}

export function renderPng(kit: KitState, focus: string): string {
  const svg = renderSheet(kit, sheetLayouts(focus), 34)
  const file = path.join(DIRS.tmp, `${uid('r_')}.png`)
  fs.writeFileSync(file, new Resvg(svg).render().asPng())
  return file
}

export type GenerateInput = {
  subject: string
  images?: string[] // absolute paths
  variants?: number
  focus?: string
  source: Source
  critique?: boolean
}

/** prompt and/or image -> N designs -> render -> art-director pass -> saved proposals (best first). */
export async function generate(input: GenerateInput, log: Log): Promise<Proposal[]> {
  const variants = Math.max(1, Math.min(4, input.variants ?? 3))
  const focus = input.focus && LAYOUT_BY_ID[input.focus] ? input.focus : 'tkl'
  const images = input.images ?? []
  const critique = input.critique ?? getSettings().critique

  log(`drafting ${variants} design${variants > 1 ? 's' : ''}${images.length ? ' from the reference image' : ''}…`)
  const reply = await runClaude(designPrompt({ subject: input.subject, variants, focus, images }), { read: images.length > 0 })
  const parsed = parseJson<{ designs?: RawDesign[] }>(reply)
  const drafts = (parsed.designs ?? (Array.isArray(parsed) ? parsed : [parsed as RawDesign])).slice(0, variants)
  if (!drafts.length) throw new Error('the model returned no designs')
  log(`got ${drafts.length} draft${drafts.length > 1 ? 's' : ''}: ${drafts.map((d) => d.name).join(', ')}`)

  const results = await Promise.all(
    drafts.map(async (draft, i) => {
      let raw = draft
      let score = 0
      let notes = ''
      let kit: KitState
      try {
        kit = rawToKit(raw, log)
      } catch (e: any) {
        log(`draft ${i + 1} unusable: ${e.message}`)
        return null
      }
      if (critique) {
        try {
          const image = renderPng(kit, focus)
          const r = parseJson<{ score?: number; notes?: string; design?: RawDesign }>(
            await runClaude(critiquePrompt({ subject: input.subject || raw.concept || raw.name || '', focus, design: raw, image }), { read: true }),
          )
          fs.rmSync(image, { force: true })
          if (r.design) {
            const revised = rawToKit(r.design, log)
            kit = revised
            raw = { ...raw, ...r.design }
          }
          score = Number(r.score) || 0
          notes = r.notes ?? ''
          log(`"${raw.name}" reviewed: ${score}/10. ${notes}`)
        } catch (e: any) {
          log(`review of "${raw.name}" failed (${e.message}); keeping the draft`)
        }
      }
      const now = new Date().toISOString()
      const p: Proposal = {
        ...toStock(kit),
        ...stockMaker(),
        id: uid('p_'),
        name: raw.name || input.subject.slice(0, 40) || 'Untitled',
        concept: raw.concept || '',
        createdAt: now,
        updatedAt: now,
        source: input.source,
        starred: false,
        seen: false,
        focus,
        snapshots: [],
      }
      return { p, score }
    }),
  )
  const ok = results.filter((r): r is { p: Proposal; score: number } => !!r).sort((a, b) => b.score - a.score)
  if (!ok.length) throw new Error('no usable design came back')
  // newest-first ordering in the gallery should put the best variant first
  ok.forEach((r, i) => {
    r.p.createdAt = new Date(Date.now() - i).toISOString()
    saveProposal(r.p)
  })
  log(`saved ${ok.length} proposal${ok.length > 1 ? 's' : ''}`)
  return ok.map((r) => r.p)
}

/**
 * Apply a natural-language change to an existing proposal; the previous state becomes a snapshot.
 * `view` is the layout the request was made on: it is added to the render the model looks at.
 */
export async function refine(p: Proposal, instruction: string, log: Log, view?: string): Promise<Proposal> {
  log('rendering the current design…')
  const image = renderPng(p, view && LAYOUT_BY_ID[view] ? view : p.focus)
  const r = parseJson<{ notes?: string; design?: RawDesign }>(
    await runClaude(refinePrompt({ instruction, focus: p.focus, design: kitToRaw(p), image }), { read: true }),
  )
  fs.rmSync(image, { force: true })
  if (!r.design) throw new Error('the model returned no design')
  const kit = toStock(rawToKit(r.design, log))
  // keep add-on enabled flags by name
  for (const a of kit.addons) a.enabled = p.addons.find((x) => x.name === a.name)?.enabled ?? false
  p.snapshots.unshift({ id: uid('s_'), name: `Before: ${instruction.slice(0, 50)}`, at: new Date().toISOString(), state: kitState(p) })
  Object.assign(p, kit)
  if (r.design.concept) p.concept = r.design.concept
  log(r.notes ?? 'updated')
  return saveProposal(p)
}
