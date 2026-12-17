// The app's own controls. A few ideas run through all of them:
//   - numbers roll to their new value instead of swapping (Roll)
//   - things swell toward the pointer and settle behind it (useProximity: tool dock, layout dial, bar sliders)
//   - a control opens as one object instead of spawning a popup (Seek, Confirm)
//   - a list changes as one move, never a cut: what stays glides, what leaves sinks, what arrives comes up in order (Flip)
import { Component, createRef, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { LAYOUTS, LAYOUT_BY_ID } from '../shared/layouts.ts'
import { Icon, pad2 } from './ui.tsx'

// ---------- rolling numbers ----------

// two spare cells above 0 and below 9, so a wrap (9 to 0) keeps rolling the same way and an overshoot never shows a gap
const CELLS = [8, 9, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0, 1]

function Digit({ d, i }: { d: number; i: number }) {
  const [row, setRow] = useState(d + 2)
  const [still, setStill] = useState(true)
  const prev = useRef(d)
  useLayoutEffect(() => {
    const from = prev.current
    if (from === d) return
    prev.current = d
    setStill(false)
    // the short way round: 9 to 0 rolls on to the spare 0, 0 to 9 rolls back to the spare 9
    setRow(from - d > 5 ? 12 : d - from > 5 ? 1 : d + 2)
  }, [d])
  return (
    <span className="roll-d" style={{ '--i': i } as React.CSSProperties}>
      <span className="roll-0">0</span>
      <span
        className={`roll-col ${still ? 'still' : ''}`}
        style={{ '--row': row } as React.CSSProperties}
        onTransitionEnd={() => {
          if (row === 12 || row === 1) {
            setStill(true) // step back from the spare cell to the real one, unseen
            setRow(d + 2)
          }
        }}
      >
        {CELLS.map((n, k) => (
          <span key={k}>{n}</span>
        ))}
      </span>
    </span>
  )
}

/** A number whose digits roll like an odometer, each column on its own, the ones first. */
export function Roll({ value, pad = 0, className = '' }: { value: number | string; pad?: number; className?: string }) {
  const text = typeof value === 'number' ? String(Math.max(0, Math.round(value))).padStart(pad, '0') : value
  const chars = [...text]
  return (
    <span className={`roll ${className}`}>
      <span className="sr">{text}</span>
      {chars.map((ch, k) => {
        const fromEnd = chars.length - 1 - k
        return /\d/.test(ch) ? <Digit key={`d${fromEnd}`} d={Number(ch)} i={fromEnd} /> : <span key={`c${fromEnd}`} aria-hidden>{ch}</span>
      })}
    </span>
  )
}

// ---------- proximity ----------

/**
 * Sets --p (0 to 1) on every `selector` inside the returned ref's element: 1 under the pointer, falling off
 * over `reach` pixels to either side. CSS decides what --p means: a taller bar, a bigger icon.
 */
export function useProximity<T extends HTMLElement>(selector: string, reach = 80) {
  // a callback ref: the element may mount long after the component does
  const [el, ref] = useState<T | null>(null)
  useEffect(() => {
    if (!el) return
    let frame = 0
    let x = 0
    let inside = false
    const paint = () => {
      frame = 0
      for (const item of el.querySelectorAll<HTMLElement>(selector)) {
        if (!inside) {
          item.style.removeProperty('--p')
          continue
        }
        const r = item.getBoundingClientRect()
        const d = Math.abs(x - (r.left + r.width / 2)) / reach
        item.style.setProperty('--p', d >= 1 ? '0' : ((1 + Math.cos(Math.PI * d)) / 2).toFixed(3))
      }
    }
    const queue = () => (frame ||= requestAnimationFrame(paint))
    const move = (e: PointerEvent) => {
      x = e.clientX
      inside = true
      queue()
    }
    const leave = () => {
      inside = false
      queue()
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerleave', leave)
    el.addEventListener('pointercancel', leave)
    return () => {
      cancelAnimationFrame(frame)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerleave', leave)
      el.removeEventListener('pointercancel', leave)
    }
  }, [el, selector, reach])
  return ref
}

// ---------- layout dial ----------

/** Short names for the families under the dial. */
const FAMILY: Record<string, string> = { Large: 'Full', Compact: '75/65' }

/**
 * The layout slider: a tape with one tall tick per layout and a gap between families. The readout follows the
 * pointer, a drag scrubs through the layouts, and the ticks rise toward the hand.
 */
export function LayoutDial({ layoutId, onChange, className = '' }: { layoutId: string; onChange: (id: string) => void; className?: string }) {
  const [peek, setPeek] = useState<string | null>(null)
  const track = useProximity<HTMLDivElement>('.tick', 46)
  const layout = LAYOUT_BY_ID[layoutId] ?? LAYOUT_BY_ID.tkl
  const index = LAYOUTS.indexOf(layout)
  const shown = (peek && LAYOUT_BY_ID[peek]) || layout
  const step = (by: number) => onChange(LAYOUTS[(index + by + LAYOUTS.length) % LAYOUTS.length].id)
  return (
    <div className={`dial-wrap ${className}`}>
    <div className="dial">
      <div className={`dial-now ${shown.id !== layout.id ? 'peek' : ''}`}>
        <Roll className="dial-num" value={LAYOUTS.indexOf(shown) + 1} pad={2} />
        <div className="dial-label">
          <span className="dial-of">/{LAYOUTS.length}</span>
          <span className="dial-name">
            {shown.name}
            <small>
              <Roll value={shown.keys.length} /> keys
            </small>
          </span>
        </div>
      </div>
      <div className="dial-track" ref={track} role="group" aria-label="Layout" onPointerLeave={() => setPeek(null)}>
        {LAYOUTS.map((l, i) => {
          const first = i === 0 || LAYOUTS[i - 1].group !== l.group
          return (
            <button
              key={l.id}
              type="button"
              className={`stop ${l.id === layout.id ? 'on' : ''} ${i <= index ? 'past' : ''} ${first ? 'first' : ''} ${l.group === shown.group ? 'in' : ''}`}
              aria-label={l.name}
              aria-pressed={l.id === layout.id}
              onPointerDown={(e) => {
                // a touch captures its target; let go so a drag can cross to the next tick
                if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
                onChange(l.id)
              }}
              onPointerEnter={(e) => {
                setPeek(l.id)
                if (e.buttons === 1) onChange(l.id) // dragging along the dial scrubs through the layouts
              }}
              onClick={() => onChange(l.id)}
            >
              <span className="ticks">
                <i className="tick" />
                <i className="tick" />
                <i className="tick major" />
                <i className="tick" />
              </span>
              {first && <span className="family">{FAMILY[l.group] ?? l.group}</span>}
            </button>
          )
        })}
      </div>
      <div className="dial-nav">
        <button type="button" className="circle dashed" data-tip="Previous layout · ←" aria-label="Previous layout" onClick={() => step(-1)}><Icon name="left" /></button>
        <button type="button" className="circle solid" data-tip="Next layout · →" aria-label="Next layout" onClick={() => step(1)}><Icon name="right" /></button>
      </div>
    </div>
    </div>
  )
}

/** One layout for the whole app: the gallery and the editor show the same one, and remember it. */
export function useLayoutId(): [string, React.Dispatch<React.SetStateAction<string>>] {
  const [id, setId] = useState(() => {
    const saved = localStorage.getItem('kp.layout')
    return saved && LAYOUT_BY_ID[saved] ? saved : 'tkl'
  })
  useEffect(() => localStorage.setItem('kp.layout', id), [id])
  return [id, setId]
}

// ---------- bar slider ----------

/** A range made of thin bars with no thumb: the filled ones are the value, and they rise under the hand. */
export function BarSlider({ value, min, max, step = 1, bars = 24, onChange, label, format = (v) => String(Math.round(v)) }: { value: number; min: number; max: number; step?: number; bars?: number; onChange: (v: number) => void; label: string; format?: (v: number) => string }) {
  const ref = useProximity<HTMLDivElement>('.bar', 34)
  const frac = (value - min) / (max - min)
  const snap = (v: number) => Math.min(max, Math.max(min, Math.round(v / step) * step))
  const at = (e: React.PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect()
    onChange(snap(min + ((e.clientX - r.left) / r.width) * (max - min)))
  }
  return (
    <div
      ref={ref}
      className="bars"
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={format(value)}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        at(e)
      }}
      onPointerMove={(e) => e.buttons === 1 && at(e)}
      onKeyDown={(e) => {
        const by = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0
        if (!by) return
        e.preventDefault()
        e.stopPropagation()
        onChange(snap(value + by * step))
      }}
    >
      {Array.from({ length: bars }, (_, i) => (
        <i key={i} className={`bar ${i / (bars - 1) <= frac + 1e-6 ? 'on' : ''}`} />
      ))}
    </div>
  )
}

