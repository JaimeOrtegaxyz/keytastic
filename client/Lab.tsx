// The Color Lab: deciding what a colour is, next to the board it is for. The palette on the left only says which colour.
//   - pointing at any swatch tries it on: the whole board wears it until the pointer leaves, and a click keeps it
//   - every colour kept stays in "Tried", with the one it started from, so a few can be compared by sweeping over them
//   - Mix is free, Stock is a maker's chart. Stock informs a colour and never limits it
import { useEffect, useRef, useState } from 'react'
import { FAMILY, type LegendStyle } from '../shared/legends.ts'
import type { Color, Proposal } from '../shared/model.ts'
import { MAKERS, MAKER_BY_ID, nearestStock, stockChart, type MakerId, type Match } from '../shared/stock.ts'
import { hexToRgb, shade } from '../shared/svg.ts'
import { Confirm } from './kit.tsx'
import { Icon, inkOn, posterColor } from './ui.tsx'

/** What the Lab is open on: a part of the brush colour, or a part of the scene. */
export type LabPart = 'cap' | 'legend' | 'case' | 'backdrop'
/** A change to the kit that is only being looked at. */
export type Trial = (d: Proposal) => void

type Hsv = { h: number; s: number; v: number }
function toHsv(hex: string): Hsv {
  const [r, g, b] = hexToRgb(hex).map((x) => x / 255)
  const v = Math.max(r, g, b)
  const c = v - Math.min(r, g, b)
  const h = !c ? 0 : v === r ? ((g - b) / c + 6) % 6 : v === g ? (b - r) / c + 2 : (r - g) / c + 4
  return { h: h * 60, s: v ? c / v : 0, v }
}
function fromHsv({ h, s, v }: Hsv): string {
  const f = (n: number) => {
    const k = (n + h / 60) % 6
    return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))))
  }
  return `#${[f(5), f(3), f(1)].map((x) => x.toString(16).padStart(2, '0')).join('')}`
}
const clamp = (x: number) => Math.min(1, Math.max(0, x))
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

type Try = { onTry: (hex: string | null) => void; onKeep: (hex: string) => void }

/** Any colour at all: a field of saturation and brightness, and a strip of hue. A drag tries colours on, letting go keeps the last. */
function Mixer({ hex, onTry, onKeep }: { hex: string } & Try) {
  const [hsv, setHsv] = useState(() => toHsv(hex))
  // a hex cannot hold the hue of a grey or the saturation of a black, so the mix made here is kept for as long as it is
  // the colour on show. Any other colour that arrives is read afresh, and a grey keeps the hue the field was on
  const read = toHsv(hex)
  const at = same(fromHsv(hsv), hex) ? hsv : read.s ? read : { ...read, h: hsv.h }
  const now = useRef(at)
  now.current = at
  const set = (to: Partial<Hsv>) => {
    const next = { ...now.current, ...to }
    now.current = next
    setHsv(next)
    return fromHsv(next)
  }
  const drag = (to: (x: number, y: number) => Partial<Hsv>) => {
    const move = (e: React.PointerEvent) => {
      const r = e.currentTarget.getBoundingClientRect()
      onTry(set(to(clamp((e.clientX - r.left) / r.width), clamp((e.clientY - r.top) / r.height))))
    }
    return {
      onPointerDown: (e: React.PointerEvent) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        move(e)
      },
      onPointerMove: (e: React.PointerEvent) => e.currentTarget.hasPointerCapture(e.pointerId) && move(e),
      onPointerUp: (e: React.PointerEvent) => e.currentTarget.hasPointerCapture(e.pointerId) && onKeep(fromHsv(now.current)),
      onPointerCancel: () => onTry(null),
    }
  }
  const keys = (by: (dx: number, dy: number) => Partial<Hsv>) => (e: React.KeyboardEvent) => {
    const d = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] } as Record<string, [number, number]>)[e.key]
    if (!d) return
    e.preventDefault()
    e.stopPropagation() // the arrows change the layout everywhere else
    const n = e.shiftKey ? 5 : 1
    onKeep(set(by(d[0] * n, d[1] * n)))
  }
  const Dropper = (window as unknown as { EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> } }).EyeDropper
  return (
    <div className="mixer">
      <div
        className="mix-field"
        style={{ '--hue': at.h, '--x': at.s, '--y': 1 - at.v, '--dot': hex } as React.CSSProperties}
        role="slider"
        tabIndex={0}
        aria-label="Saturation and brightness"
        aria-valuenow={Math.round(at.s * 100)}
        aria-valuetext={`${Math.round(at.s * 100)}% saturation, ${Math.round(at.v * 100)}% brightness`}
        {...drag((x, y) => ({ s: x, v: 1 - y }))}
        onKeyDown={keys((x, y) => ({ s: clamp(now.current.s + x / 100), v: clamp(now.current.v + y / 100) }))}
      >
        <i />
      </div>
      <div className="mix-row">
        <div
          className="mix-hue"
          style={{ '--hue': at.h, '--x': at.h / 360 } as React.CSSProperties}
          role="slider"
          tabIndex={0}
          aria-label="Hue"
          aria-valuemin={0}
          aria-valuemax={360}
          aria-valuenow={Math.round(at.h)}
          {...drag((x) => ({ h: Math.min(359.9, x * 360) }))}
          onKeyDown={keys((x, y) => ({ h: (now.current.h + x + y + 360) % 360 }))}
        >
          <i />
        </div>
        {Dropper && (
          <button type="button" className="mix-drop" title="Take a color from anywhere on the screen" aria-label="Take a color from the screen" onClick={() => new Dropper().open().then((r) => onKeep(r.sRGBHex.toLowerCase()), () => {})}>
            <Icon name="pick" size={16} />
          </button>
        )}
      </div>
    </div>
  )
}

