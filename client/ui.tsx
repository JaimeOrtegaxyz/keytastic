import { useEffect, useState } from 'react'
import type { Proposal } from '../shared/model.ts'
import { chroma, luminance } from '../shared/svg.ts'
import left from '@material-symbols/svg-600/sharp/arrow_back.svg?raw'
import right from '@material-symbols/svg-600/sharp/arrow_forward.svg?raw'
import up from '@material-symbols/svg-600/sharp/arrow_upward.svg?raw'
import plus from '@material-symbols/svg-600/sharp/add.svg?raw'
import minus from '@material-symbols/svg-600/sharp/remove.svg?raw'
import x from '@material-symbols/svg-600/sharp/close.svg?raw'
import check from '@material-symbols/svg-600/sharp/check.svg?raw'
import star from '@material-symbols/svg-600/sharp/star.svg?raw'
import starFill from '@material-symbols/svg-600/sharp/star-fill.svg?raw'
import undo from '@material-symbols/svg-600/sharp/undo.svg?raw'
import redo from '@material-symbols/svg-600/sharp/redo.svg?raw'
import trash from '@material-symbols/svg-600/sharp/delete.svg?raw'
import download from '@material-symbols/svg-600/sharp/download.svg?raw'
import copy from '@material-symbols/svg-600/sharp/content_copy.svg?raw'
import paint from '@material-symbols/svg-600/sharp/edit.svg?raw'
import erase from '@material-symbols/svg-600/sharp/ink_eraser.svg?raw'
import pick from '@material-symbols/svg-600/sharp/colorize.svg?raw'
import move from '@material-symbols/svg-600/sharp/arrow_selector_tool.svg?raw'
import mirror from '@material-symbols/svg-600/sharp/flip.svg?raw'
import image from '@material-symbols/svg-600/sharp/image.svg?raw'
import search from '@material-symbols/svg-600/sharp/search.svg?raw'
import down from '@material-symbols/svg-600/sharp/keyboard_arrow_down.svg?raw'
import type_ from '@material-symbols/svg-600/sharp/keyboard.svg?raw'
import link from '@material-symbols/svg-600/sharp/link.svg?raw'

// Icons are Material Symbols, Sharp, weight 600: square terminals and mitred corners, as heavy as the type.
// To add one, import its file from the same folder (names: fonts.google.com/icons) and list it in ICONS.
const d = (svg: string) => svg.match(/ d="([^"]+)"/)?.[1] ?? ''
const ICONS: Record<string, string> = Object.fromEntries(
  Object.entries({ left, right, up, plus, minus, x, check, star, starFill, undo, redo, trash, download, copy, paint, erase, pick, move, mirror, image, search, down, type: type_, link }).map(([name, svg]) => [name, d(svg)]),
)

export function Icon({ name, size = 18, fill = false }: { name: string; size?: number; fill?: boolean }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 -960 960 960" fill="currentColor" aria-hidden>
      <path d={(fill && ICONS[`${name}Fill`]) || ICONS[name]} />
    </svg>
  )
}

/** Black or white, whichever reads on this colour. */
export const inkOn = (hex: string) => (luminance(hex) > 0.42 ? '#0a0c10' : '#ffffff')

const NEUTRAL = '#d3d8df'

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