// ---------- stepper ----------

/** A number between a minus and a plus; the digits roll. */
export function Stepper({ value, min, max, onChange, pad = 0, label, className = '' }: { value: number; min: number; max: number; onChange: (v: number) => void; pad?: number; label: string; className?: string }) {
  return (
    <span className={`stepper ${className}`} role="group" aria-label={label}>
      <button type="button" className="circle dashed" disabled={value <= min} aria-label={`${label}: one fewer`} onClick={() => onChange(Math.max(min, value - 1))}><Icon name="minus" size={16} /></button>
      <Roll value={value} pad={pad} className="stepper-n" />
      <button type="button" className="circle dashed" disabled={value >= max} aria-label={`${label}: one more`} onClick={() => onChange(Math.min(max, value + 1))}><Icon name="plus" size={16} /></button>
    </span>
  )
}

// ---------- search ----------

/** The search icon opens into the field as one object, and closes again when it is left empty. */
export function Seek({ value, onChange, placeholder = 'Search' }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  const [focused, setFocused] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const open = focused || !!value
  return (
    <label className={`seek ${open ? 'open' : ''}`}>
      <span className="seek-icon"><Icon name="search" /></span>
      <input
        ref={input}
        value={value}
        placeholder={placeholder}
        aria-label={placeholder}
        spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return
          onChange('')
          e.currentTarget.blur()
        }}
      />
      {value && (
        <button type="button" className="x" aria-label="Clear the search" onClick={() => { onChange(''); input.current?.focus() }}><Icon name="x" size={14} /></button>
      )}
    </label>
  )
}

