import type { Proposal } from '../shared/model.ts'
import type { MakerId } from '../shared/stock.ts'

export type Job = {
  id: string
  kind: 'generate' | 'refine' | 'daily'
  title: string
  status: 'running' | 'done' | 'error'
  log: string[]
  startedAt: string
  endedAt?: string
  proposalIds: string[]
  error?: string
  expect?: number // how many proposals the job will make, when the server knows
}

export type Settings = {
  model: string
  critique: boolean
  colors: { mode: 'free' | 'prefer' | 'stock'; maker: MakerId }
  daily: { enabled: boolean; hour: number; minute: number; count: number; fromImages: number }
  launchd: { installed: boolean; loaded: boolean; plist: string }
  dailyState: { lastRun?: string; lastCount?: number; lastError?: string }
}

async function j<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init)
  const body = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(body.error ?? `${r.status} ${r.statusText}`)
  return body as T
}
const json = (method: string, body?: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) })

export const api = {
  list: () => j<Proposal[]>('/api/proposals'),
  get: (id: string) => j<Proposal>(`/api/proposals/${id}`),
  save: (p: Proposal) => j<Proposal>(`/api/proposals/${p.id}`, json('PUT', p)),
  create: (body: { name?: string; duplicateOf?: string } = {}) => j<Proposal>('/api/proposals', json('POST', body)),
  remove: (id: string) => j<{ ok: boolean }>(`/api/proposals/${id}`, { method: 'DELETE' }),
  jobs: () => j<Job[]>('/api/jobs'),
  generate: (body: { prompt: string; image?: string; variants: number }) => j<Job>('/api/generate', json('POST', body)),
  refine: (id: string, instruction: string, layout?: string) => j<Job>(`/api/proposals/${id}/refine`, json('POST', { instruction, layout })),
  upload: (file: Blob) => j<{ name: string; url: string }>('/api/upload', { method: 'POST', headers: { 'Content-Type': file.type || 'image/png' }, body: file }),
  settings: () => j<Settings>('/api/settings'),
  saveSettings: (s: Partial<Settings>) => j<Settings>('/api/settings', json('PUT', s)),
  runDaily: () => j<Job>('/api/daily/run', json('POST')),
}
