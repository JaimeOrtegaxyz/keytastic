import { useMemo, useRef, useState } from 'react'
import type { KitState } from '../shared/model.ts'
import { renderSVG } from '../shared/svg.ts'

/** The key under a point. Looks through anything drawn over the caps (grain, legends). */
function keyAt(x: number, y: number): string | null {
  for (const el of document.elementsFromPoint(x, y)) {
    const key = (el.closest('[data-key]') as HTMLElement | null)?.dataset.key
    if (key) return key
    if (el.classList.contains('board')) break
  }
  return null
}

/** Flat, paintable keyboard. Click or drag across keys; the parent decides what a touch does. */
export function Board(props: {
  kit: KitState
  layoutId: string
  legends: boolean
  onStroke?: (keyId: string, e: React.PointerEvent, first: boolean) => void
  onStrokeEnd?: () => void
  onHover?: (keyId: string | null) => void
}) {
  const { kit, layoutId, legends } = props
  // soft shadows and grain are costly to redraw, so a drag across keys paints on the plain render and the full one returns on release
  const [dragging, setDragging] = useState(false)
  const html = useMemo(() => renderSVG(kit, layoutId, { legends, unit: 60, quality: dragging ? 'lite' : 'full', room: true, hit: true }), [kit, layoutId, legends, dragging])
  const painting = useRef(false)
  const last = useRef<string | null>(null)
  return (
    <div
      className="board"
      dangerouslySetInnerHTML={{ __html: html }}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        const k = keyAt(e.clientX, e.clientY)
        if (!k) return
        e.currentTarget.setPointerCapture(e.pointerId)
        painting.current = true
        last.current = k
        props.onStroke?.(k, e, true)
      }}
      onPointerMove={(e) => {
        const k = keyAt(e.clientX, e.clientY)
        props.onHover?.(k)
        if (painting.current && k && k !== last.current) {
          last.current = k
          setDragging(true)
          props.onStroke?.(k, e, false)
        }
      }}
      onPointerUp={() => {
        if (painting.current) props.onStrokeEnd?.()
        painting.current = false
        last.current = null
        setDragging(false)
      }}
      onPointerLeave={() => props.onHover?.(null)}
    />
  )
}

/** Static thumbnail. */
export function Thumb({ kit, layoutId, legends = false }: { kit: KitState; layoutId: string; legends?: boolean }) {
  const html = useMemo(() => renderSVG(kit, layoutId, { legends, unit: 30 }), [kit, layoutId, legends])
  return <div className="thumb" dangerouslySetInnerHTML={{ __html: html }} />
}