// ---------- confirm ----------

/**
 * A destructive action in two presses: the first opens the button into its question, the second does it.
 * It closes again by itself when the pointer leaves or a few seconds pass.
 */
export function Confirm({ label, question, onConfirm, icon = 'trash', size = 18, tip = true, className = '' }: { label: string; question: string; onConfirm: () => void; icon?: string; size?: number; tip?: boolean; className?: string }) {
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    if (!armed) return
    const t = setTimeout(() => setArmed(false), 3500)
    return () => clearTimeout(t)
  }, [armed])
  return (
    <button
      type="button"
      className={`confirm ${armed ? 'armed' : ''} ${className}`}
      aria-label={armed ? question : label}
      data-tip={armed || !tip ? undefined : label}
      title={tip ? undefined : label}
      onClick={(e) => {
        e.preventDefault()
        e.stopPropagation()
        if (armed) onConfirm()
        else setArmed(true)
      }}
      onPointerLeave={() => setArmed(false)}
      onBlur={() => setArmed(false)}
    >
      <Icon name={icon} size={size} />
      <span>{question}</span>
    </button>
  )
}

// ---------- a choice of one, folded away ----------

/** A label and the current choice on one line; pressing it opens the others in a small menu above. */
export function Pick<T extends string>({ label, value, options, onPick, title, className = '' }: { label?: string; value: T; options: { id: T; name: string }[]; onPick: (id: T) => void; title?: string; className?: string }) {
  const ref = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    const close = (e: Event) => {
      const d = ref.current
      if (d?.open && (e.type === 'keydown' ? (e as KeyboardEvent).key === 'Escape' : !d.contains(e.target as Node))) d.open = false
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', close)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', close)
    }
  }, [])
  return (
    <details className={`pick ${className}`} ref={ref}>
      <summary title={title}>
        {label && <b>{label}</b>}
        <span>{options.find((o) => o.id === value)?.name}</span>
        <Icon name="down" size={15} />
      </summary>
      <div>
        {options.map((o, k) => (
          <button
            key={o.id}
            type="button"
            className={o.id === value ? 'on' : ''}
            style={{ '--k': k } as React.CSSProperties}
            onClick={() => {
              onPick(o.id)
              if (ref.current) ref.current.open = false
            }}
          >
            {o.name}
            {o.id === value && <Icon name="check" size={15} />}
          </button>
        ))}
      </div>
    </details>
  )
}