/** A hex that can be typed or pasted. It is taken once it is a whole colour, and dropped otherwise. */
function HexField({ hex, label, disabled, onKeep, onFocus }: { hex: string; label: string; disabled?: boolean; onKeep: (hex: string) => void; onFocus: () => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const dropped = useRef(false) // Esc leaves the field without taking what is in it
  const done = () => {
    const m = dropped.current ? null : draft?.trim().match(/^#?([0-9a-f]{6}|[0-9a-f]{3})$/i)
    if (m) {
      const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1]
      if (!same(`#${h}`, hex)) onKeep(`#${h.toLowerCase()}`)
    }
    setDraft(null)
  }
  return (
    <input
      className="hex"
      aria-label={`${label} hex`}
      value={draft ?? hex.slice(1).toUpperCase()}
      disabled={disabled}
      spellCheck={false}
      maxLength={9}
      onFocus={(e) => {
        dropped.current = false
        onFocus()
        e.currentTarget.select()
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={done}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        else if (e.key === 'Escape') {
          dropped.current = true
          e.currentTarget.blur()
        }
      }}
    />
  )
}

/** Swatches that try themselves on. Leaving the group, not a swatch, goes back, so a sweep never flickers through the old colour. */
function Swatches({ groups, hex, near, codes, label, onTry, onKeep, onPoint }: { groups: { hex: string; code?: string; title: string }[][]; hex: string; near?: string; codes?: boolean; label: string; onPoint?: (s: { hex: string; code?: string } | null) => void } & Try) {
  const root = useRef<HTMLDivElement>(null)
  const point = (s: { hex: string; code?: string } | null) => {
    onTry(s?.hex ?? null)
    onPoint?.(s)
  }
  /** Arrow keys walk the swatches as they lie on screen, trying each one on. */
  const walk = (e: React.KeyboardEvent) => {
    const all = [...root.current!.querySelectorAll<HTMLElement>('button')]
    const i = all.indexOf(e.target as HTMLElement)
    if (i < 0 || !e.key.startsWith('Arrow')) return
    e.preventDefault()
    e.stopPropagation() // the arrows change the layout everywhere else
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') return all[i + (e.key === 'ArrowRight' ? 1 : -1)]?.focus()
    const down = e.key === 'ArrowDown'
    const a = all[i].getBoundingClientRect()
    let best: HTMLElement | null = null
    let score = Infinity
    for (const b of all) {
      const r = b.getBoundingClientRect()
      const dy = down ? r.top - a.top : a.top - r.top
      if (dy < a.height / 2) continue
      const d = dy * 4 + Math.abs(r.left - a.left)
      if (d < score) (score = d), (best = b)
    }
    best?.focus()
  }
  return (
    <div className={`swatches ${codes ? 'codes' : ''}`} ref={root} role="group" aria-label={label} onPointerLeave={() => point(null)} onKeyDown={walk} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && point(null)}>
      {groups.map((g, k) => (
        <div key={k}>
          {g.map((s) => (
            <button
              key={`${s.code ?? ''}${s.hex}`}
              type="button"
              className={`${same(s.hex, hex) ? 'on' : ''} ${near && s.code === near ? 'near' : ''}`}
              style={{ '--s': s.hex, '--t': inkOn(s.hex) } as React.CSSProperties}
              title={codes || onPoint ? undefined : s.title}
              aria-label={s.title}
              onPointerEnter={() => point(s)}
              onFocus={() => point(s)}
              onClick={() => onKeep(s.hex)}
            >
              {codes && s.code}
            </button>
          ))}
        </div>
      ))}
    </div>
  )
}

