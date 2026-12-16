import fs from 'node:fs'
import type { MakerId } from '../shared/stock.ts'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { sanitize, type Proposal } from '../shared/model.ts'

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const DATA = path.join(ROOT, 'data')
export const DIRS = {
  proposals: path.join(DATA, 'proposals'),
  uploads: path.join(DATA, 'uploads'),
  tmp: path.join(DATA, 'tmp'),
  trash: path.join(DATA, 'trash'),
  logs: path.join(DATA, 'logs'),
}
for (const d of Object.values(DIRS)) fs.mkdirSync(d, { recursive: true })

const file = (id: string) => path.join(DIRS.proposals, `${id.replace(/[^a-zA-Z0-9_-]/g, '')}.json`)

export function listProposals(): Proposal[] {
  const out: Proposal[] = []
  for (const f of fs.readdirSync(DIRS.proposals)) {
    if (!f.endsWith('.json')) continue
    try {
      out.push(JSON.parse(fs.readFileSync(path.join(DIRS.proposals, f), 'utf8')))
    } catch {
      /* skip unreadable file */
    }
  }
  return out.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
}

export function getProposal(id: string): Proposal | null {
  try {
    return JSON.parse(fs.readFileSync(file(id), 'utf8'))
  } catch {
    return null
  }
}

export function saveProposal(p: Proposal): Proposal {
  sanitize(p)
  p.updatedAt = new Date().toISOString()
  const tmp = file(p.id) + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(p, null, 1))
  fs.renameSync(tmp, file(p.id))
  return p
}

/** Deleting moves the file to data/trash so nothing is ever lost. */
export function trashProposal(id: string): boolean {
  if (!fs.existsSync(file(id))) return false
  fs.renameSync(file(id), path.join(DIRS.trash, `${Date.now()}-${path.basename(file(id))}`))
  return true
}

export type Settings = {
  model: string // '' = Claude Code default
  critique: boolean
  /** How new designs pick colours: freely, leaning on a maker's stock colours, or from them only. */
  colors: { mode: 'free' | 'prefer' | 'stock'; maker: MakerId }
  daily: { enabled: boolean; hour: number; minute: number; count: number; fromImages: number }
}

const DEFAULTS: Settings = {
  model: '',
  critique: true,
  colors: { mode: 'free', maker: 'gmk' },
  daily: { enabled: false, hour: 9, minute: 0, count: 3, fromImages: 1 },
}
const settingsFile = path.join(DATA, 'settings.json')

export function getSettings(): Settings {
  try {
    const s = JSON.parse(fs.readFileSync(settingsFile, 'utf8'))
    return { ...DEFAULTS, ...s, colors: { ...DEFAULTS.colors, ...(s.colors ?? {}) }, daily: { ...DEFAULTS.daily, ...(s.daily ?? {}) } }
  } catch {
    return structuredClone(DEFAULTS)
  }
}

export function saveSettings(s: Settings): Settings {
  fs.writeFileSync(settingsFile, JSON.stringify(s, null, 1))
  return s
}