// ---------- label field ----------

/** A text field whose label lifts into its top edge once it is focused or filled. */
export function Field({ label, value, onChange, onEnter, onEscape, onBlur, autoFocus, className = '' }: { label: string; value: string; onChange: (v: string) => void; onEnter?: () => void; onEscape?: () => void; onBlur?: () => void; autoFocus?: boolean; className?: string }) {
  return (
    <label className={`field ${className}`}>
      <input
        value={value}
        placeholder=" "
        autoFocus={autoFocus}
        spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            onEnter?.()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            onEscape?.()
          }
        }}
      />
      <span>{label}</span>
    </label>
  )
}

// ---------- time of day ----------

/** Four boxes that are one field: type the time as four digits (paste works too) and it is set on the fourth. */
export function TimeCells({ hour, minute, onChange, label }: { hour: number; minute: number; onChange: (hour: number, minute: number) => void; label: string }) {
  const [draft, setDraft] = useState<string | null>(null) // null: not being edited
  const [bad, setBad] = useState(false)
  const current = pad2(hour) + pad2(minute)
  const type = (raw: string, done: () => void) => {
    const v = raw.replace(/\D/g, '').slice(0, 4)
    if (v.length < 4) return setDraft(v)
    const h = Number(v.slice(0, 2))
    const m = Number(v.slice(2))
    if (h < 24 && m < 60) {
      onChange(h, m)
      done()
    } else {
      // not a time of day: shake, and start over
      setBad(true)
      setDraft('')
      setTimeout(() => setBad(false), 420)
    }
  }
  const cell = (i: number) => {
    const typed = draft !== null && i < draft.length
    return (
      <span key={i} className={`cell ${draft !== null && !typed ? 'dim' : ''} ${draft !== null && i === draft.length ? 'at' : ''}`}>
        {typed ? draft![i] : current[i]}
      </span>
    )
  }
  return (
    <label className={`cells ${bad ? 'bad' : ''}`}>
      <input
        inputMode="numeric"
        autoComplete="off"
        aria-label={`${label}, four digits, now ${pad2(hour)}:${pad2(minute)}`}
        value={draft ?? ''}
        onFocus={() => setDraft('')}
        onBlur={() => setDraft(null)}
        onChange={(e) => type(e.target.value, () => e.target.blur())}
        onKeyDown={(e) => e.key === 'Escape' && e.currentTarget.blur()}
      />
      {cell(0)}
      {cell(1)}
      <i>:</i>
      {cell(2)}
      {cell(3)}
    </label>
  )
}

// ---------- list changes ----------

type Box = { x: number; y: number; w: number; h: number; el: HTMLElement }
type FlipProps = { sig: string; className?: string; children: ReactNode }

