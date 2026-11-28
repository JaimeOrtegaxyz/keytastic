import { useMemo, useRef, useState } from 'react'
import type { KitState } from '../shared/model.ts'
import { renderSVG, svgSize } from '../shared/svg.ts'

/** The key under a point. Looks through anything drawn over the caps (grain, legends). */
function keyAt(x: number, y: number): string | null {
  for (const el of document.elementsFromPoint(x, y)) {
    const key = (el.closest('[data-key]') as HTMLElement | null)?.dataset.key
    if (key) return key
    if (el.classList.contains('board')) break
  }
  return null
}

/** Selecting keys and dragging the selection, in place of painting. */
export type Picking = {
  keys: string[] // the keys selected now
  onPick: (keys: string[]) => void
  /** The selection is being dragged: whole keys across and rows down since it was grabbed. `first` marks a new grab. */
  onSlide: (dx: number, dy: number, copy: boolean, first: boolean) => void
}

type Drag =
  | { kind: 'box'; x: number; y: number; at: string | null; held: string[]; cells: [string, DOMRect][]; reach: number; last: string }
  | { kind: 'slide'; x: number; y: number; unit: number; last: string; first: boolean }

/** Flat, paintable keyboard. Click or drag across keys; the parent decides what a touch does. */
export function Board(props: {
  kit: KitState
  layoutId: string
  legends: boolean
  onStroke?: (keyId: string, e: React.PointerEvent, first: boolean) => void
  onStrokeEnd?: () => void
  onHover?: (keyId: string | null) => void
  picking?: Picking
}) {
  const { kit, layoutId, legends, picking } = props
  // Soft shadows and grain are costly to redraw and do not change as keys are painted, so the drawing is three stacked
  // sheets and a stroke redraws only the caps. Each sheet keeps its object until its drawing changes: React writes the
  // markup again whenever it is handed a new one.
  const o = { legends, unit: 60, quality: 'full', hit: true } as const
  const under = useMemo(() => ({ __html: renderSVG(kit, layoutId, { ...o, layer: 'under' }) }), [kit.caseColor, layoutId])
  const caps = useMemo(() => ({ __html: renderSVG(kit, layoutId, { ...o, layer: 'caps' }) }), [kit, layoutId, legends])
  const over = useMemo(() => ({ __html: renderSVG(kit, layoutId, { ...o, layer: 'over' }) }), [layoutId])
  // the selection's rings are a sheet of their own, so selecting redraws nothing else
  const picked = picking?.keys.join() ?? ''
  const marks = useMemo(() => (picked ? { __html: renderSVG(kit, layoutId, { ...o, layer: 'marks', marks: picked.split(',') }) } : null), [picked, layoutId])
  const painting = useRef(false)
  const last = useRef<string | null>(null)
  const drag = useRef<Drag | null>(null)
  const [box, setBox] = useState<{ left: number; top: number; width: number; height: number } | null>(null)

  /** What a box drawn from the grab to this point selects: the key it started on and every key it reaches into. */
  const boxed = (d: Drag & { kind: 'box' }, x: number, y: number) => {
    const l = Math.min(d.x, x), r = Math.max(d.x, x), t = Math.min(d.y, y), b = Math.max(d.y, y)
    // a key is in once the box is well inside its cell: brushing the edge of the next row does not take it
    const hit = d.cells.filter(([k, c]) => k === d.at || (l < c.right - d.reach && r > c.left + d.reach && t < c.bottom - d.reach && b > c.top + d.reach)).map(([k]) => k)
    // with Shift the box flips the keys it covers: new ones join the selection, selected ones leave it
    return d.held.length ? [...d.held.filter((k) => !hit.includes(k)), ...hit.filter((k) => !d.held.includes(k))] : hit
  }

  return (
    <div
      className="board"
      onPointerDown={(e) => {
        if (e.button !== 0) return
        const k = keyAt(e.clientX, e.clientY)
        if (picking) {
          const el = e.currentTarget
          el.setPointerCapture(e.pointerId)
          const unit = el.getBoundingClientRect().width / svgSize(layoutId, { unit: 1, quality: 'full' }).width
          if (k && picking.keys.includes(k) && !e.shiftKey) {
            drag.current = { kind: 'slide', x: e.clientX, y: e.clientY, unit, last: '0,0,false', first: true }
            return
          }
          const cells = [...el.querySelectorAll<SVGGElement>('.key')].map((g) => [g.dataset.key!, g.getBoundingClientRect()] as [string, DOMRect])
          const d: Drag = { kind: 'box', x: e.clientX, y: e.clientY, at: k, held: e.shiftKey ? picking.keys : [], cells, reach: unit * 0.22, last: '' }
          drag.current = d
          const keys = boxed(d, e.clientX, e.clientY)
          d.last = keys.join()
          picking.onPick(keys)
          return
        }
        if (!k) return
        e.currentTarget.setPointerCapture(e.pointerId)
        painting.current = true
        last.current = k
        props.onStroke?.(k, e, true)
      }}
      onPointerMove={(e) => {
        const k = keyAt(e.clientX, e.clientY)
        props.onHover?.(k)
        const d = drag.current
        if (picking) e.currentTarget.style.cursor = d?.kind === 'slide' ? 'grabbing' : !d && k && picking.keys.includes(k) ? 'grab' : ''
        if (d && picking) {
          if (d.kind === 'slide') {
            const dx = Math.round((e.clientX - d.x) / d.unit)
            const dy = Math.round((e.clientY - d.y) / d.unit)
            const now = `${dx},${dy},${e.altKey}`
            if (now !== d.last) {
              d.last = now
              picking.onSlide(dx, dy, e.altKey, d.first)
              d.first = false
            }
          } else {
            const at = e.currentTarget.getBoundingClientRect()
            setBox({ left: Math.min(d.x, e.clientX) - at.left, top: Math.min(d.y, e.clientY) - at.top, width: Math.abs(e.clientX - d.x), height: Math.abs(e.clientY - d.y) })
            const keys = boxed(d, e.clientX, e.clientY)
            if (keys.join() !== d.last) {
              d.last = keys.join()
              picking.onPick(keys)
            }
          }
          return
        }
        if (painting.current && k && k !== last.current) {
          last.current = k
          props.onStroke?.(k, e, false)
        }
      }}
      onPointerUp={(e) => {
        if (drag.current) {
          drag.current = null
          setBox(null)
          e.currentTarget.style.cursor = ''
        }
        if (painting.current) props.onStrokeEnd?.()
        painting.current = false
        last.current = null
      }}
      onPointerLeave={() => props.onHover?.(null)}
    >
      <div className="sheet" dangerouslySetInnerHTML={under} />
      <div className="sheet" dangerouslySetInnerHTML={caps} />
      {marks && <div className="sheet marks" dangerouslySetInnerHTML={marks} />}
      <div className="sheet" dangerouslySetInnerHTML={over} />
      {box && <i className="marquee" style={box} />}
    </div>
  )
}

/** Static thumbnail. */
export function Thumb({ kit, layoutId, legends = false }: { kit: KitState; layoutId: string; legends?: boolean }) {
  const html = useMemo(() => renderSVG(kit, layoutId, { legends, unit: 30 }), [kit, layoutId, legends])
  return <div className="thumb" dangerouslySetInnerHTML={{ __html: html }} />
}
