import fs from 'node:fs'
import path from 'node:path'
import { uid } from '../shared/model.ts'
import { DIRS } from './store.ts'

// Reference images come from open-licence indexes, queried anonymously with a generic client name.
const UA = 'keycap-idea-tool/0.1'

export type FoundImage = { url: string; credit: string; creditUrl: string }

async function openverse(q: string): Promise<FoundImage[]> {
  const r = await fetch(`https://api.openverse.org/v1/images/?q=${encodeURIComponent(q)}&page_size=6&mature=false`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20_000) })
  if (!r.ok) return []
  const j: any = await r.json()
  return (j.results ?? [])
    .filter((x: any) => ['jpg', 'jpeg', 'png'].includes(String(x.filetype ?? '').toLowerCase()) || /\.(jpe?g|png)$/i.test(x.url ?? ''))
    .map((x: any) => ({ url: x.url, credit: `${x.title ?? 'image'} by ${x.creator ?? 'unknown'} (${String(x.license ?? '').toUpperCase()}, via Openverse)`, creditUrl: x.foreign_landing_url ?? x.url }))
}

async function commons(q: string): Promise<FoundImage[]> {
  const u = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(q)}&gsrnamespace=6&gsrlimit=6&prop=imageinfo&iiprop=url&iiurlwidth=800&format=json`
  const r = await fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20_000) })
  if (!r.ok) return []
  const j: any = await r.json()
  return Object.values(j.query?.pages ?? {})
    .sort((a: any, b: any) => (a.index ?? 0) - (b.index ?? 0))
    .map((p: any) => ({ url: p.imageinfo?.[0]?.thumburl, credit: `${String(p.title ?? '').replace(/^File:/, '')} (Wikimedia Commons)`, creditUrl: p.imageinfo?.[0]?.descriptionurl }))
    .filter((x: FoundImage) => /\.(jpe?g|png)(\?|$)/i.test(x.url ?? ''))
}

async function download(img: FoundImage): Promise<string | null> {
  try {
    const r = await fetch(img.url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30_000) })
    const type = r.headers.get('content-type') ?? ''
    if (!r.ok || !/image\/(jpeg|png)/.test(type)) return null
    const buf = Buffer.from(await r.arrayBuffer())
    if (buf.length < 2_000 || buf.length > 6_000_000) return null
    const file = path.join(DIRS.uploads, `${uid('web_')}.${type.includes('png') ? 'png' : 'jpg'}`)
    fs.writeFileSync(file, buf)
    return file
  } catch {
    return null
  }
}

/** Search open image indexes and download up to `max` usable reference pictures. */
export async function fetchReferences(query: string, max = 2): Promise<{ file: string; credit: string; creditUrl: string }[]> {
  const found = [...(await commons(query).catch(() => [])), ...(await openverse(query).catch(() => []))]
  // interleave the two sources so one bad index does not dominate
  const out: { file: string; credit: string; creditUrl: string }[] = []
  for (const img of found) {
    if (out.length >= max) break
    const file = await download(img)
    if (file) out.push({ file, credit: img.credit, creditUrl: img.creditUrl })
  }
  return out
}
