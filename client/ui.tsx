import { useEffect, useState } from 'react'
import { LAYOUTS, LAYOUT_GROUPS } from '../shared/layouts.ts'
import type { Proposal } from '../shared/model.ts'
import { chroma, luminance } from '../shared/svg.ts'

const PATHS: Record<string, string> = {
  left: 'M19 12H5M11 6l-6 6 6 6',
  right: 'M5 12h14M13 6l6 6-6 6',
  up: 'M12 19V5M6 11l6-6 6 6',
  plus: 'M12 5v14M5 12h14',
  x: 'M6 6l12 12M18 6L6 18',
  star: 'M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8-4.2-4.1 5.8-.8z',
  undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 010 12h-3',
  redo: 'M15 14l5-5-5-5M20 9H10a6 6 0 000 12h3',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  paint: 'M4 20l1-4L16 5l3 3L8 19zM14 7l3 3',
  erase: 'M9 20h11M4.5 14.5l9-9 5.5 5.5-9 9H7z',
  pick: 'M15 4l5 5-3 3-5-5zM13.5 8.5L5 17v3h3l8.5-8.5',
  mirror: 'M12 3v18M8 7l-4 5 4 5zM16 7l4 5-4 5z',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4',
  check: 'M5 12l5 5 9-10',
  type: 'M5 7V5h14v2M12 5v14M9 19h6',
}

export function Icon({ name, size = 18, fill = false }: { name: keyof typeof PATHS | string; size?: number; fill?: boolean }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill={fill ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={PATHS[name]} />
    </svg>
  )
}

/** Black or white, whichever reads on this colour. */
export const inkOn = (hex: string) => (luminance(hex) > 0.42 ? '#0c0c0c' : '#ffffff')

const NEUTRAL = '#dcdcdc'

/** The colour a proposal is presented on: its own choice, else the most vivid colour of its base kit. */
export function posterColor(p: Pick<Proposal, 'backdrop' | 'colors' | 'base' | 'assign'>): string {
  if (p.backdrop) return p.backdrop
  const used = new Set([p.base, ...Object.values(p.assign)])
  let best = NEUTRAL
  let score = 0.12
  for (const c of p.colors) {
    if (!used.has(c.id)) continue
    const s = chroma(c.hex) * (0.35 + luminance(c.hex))
    if (s > score) {
      score = s
      best = c.hex
    }
  }
  return best
}

export const pad2 = (n: number) => String(n).padStart(2, '0')

/** Re-render every `ms` while `active`. */
export function useNow(active: boolean, ms = 1000): number {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!active) return
    const t = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(t)
  }, [active, ms])
  return now
}

export function elapsed(from: string, to: number): string {
  const s = Math.max(0, Math.floor((to - new Date(from).getTime()) / 1000))
  return `${pad2(Math.floor(s / 60))}:${pad2(s % 60)}`
}

/** A native select that looks like a bold word in a sentence. */
export function LayoutSelect({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  return (
    <select className="tselect" value={value} onChange={(e) => onChange(e.target.value)}>
      {LAYOUT_GROUPS.map((g) => (
        <optgroup key={g} label={g}>
          {LAYOUTS.filter((l) => l.group === g).map((l) => (
            <option key={l.id} value={l.id}>{l.name}</option>
          ))}
        </optgroup>
      ))}
    </select>
  )
}