const stillness = () => matchMedia('(prefers-reduced-motion: reduce)').matches
const curve = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()
/** Runs a keyframe animation, falling back to a plain curve where the easing string is not understood. */
function play(el: HTMLElement, frames: Keyframe[], o: KeyframeAnimationOptions): Animation {
  try {
    return el.animate(frames, { ...o, id: 'flip' })
  } catch {
    return el.animate(frames, { ...o, id: 'flip', easing: 'cubic-bezier(0.22, 1, 0.36, 1)' })
  }
}

/**
 * A list that changes as one move instead of a cut. Whenever `sig` changes, every `[data-flip]` inside is compared
 * with where it stood before: what stays glides to its new place, what leaves sinks away where it was (a copy of
 * it, left behind for the moment), and what arrives comes up after, one beat apart, in reading order.
 * It writes `translate` and `scale`, never `transform`, so a hover lift on the same element is not fought over.
 */
export class Flip extends Component<FlipProps> {
  root = createRef<HTMLDivElement>()
  ghosts = createRef<HTMLDivElement>()

  measure(): Map<string, Box> {
    const out = new Map<string, Box>()
    const root = this.root.current
    if (!root) return out
    const o = root.getBoundingClientRect()
    for (const el of root.querySelectorAll<HTMLElement>('[data-flip]')) {
      const r = el.getBoundingClientRect()
      out.set(el.dataset.flip!, { x: r.left - o.left, y: r.top - o.top, w: r.width, h: r.height, el })
    }
    return out
  }

  // where everything is on screen right now, a move in flight included, just before the list changes
  getSnapshotBeforeUpdate(prev: FlipProps): Map<string, Box> | null {
    return prev.sig === this.props.sig || stillness() ? null : this.measure()
  }

  componentDidUpdate(_props: FlipProps, _state: unknown, before: Map<string, Box> | null) {
    const root = this.root.current
    const ghosts = this.ghosts.current
    if (!before || !root || !ghosts) return
    // the new layout has to be measured at rest
    for (const el of root.querySelectorAll<HTMLElement>('[data-flip]')) for (const a of el.getAnimations()) if (a.id === 'flip') a.cancel()
    const after = this.measure()
    const arrive = curve('--arrive')
    const spring = curve('--spring')

    let left = 0
    for (const [key, b] of before) {
      if (after.has(key)) continue
      left++
      const ghost = b.el.cloneNode(true) as HTMLElement
      ghost.removeAttribute('data-flip')
      ghost.classList.remove('fresh')
      Object.assign(ghost.style, { position: 'absolute', left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px`, margin: '0' })
      ghosts.append(ghost)
      const out = play(ghost, [{ opacity: 1, scale: 1 }, { opacity: 0, scale: 0.94 }], { duration: 240, easing: arrive, fill: 'forwards' })
      out.onfinish = out.oncancel = () => ghost.remove()
    }

    let n = 0
    for (const [key, a] of after) {
      const b = before.get(key)
      if (b) {
        const dx = b.x - a.x
        const dy = b.y - a.y
        if (Math.abs(dx) + Math.abs(dy) >= 1) play(a.el, [{ translate: `${dx}px ${dy}px` }, { translate: '0 0' }], { duration: 480, easing: spring })
        continue
      }
      // arrivals wait for the leavers to clear, then come up a beat apart
      const card = a.el.classList.contains('card')
      play(a.el, [{ opacity: 0, translate: '0 14px', scale: card ? 0.96 : 1 }, { opacity: 1, translate: '0 0', scale: 1 }], { duration: 460, easing: arrive, fill: 'backwards', delay: (left ? 90 : 0) + Math.min(n++, 10) * 32 })
    }
  }

  render() {
    return (
      <div ref={this.root} className={`flip ${this.props.className ?? ''}`}>
        <div ref={this.ghosts} className="flip-ghosts" aria-hidden />
        {this.props.children}
      </div>
    )
  }
}