/** One big cap in the colour, lit the way the board's are. Its face and its letter are the two things there are to colour. */
function BigCap({ color, style, onPart }: { color: Color; style: LegendStyle; onPart: (p: 'cap' | 'legend') => void }) {
  return (
    <div className={`big-cap ${style}`} style={{ '--c': color.hex, '--hi': shade(color.hex, 0.1), '--lo': shade(color.hex, -0.2), '--edge': shade(color.hex, -0.34), '--i': inkOn(color.hex) } as React.CSSProperties}>
      <button type="button" className="face" aria-label="Color the cap" title="The cap" onClick={() => onPart('cap')} />
      {color.showLegend && (
        <button type="button" className="letter" style={{ color: color.legend, fontFamily: style === 'plain' ? undefined : FAMILY[style] }} aria-label="Color the legend" title="The legend" onClick={() => onPart('legend')}>A</button>
      )}
    </div>
  )
}

export function Lab({ kit, shown, part, color, tried, busy, onPart, onTrial, onKeep, onMaker, onLegend, onSnap, onBase, onRemove, onBackdrop, onClose }: {
  kit: Proposal
  /** The kit as the board shows it, with whatever is being tried on. */
  shown: Proposal
  part: LabPart
  /** The brush colour, which is the one the Lab works on. */
  color: Color
  /** Every colour the open part has had since the editor opened, the one it started from first. */
  tried: string[]
  busy: boolean
  onPart: (p: LabPart) => void
  onTrial: (t: Trial | null) => void
  onKeep: (hex: string) => void
  onMaker: (m: MakerId) => void
  onLegend: (on: boolean) => void
  onSnap: (m: MakerId) => void
  onBase: () => void
  onRemove: () => void
  onBackdrop: (hex: string | null) => void
  onClose: () => void
}) {
  const [tab, setTab] = useState<'mix' | 'stock'>(() => (localStorage.getItem('kp.lab') === 'stock' ? 'stock' : 'mix'))
  useEffect(() => localStorage.setItem('kp.lab', tab), [tab])
  const [over, setOver] = useState<{ hex: string; code?: string } | null>(null) // the stock chip under the pointer

  const scene = part === 'case' || part === 'backdrop'
  const maker: MakerId = kit.maker && kit.maker !== 'none' && MAKER_BY_ID[kit.maker] ? kit.maker : 'gmk'
  const m = MAKER_BY_ID[maker]
  const hex = partHex(kit, part, color.id) // what it is
  const now = partHex(shown, part, color.id) // what it looks like while something is tried on
  const onTry = (h: string | null) => onTrial(h === null ? null : (d) => paintPart(d, part, color.id, h))
  const put = { onTry, onKeep }
  const worn = shown.colors.find((c) => c.id === color.id) ?? color
  // the stock colour named under the mixer follows the drag. While it is itself being tried on it stays put under the pointer
  const [held, setHeld] = useState<Match | null>(null)
  const near = held ?? nearestStock(tab === 'mix' ? now : hex, maker)

  // the whole set against the maker's stock: every plastic it would be moulded in, legends included
  const used = new Set([kit.base, ...Object.values(kit.assign), ...kit.addons.flatMap((a) => Object.values(a.overrides))])
  const plastics = [...new Set(kit.colors.filter((c) => used.has(c.id)).flatMap((c) => (c.showLegend ? [c.hex, c.legend] : [c.hex])).map((h) => h.toLowerCase()))]
  const customs = plastics.filter((h) => nearestStock(h, maker).kind !== 'stock').length

  const chart = stockChart(maker).map((g) => g.map((c) => ({ ...c, title: `${m.name} ${c.code}` })))
  const set = [...new Set(kit.colors.map((c) => c.hex.toLowerCase()))].map((h) => ({ hex: h, title: kit.colors.find((c) => same(c.hex, h))!.name }))
  const says = near.kind === 'stock' ? 'Matches' : near.kind === 'near' ? 'Close to' : 'Custom mix. Nearest is'
  const readout = over?.code ? (
    <span><i style={{ background: over.hex }} /> <b>{m.short} {over.code}</b> {same(over.hex, hex) && 'on the board now'}</span>
  ) : near.kind === 'stock' ? (
    <span><i style={{ background: near.hex }} /> {says} <b>{m.short} {near.code}</b></span>
  ) : (
    <button
      type="button"
      onPointerEnter={() => {
        setHeld(near)
        onTry(near.hex)
      }}
      onPointerLeave={() => {
        setHeld(null)
        onTry(null)
      }}
      onClick={() => onKeep(near.hex)}
    >
      <i style={{ background: near.hex }} /> {says} <b>{m.short} {near.code}</b>
    </button>
  )
  const nearLine = !scene && <p className="lab-near" title={`Measured off real caps, so every match is approximate. ${m.custom}`}>{readout}</p>

  return (
    <section className={`lab ${busy ? 'busy' : ''}`} aria-label="Color Lab">
      <h3>
        Color Lab <span className="dim">{scene ? (part === 'case' ? 'Case' : 'Backdrop') : color.name}</span>
        <button type="button" className="x" title="Close (C)" aria-label="Close the Color Lab" onClick={onClose}><Icon name="x" size={18} /></button>
      </h3>

      <div className="lab-what">
        {scene ? (
          <>
            <div className="big-swatch" style={{ background: now }} />
            <div className="parts">
              <div className="part on"><b>{part === 'case' ? 'Case' : 'Backdrop'}</b><HexField key={part} hex={now} label={part} onKeep={onKeep} onFocus={() => {}} /></div>
              {part === 'backdrop' && (
                <div className="part-acts">
                  <button type="button" className="pillbtn" disabled={!kit.backdrop} title="Take it from the palette, and follow it" onClick={() => onBackdrop(null)}>Auto</button>
                  <button type="button" className="pillbtn" title="A plain grey backdrop" onClick={() => onBackdrop('#dae0e7')}>Neutral</button>
                </div>
              )}
            </div>
          </>
        ) : (
          <>
            <BigCap color={worn} style={kit.legendStyle ?? 'plain'} onPart={onPart} />
            <div className="parts">
              <div className={`part ${part === 'cap' ? 'on' : ''}`} onClick={() => onPart('cap')}>
                <b>Cap</b>
                <HexField hex={worn.hex} label="Cap" onKeep={onKeep} onFocus={() => onPart('cap')} />
              </div>
              <div className={`part ${part === 'legend' ? 'on' : ''} ${color.showLegend ? '' : 'off'}`} onClick={() => color.showLegend && onPart('legend')}>
                <b>Legend</b>
                {color.showLegend && <HexField hex={worn.legend} label="Legend" onKeep={onKeep} onFocus={() => onPart('legend')} />}
                <label className="switch" title={color.showLegend ? 'Legends on. Switch off for blank caps' : 'Blank caps. Switch on for legends'} onClick={(e) => e.stopPropagation()}>
                  <input type="checkbox" checked={color.showLegend} onChange={(e) => onLegend(e.target.checked)} />
                  <i />
                </label>
              </div>
            </div>
          </>
        )}
      </div>

      {!scene && (
        <div className="seg lab-tabs">
          <button type="button" className={tab === 'mix' ? 'on' : ''} onClick={() => setTab('mix')}>Mix</button>
          <button type="button" className={tab === 'stock' ? 'on' : ''} onClick={() => setTab('stock')}>Stock</button>
        </div>
      )}

      {(scene || tab === 'mix') && <Mixer key={`${part}${color.id}`} hex={now} {...put} />}
      {tab === 'mix' && nearLine}

      {!scene && tab === 'stock' && (
        <>
          <div className="makers">
            {MAKERS.map((x) => (
              <button key={x.id} type="button" className={x.id === maker ? 'on' : ''} title={`${x.name}: ${x.colors.length} stock colors with a known reading. ${x.custom}`} onClick={() => onMaker(x.id)}>
                {x.id === 'sp-abs' ? 'SP ABS' : x.short}
              </button>
            ))}
          </div>
          {nearLine}
          <Swatches groups={chart} hex={hex} near={near.code} codes={m.colors.length < 60} label={`${m.name} stock colors`} onPoint={setOver} {...put} />
        </>
      )}

      {tried.length > 1 && (
        <div className="lab-row">
          <b>Tried</b>
          <Swatches groups={[tried.map((h, i) => ({ hex: h, title: i ? h : `${h}, where you started` }))]} hex={hex} label="Colors tried" {...put} />
        </div>
      )}
      {part !== 'cap' && (
        <div className="lab-row">
          <b>This set</b>
          <Swatches groups={[set]} hex={hex} label="Colors of this set" {...put} />
        </div>
      )}

      {!scene && tab === 'stock' && customs > 0 && (
        <div className="lab-set">
          <p>{plastics.length - customs} of this set’s {plastics.length} colors are {m.short} stock, legends included.</p>
          <button type="button" className="pillbtn" title={`Every cap and legend moves to its nearest ${m.name} stock color. Point to see it first`} onPointerEnter={() => onTrial((d) => toStock(d, maker))} onPointerLeave={() => onTrial(null)} onClick={() => onSnap(maker)}>Make all stock</button>
        </div>
      )}

      {!scene && (
        <div className="lab-acts">
          {kit.base === color.id ? <span title="Every key you have not painted takes it">This is the base color</span> : <button type="button" className="pillbtn" title="Every key you have not painted takes the base color" onClick={onBase}>Make base</button>}
          {kit.colors.length > 1 && <Confirm key={color.id} className="lab-rm" size={15} label="Remove this color" question="Remove?" onConfirm={onRemove} />}
        </div>
      )}
    </section>
  )
}

/** The colour a part of the kit has. */
export function partHex(p: Proposal, part: LabPart, colorId: string): string {
  if (part === 'case') return p.caseColor
  if (part === 'backdrop') return posterColor(p)
  const c = p.colors.find((x) => x.id === colorId)
  return (part === 'cap' ? c?.hex : c?.legend) ?? '#8a8f98'
}

/** Sets one part of the kit to a colour. */
export function paintPart(d: Proposal, part: LabPart, colorId: string, hex: string) {
  if (part === 'case') d.caseColor = hex
  else if (part === 'backdrop') d.backdrop = hex
  else {
    const c = d.colors.find((x) => x.id === colorId)
    if (c) c[part === 'cap' ? 'hex' : 'legend'] = hex
  }
}

/** Every cap and legend colour on its nearest stock colour. */
export function toStock(d: Proposal, maker: MakerId) {
  for (const c of d.colors) {
    c.hex = nearestStock(c.hex, maker).hex
    c.legend = nearestStock(c.legend, maker).hex
  }
}
