import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { blankProposal, layoutStats, type Proposal } from '../shared/model.ts'
import { hexToRgb, renderSVG, shade } from '../shared/svg.ts'
import { api, type Job } from './api.ts'
import { Thumb } from './Board.tsx'
import { Confirm, LayoutPicker, Roll, Stepper, useLayoutId } from './kit.tsx'
import { Icon, elapsed, inkOn, pad2, posterColor, useNow } from './ui.tsx'

// The landing is one window with nothing under the fold. On the left, every kit as a wall of small cards, a page at
// a time, in a tray under its folder tabs. On the right, the kit in hand as one sheet in its own colour: its name,
// its board right under it, then its concept, its palette and the layout. Pointing at a card takes it in
// hand; clicking it opens it.

// How many proposals a job this page started will make. The server reports it too once it knows how;
// this covers the jobs it does not, and survives a reload.
const expected: Record<string, number> = (() => {
  try {
    return JSON.parse(sessionStorage.getItem('kp.expected') || '{}')
  } catch {
    return {}
  }
})()
const expect = (jobId: string, n: number) => {
  expected[jobId] = n
  sessionStorage.setItem('kp.expected', JSON.stringify(expected))
}

/** The idea box: one line to describe a kit or drop a picture on. How many variants to make is asked once there is something to make. */
function Composer({ onJob }: { onJob: () => void }) {
  const [prompt, setPrompt] = useState('')
  const [image, setImage] = useState<{ name: string; url: string } | null>(null)
  const [variants, setVariants] = useState(3)
  const [busy, setBusy] = useState(false)
  const [over, setOver] = useState(false)
  const [err, setErr] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  const attach = async (f: Blob | null | undefined) => {
    if (!f || !f.type.startsWith('image/')) return
    setErr('')
    try {
      setImage(await api.upload(f))
    } catch (e: any) {
      setErr(e.message)
    }
  }
  const go = async () => {
    if (busy || (!prompt.trim() && !image)) return
    setBusy(true)
    setErr('')
    try {
      const job = await api.generate({ prompt, image: image?.name, variants })
      expect(job.id, variants)
      setPrompt('')
      setImage(null)
      onJob()
    } catch (e: any) {
      setErr(e.message)
    }
    setBusy(false)
  }
  const some = !!prompt.trim() || !!image
  return (
    <div
      className={`g-line ${over ? 'over' : ''}`}
      onDragOver={(e) => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        attach(e.dataTransfer.files[0])
      }}
    >
      <input
        value={prompt}
        placeholder="Describe an idea, or drop a picture here"
        aria-label="Describe an idea"
        onChange={(e) => setPrompt(e.target.value)}
        onPaste={(e) => {
          const f = [...e.clipboardData.files][0]
          if (f) attach(f)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') go()
        }}
      />
      {err && <span className="err" title={err}>{err}</span>}
      {some && (
        <span className="g-make" title="How many variants to make">
          <Stepper value={variants} min={1} max={4} onChange={setVariants} label="Variants" />
        </span>
      )}
      {image ? (
        <span className="g-attached">
          <img src={image.url} alt="" />
          <button className="circle sm solid" onClick={() => setImage(null)} title="Remove picture" aria-label="Remove picture"><Icon name="x" size={12} /></button>
        </span>
      ) : (
        <button className="circle dashed" onClick={() => fileRef.current?.click()} data-tip="Attach a picture" aria-label="Attach a picture"><Icon name="image" size={16} /></button>
      )}
      <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => attach(e.target.files?.[0])} />
      <button className="circle solid" disabled={busy || !some} onClick={go} data-tip="Generate · Enter" aria-label="Generate"><Icon name="up" size={17} /></button>
    </div>
  )
}

const BLANK = blankProposal()
const TEN_MINUTES = 10 * 60_000

const FILTERS = ['All', 'New', 'Starred', 'Daily', 'Mine'] as const
type Filter = (typeof FILTERS)[number]
const matches = (p: Proposal, f: Filter) => f === 'All' || (f === 'New' && !p.seen) || (f === 'Starred' && p.starred) || (f === 'Daily' && p.source.kind === 'daily') || (f === 'Mine' && p.source.kind !== 'daily')
const ORDERS = ['By day', 'By colour'] as const
type Order = (typeof ORDERS)[number]
const SOURCE: Record<Proposal['source']['kind'], string> = { daily: 'Daily scout', image: 'From image', prompt: 'From prompt', manual: 'Made by hand', link: 'From a link' }

// ---- colour ----
function hsl(hex: string): { h: number; s: number; l: number } {
  const [r, g, b] = hexToRgb(hex).map((v) => v / 255)
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1))
  let h = d === 0 ? 0 : max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  h = (h * 60 + 360) % 360
  return { h, s, l }
}
const tintOf = (p: Proposal) => p.colors[0]?.hex ?? '#d3d8df'
const grounds = new WeakMap<Proposal, React.CSSProperties>()
/** How loud a colour is, as the eye judges it: its chroma in OKLab. Grey is 0, a pure red about 0.26. */
function loudness(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return Math.hypot(1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s)
}
const QUIET = 0.05 // a colour no louder than this is left as it is
const LOUD = 0.2 // one this loud or louder gets the most white
const SOFTEST = 0.5 // the most white a colour is given
/**
 * A kit has one ground everywhere: its backdrop, the colour its stage has in the editor (chosen there, or else its
 * liveliest colour). The editor's stage is a poster and takes it whole. Here it covers half the window, so it is
 * given white in proportion to how loud it is: a quiet colour, a grey or a dark one stays exactly as in the editor,
 * and a loud one keeps its hue and comes down to a pastel. What is written on it is ink or white, whichever reads.
 */
function groundOf(p: Proposal): React.CSSProperties {
  let style = grounds.get(p)
  if (!style) {
    const poster = posterColor(p)
    const ground = shade(poster, Math.max(0, Math.min(1, (loudness(poster) - QUIET) / (LOUD - QUIET))) * SOFTEST)
    style = { '--ground': ground, '--on': penOn(ground) } as React.CSSProperties
    grounds.set(p, style)
  }
  return style
}
/** The colour to write in on one of a kit's colours. */
function penOn(hex: string): string {
  return inkOn(hex) === '#ffffff' ? '#ffffff' : 'var(--ink)'
}
/** Round the wheel from red, and what has no colour at the end, from light to dark. */
const spectrum = (p: Proposal) => {
  const { h, s, l } = hsl(tintOf(p))
  return s < 0.2 ? 1000 - l : (h + 15) % 360
}

// ---- finding a kit by words or by colour ----
const HUES: Record<string, string> = { red: '#d9372f', orange: '#f08a24', yellow: '#f2c230', green: '#4f9d4a', teal: '#2f9c9c', blue: '#3565c9', purple: '#7c50c0', pink: '#ea6fa6', brown: '#7a4a2a', cream: '#efe4c8', grey: '#9a9da1', black: '#1c1d20', white: '#fafafa' }
const ALSO: Record<string, string> = { gray: 'grey', silver: 'grey', violet: 'purple', beige: 'cream', tan: 'cream', cyan: 'teal', turquoise: 'teal', navy: 'blue', magenta: 'pink' }
const HEX = /^#?([0-9a-f]{6})$/
/** The colour family a cap colour reads as. */
function family(hex: string): string {
  const { h, s, l } = hsl(hex)
  if (l < 0.16) return 'black'
  if (s < 0.13) return l > 0.86 ? 'white' : 'grey'
  if (h >= 22 && h < 75 && l > 0.78 && s < 0.7) return 'cream'
  if (h >= 8 && h < 48 && l < 0.4) return 'brown'
  if (h < 14 || h >= 345) return l > 0.7 ? 'pink' : 'red'
  return h < 42 ? 'orange' : h < 70 ? 'yellow' : h < 165 ? 'green' : h < 200 ? 'teal' : h < 255 ? 'blue' : h < 292 ? 'purple' : 'pink'
}
type Facts = { layoutId: string; share: Record<string, number>; words: string }
const facts = new WeakMap<Proposal, Facts>()
/** What a kit can be found by: how much of the board each colour family covers, and every word said about it. */
function factsOf(p: Proposal, layoutId: string): Facts {
  let f = facts.get(p)
  if (f?.layoutId === layoutId) return f
  const per = layoutStats(p, layoutId).perColor
  const caps = Object.values(per).reduce((a, b) => a + b, 0) || 1
  const share: Record<string, number> = {}
  for (const c of p.colors) if (per[c.id]) share[family(c.hex)] = (share[family(c.hex)] ?? 0) + per[c.id] / caps
  f = { layoutId, share, words: `${p.name} ${p.concept} ${p.source.prompt ?? ''} ${p.colors.map((c) => c.name).join(' ')}`.toLowerCase() }
  facts.set(p, f)
  return f
}
const near = (a: string, b: string) => Math.hypot(...hexToRgb(a).map((v, i) => v - hexToRgb(b)[i]))
/** How well a kit answers the search: 0 is not at all. A word can be part of what is said about it, a colour family, or a hex code. */
function answers(p: Proposal, layoutId: string, q: string, picked: string | null): number {
  const f = factsOf(p, layoutId)
  let score = picked ? f.share[picked] ?? 0 : 1
  if (!score) return 0
  for (const word of q.toLowerCase().split(/\s+/).filter(Boolean)) {
    const hex = HEX.exec(word)
    const fam = HUES[word] ? word : ALSO[word]
    if (hex) {
      const d = Math.min(...p.colors.map((c) => near(c.hex, `#${hex[1]}`)))
      if (d > 42) return 0
      score += 1 - d / 42
    } else if (fam && f.share[fam]) score += f.share[fam]
    else if (!f.words.includes(word)) return 0
  }
  return score
}

/**
 * How the wall is cut for n cards. A full page is cards about 190 wide, as many rows as fit. When there are
 * fewer cards than a page holds, they grow to use the room instead.
 */
type Cut = { cols: number; rows: number; w: number; h: number; gap: number; per: number; big: boolean }
function cut(n: number, W: number, H: number): Cut {
  const gap = 9
  // a narrow column still gets three across: two would leave a page of four
  const cols = Math.max(W >= 410 ? 3 : 2, Math.min(5, Math.round(W / 188)))
  const w = (W - (cols - 1) * gap) / cols
  const rows = Math.max(1, Math.floor((H + gap) / (w * 0.65 + gap)))
  const full: Cut = { cols, rows, w, h: Math.min((H - (rows - 1) * gap) / rows, w * 0.84), gap, per: cols * rows, big: false }
  if (n >= full.per || !n) return full
  let best = full
  for (let c = 1; c <= cols; c++) {
    const r = Math.ceil(n / c)
    const g = c < cols ? 12 : gap
    let cw = Math.min((W - (c - 1) * g) / c, 500)
    const ch = Math.min((H - (r - 1) * g) / r, cw * 0.76)
    cw = Math.min(cw, ch / 0.6)
    if (cw * ch > best.w * best.h) best = { cols: c, rows: r, w: cw, h: ch, gap: g, per: full.per, big: cw > 280 }
  }
  return best
}

// What stands on the wall: kits, and before them the ones still being made, as the cards they are about to become
type Item = { id: string; p: Proposal; job?: undefined } | { id: string; job: Job; i: number; n: number; p?: undefined }

const Tile = memo(function Tile({ item, number, layoutId, on, fresh, order }: { item: Item; number: number; layoutId: string; on: boolean; fresh: boolean; order: number }) {
  if (item.job) {
    const running = item.job.status === 'running'
    return (
      <div className={`g-t pending ${item.job.status} ${on ? 'on' : ''}`} data-id={item.id} style={{ '--i': order } as React.CSSProperties}>
        <div className="g-t-head">{item.n > 1 && <em>{item.i + 1} of {item.n}</em>}</div>
        <div className={`g-art ${running ? 'wave' : ''}`} style={{ '--lag': item.i } as React.CSSProperties}>
          <Thumb kit={BLANK} layoutId={layoutId} />
        </div>
        <div className="g-t-name">
          <i className={`dot ${running ? 'live' : ''}`} />
          <span>{running ? (item.job.kind === 'daily' ? 'Scouting' : 'Generating') : 'Failed'}</span>
        </div>
      </div>
    )
  }
  const p = item.p
  const per = layoutStats(p, layoutId).perColor
  return (
    <a className={`g-t ${on ? 'on' : ''} ${fresh ? 'fresh' : ''}`} data-id={item.id} href={`#/p/${p.id}`} style={{ ...groundOf(p), '--i': order } as React.CSSProperties}>
      {/* the kit's colours as one small bar, and its number */}
      <div className="g-t-head">
        <span className="g-pal">{p.colors.filter((c) => per[c.id]).map((c) => <i key={c.id} style={{ background: c.hex }} />)}</span>
        <em>{pad2(number)}</em>
      </div>
      <div className="g-art">
        <Thumb kit={p} layoutId={layoutId} />
      </div>
      <div className="g-t-name">
        {!p.seen && <i className="dot" title="New" />}
        <span>{p.name}</span>
      </div>
    </a>
  )
})

/**
 * Text that keeps its room: the name on its one line, the concept in its two columns. One too long for the room is
 * set smaller, down to the least size given, never cut short while there is a size left to try.
 */
function useFit<T extends HTMLElement>(text: string, least: number) {
  const ref = useRef<T>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const over = () => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1
    const fit = () => {
      el.style.fontSize = el.style.lineHeight = ''
      if (!el.clientHeight) return
      let size = parseFloat(getComputedStyle(el).fontSize)
      const step = size > 20 ? 1 : 0.25
      while (over() && size > least) {
        size -= step
        el.style.fontSize = `${size}px`
      }
      if (over() && least < 20) el.style.lineHeight = '1.3'
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    document.fonts?.ready.then(fit)
    return () => ro.disconnect()
  }, [text, least])
  return ref
}

// the large drawing of a kit is over a thousand shapes: it is made once and kept for as long as the kit does not change
const drawn = new WeakMap<Proposal, { layoutId: string; html: string }>()
function largeOf(p: Proposal, layoutId: string): string {
  const d = drawn.get(p)
  if (d?.layoutId === layoutId) return d.html
  const html = renderSVG(p, layoutId, { legends: true, unit: 60, quality: 'full' })
  drawn.set(p, { layoutId, html })
  return html
}

type InHand = { at: number; total: number; layoutId: string; onLayout: (id: string) => void; onMove: (by: number) => void }

/** The kit in hand: its name, its board with its legends right under it, its concept in full, and its palette as one bar whose colours light their keys. */
const KitSheet = memo(function KitSheet({ p, number, hand, onStar, onRemove }: { p: Proposal; number: number; hand: InHand; onStar: (p: Proposal) => void; onRemove: (p: Proposal) => void }) {
  const [lit, setLit] = useState<string | null>(null) // the colour the pointer is on
  const [copied, setCopied] = useState('')
  const stats = useMemo(() => layoutStats(p, hand.layoutId), [p, hand.layoutId])
  const used = p.colors.filter((c) => stats.perColor[c.id])
  const litHex = used.find((c) => c.id === lit)?.hex
  const board = useMemo(() => ({ __html: largeOf(p, hand.layoutId) }), [p, hand.layoutId])
  const name = useFit<HTMLHeadingElement>(p.name, 20)
  const concept = useFit<HTMLParagraphElement>(p.concept, 10.5)
  const copy = (hex: string) => {
    navigator.clipboard?.writeText(hex.toUpperCase()).catch(() => {})
    setCopied(hex.toUpperCase())
  }
  return (
    <>
      {/* point at a colour and the board shows only the caps of that colour */}
      {litHex && <style>{`.g-sheet[data-id="${p.id}"] .g-stage .key:not([data-c="${litHex.slice(1)}"]) { opacity: 0.16; }`}</style>}
      <div className="g-topline">
        <div className="g-spec">
          No. {String(number).padStart(3, '0')} <span>/ {SOURCE[p.source.kind] ?? 'Kit'} / {new Date(p.createdAt).toLocaleDateString([], { month: 'long', day: 'numeric' })}</span>
        </div>
        <div className="spacer" />
        <Confirm label="Delete" question="Delete?" size={15} tip={false} onConfirm={() => onRemove(p)} />
        <button className={`circle ${p.starred ? 'solid' : 'dashed'}`} title={p.starred ? 'Unstar' : 'Star'} aria-label={p.starred ? 'Unstar' : 'Star'} onClick={() => onStar(p)}><Icon name="star" size={15} fill={p.starred} /></button>
        <a className="g-edit" href={`#/p/${p.id}`}>Edit kit</a>
      </div>
      <h1 className="g-title" ref={name}>{p.name}</h1>
      <div className="g-stage"><a href={`#/p/${p.id}`} aria-label={`Edit ${p.name}`} dangerouslySetInnerHTML={board} /></div>
      <div className="g-copy"><p className="g-concept" ref={concept}>{p.concept}</p></div>
      <div className="g-legend">
        <h3>Palette</h3>
        <span>{used.length} colours{p.addons.length > 0 && `, ${p.addons.length} add-on kit${p.addons.length > 1 ? 's' : ''}`}</span>
        <span className="g-hint">{copied ? `${copied} copied` : lit ? 'Click to copy hex' : 'Hover to locate keys'}</span>
      </div>
      <div className={`g-samples ${used.length >= 6 ? 'dense' : ''}`} onPointerLeave={() => { setLit(null); setCopied('') }}>
        {used.map((c) => (
          <button key={c.id} style={{ background: c.hex, color: penOn(c.hex) }} title={`Copy ${c.hex.toUpperCase()}`} onPointerEnter={() => setLit(c.id)} onClick={() => copy(c.hex)}>
            <strong>{c.name}</strong>
            <span>{c.hex.toUpperCase()}<b>{stats.perColor[c.id]} keys</b></span>
          </button>
        ))}
      </div>
      <SheetFoot hand={hand} />
    </>
  )
})

/** Under every sheet: the layout all the boards are drawn on, and the way to the kits either side of this one. */
function SheetFoot({ hand }: { hand: InHand }) {
  return (
    <footer className="g-foot">
      <LayoutPicker layoutId={hand.layoutId} onChange={hand.onLayout} />
      <span className="g-tally">{pad2(hand.at + 1)} <span>/ {pad2(hand.total)}</span></span>
      <button className="circle dashed" disabled={hand.at <= 0} title="Previous" aria-label="Previous" onClick={() => hand.onMove(-1)}><Icon name="left" size={15} /></button>
      <button className="circle dashed" disabled={hand.at >= hand.total - 1} title="Next" aria-label="Next" onClick={() => hand.onMove(1)}><Icon name="right" size={15} /></button>
    </footer>
  )
}

/** A kit that is still being made, or one that failed: what it is working from, a blank board with a wave over it, and its log. */
function JobSheet({ job, i, n, hand, onDismiss }: { job: Job; i: number; n: number; hand: InHand; onDismiss: (id: string) => void }) {
  const running = job.status === 'running'
  const now = useNow(running)
  const log = useRef<HTMLPreElement>(null)
  const said = running ? job.log[job.log.length - 1] ?? 'starting…' : job.error ?? ''
  const name = useFit<HTMLHeadingElement>(job.title, 20)
  const concept = useFit<HTMLParagraphElement>(said, 10.5)
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [job.log.length])
  return (
    <>
      <div className="g-topline">
        <div className="g-spec">
          {running ? (job.kind === 'daily' ? 'Scouting' : 'Generating') : 'Failed'} <span>{n > 1 && `/ ${i + 1} of ${n} `}{running && <>/ <Roll value={elapsed(job.startedAt, now)} /></>}</span>
        </div>
        <div className="spacer" />
        {!running && <button className="g-edit" onClick={() => onDismiss(job.id)}>Dismiss</button>}
      </div>
      <h1 className="g-title" ref={name}>{job.title}</h1>
      <div className={`g-stage ${running ? 'wave' : 'failed'}`} style={{ '--lag': i } as React.CSSProperties}><div dangerouslySetInnerHTML={{ __html: renderSVG(BLANK, hand.layoutId, { unit: 60, quality: 'full' }) }} /></div>
      <div className="g-copy"><p className="g-concept" ref={concept}>{said}</p></div>
      <div className="g-legend"><h3>Log</h3></div>
      <pre className="g-log" ref={log}>{job.log.join('\n') || '…'}</pre>
      <SheetFoot hand={hand} />
    </>
  )
}

/** Before there is a first kit, the right side says how to make one, over the blank board it would start from. */
function Welcome({ layoutId, onBlank }: { layoutId: string; onBlank: () => void }) {
  const board = useMemo(() => ({ __html: renderSVG(BLANK, layoutId, { unit: 60, quality: 'full' }) }), [layoutId])
  return (
    <section className="g-sheet pending first">
      <div className="g-topline">
        <div className="g-spec">No. 001 <span>/ not made yet</span></div>
      </div>
      <h1 className="g-title">Make your first set</h1>
      <div className="g-stage"><div dangerouslySetInnerHTML={board} /></div>
      <div className="g-copy">
        <p className="g-concept">
          Describe an idea or drop a picture in the box on the left, and Claude drafts a set from it: which key takes which colour, on every layout at once. Or start from a blank board and paint it key by key. With the daily scout switched on in Settings, a couple of new ideas arrive every morning.
        </p>
      </div>
      <footer className="g-foot g-starts">
        <button className="g-edit" onClick={onBlank}>Start from a blank board</button>
        <a href="#/settings">Switch on the daily scout</a>
      </footer>
    </section>
  )
}

/** Where the gallery was left: coming back from a kit lands on the same one, under the same filter and order. */
const left = { filter: 'All' as Filter, order: 'By day' as Order, shown: null as string | null }

export function Gallery({ proposals, loaded, jobs, reload, onJob, onBlank }: { proposals: Proposal[]; loaded: boolean; jobs: Job[]; reload: () => void; onJob: () => void; onBlank: () => void }) {
  const [filter, setFilter] = useState<Filter>(left.filter)
  const [order, setOrder] = useState<Order>(left.order)
  const [searching, setSearching] = useState(false)
  const [q, setQ] = useState('')
  const [picked, setPicked] = useState<string | null>(null) // a colour chosen from the row
  const [shownId, setShownId] = useState<string | null>(left.shown)
  const [dir, setDir] = useState(0) // the way the last page turned, for the cards that arrive
  const [gone, setGone] = useState<string[]>([]) // failed jobs that were dismissed
  const [layoutId, setLayoutId] = useLayoutId()
  useEffect(() => void Object.assign(left, { filter, order, shown: shownId }), [filter, order, shownId])

  // a stable catalogue number: 1 is the oldest proposal
  const numbers = useMemo(() => {
    const m = new Map<string, number>()
    ;[...proposals].sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1)).forEach((p, i) => m.set(p.id, i + 1))
    return m
  }, [proposals])

  // proposals that arrive while the gallery is open come in with their caps filling in
  const known = useRef<Set<string> | null>(null)
  const freshTimer = useRef(0)
  const [fresh, setFresh] = useState<string[]>([])
  useEffect(() => {
    if (!loaded) return
    if (!known.current) {
      known.current = new Set(proposals.map((p) => p.id))
      return
    }
    const added = proposals.filter((p) => !known.current!.has(p.id)).map((p) => p.id)
    if (!added.length) return
    for (const id of added) known.current.add(id)
    setFresh(added)
    clearTimeout(freshTimer.current)
    freshTimer.current = window.setTimeout(() => setFresh([]), 2800)
  }, [proposals, loaded])
  useEffect(() => () => clearTimeout(freshTimer.current), [])

  const counts = useMemo(() => FILTERS.map((f) => proposals.filter((p) => matches(p, f)).length), [proposals])
  const asking = searching && (!!q.trim() || !!picked)
  const byColour = searching && (!!picked || q.toLowerCase().split(/\s+/).some((w) => HUES[w] || ALSO[w] || HEX.test(w)))

  // work in progress, and what failed in the last ten minutes
  const live = jobs.filter((j) => j.kind !== 'refine' && !gone.includes(j.id) && (j.status === 'running' || (j.status === 'error' && Date.now() - new Date(j.endedAt ?? j.startedAt).getTime() < TEN_MINUTES)))
  const liveSig = live.map((j) => `${j.id}:${j.status}:${j.expect ?? ''}:${j.log.length}`).join('|')
  const items = useMemo(() => {
    if (asking) {
      const found = proposals.map((p) => [p, answers(p, layoutId, q, picked)] as const).filter(([, a]) => a > 0)
      if (byColour) found.sort((a, b) => b[1] - a[1]) // the ones with most of that colour first
      return found.map(([p]): Item => ({ id: p.id, p }))
    }
    const kits = proposals.filter((p) => matches(p, filter))
    if (order === 'By colour') kits.sort((a, b) => spectrum(a) - spectrum(b))
    const making = live.flatMap((job) => {
      const n = job.status === 'running' ? Math.max(1, Math.min(8, job.expect ?? expected[job.id] ?? 1)) : 1
      return Array.from({ length: n }, (_, i): Item => ({ id: `job:${job.id}:${i}`, job, i, n }))
    })
    return [...making, ...kits.map((p): Item => ({ id: p.id, p }))]
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [proposals, filter, order, asking, byColour, q, picked, layoutId, liveSig])

  // the wall is cut to the room it has
  const wall = useRef<HTMLDivElement>(null)
  const [room, setRoom] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const el = wall.current!
    const measure = () => setRoom((r) => (r.w === el.clientWidth && r.h === el.clientHeight ? r : { w: el.clientWidth, h: el.clientHeight }))
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const f = cut(items.length, room.w || 600, room.h || 600)
  const pages = Math.max(1, Math.ceil(items.length / f.per))
  // the kit in hand; the page on the wall is always the one it stands on
  const at = Math.max(0, items.findIndex((x) => x.id === shownId))
  const current: Item | undefined = items[at]
  const page = Math.min(pages - 1, Math.floor(at / f.per))
  const here = items.slice(page * f.per, page * f.per + f.per)

  const take = useCallback((id: string | null, turned = 0) => {
    setDir(turned)
    setShownId(id)
  }, [])
  const state = useRef({ items, at, page, per: f.per, cols: f.cols, pages, searching, current })
  state.current = { items, at, page, per: f.per, cols: f.cols, pages, searching, current }
  const show = useCallback((i: number) => {
    const s = state.current
    const to = s.items[i]
    if (!to || i === s.at) return
    const p = Math.floor(i / s.per)
    take(to.id, p > s.page ? 1 : p < s.page ? -1 : 0)
  }, [take])
  const turn = useCallback((to: number) => {
    const s = state.current
    if (to < 0 || to >= s.pages || to === s.page) return
    take(s.items[to * s.per].id, to > s.page ? 1 : -1)
  }, [take])
  const move = useCallback((by: number) => show(state.current.at + by), [show])

  // Point at a card to take it in hand, click it to open it. It answers at once; only a pointer crossing at speed,
  // on its way somewhere else, is left alone until it slows.
  const rest = useRef(0)
  const was = useRef<{ x: number; y: number; t: number } | null>(null)
  const onPoint = (e: React.PointerEvent) => {
    const w = was.current
    const speed = w ? Math.hypot(e.clientX - w.x, e.clientY - w.y) / Math.max(1, e.timeStamp - w.t) : 0 // px per ms
    was.current = { x: e.clientX, y: e.clientY, t: e.timeStamp }
    const id = (e.target as HTMLElement).closest<HTMLElement>('.g-t')?.dataset.id
    clearTimeout(rest.current)
    if (!id || id === state.current.current?.id) return
    if (speed < 1.6) take(id)
    else rest.current = window.setTimeout(() => take(id), 35)
  }
  useEffect(() => () => clearTimeout(rest.current), [])

  const seek = useCallback((on: boolean) => {
    setSearching(on)
    if (!on) {
      setQ('')
      setPicked(null)
    }
  }, [])
  const qRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (searching) qRef.current?.focus()
  }, [searching])

  // the arrows walk the wall and turn the page at its edges; / searches, Enter opens the kit in hand
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      const s = state.current
      if (e.key === 'Escape' && s.searching) return seek(false)
      if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === '/') {
        e.preventDefault()
        return seek(true)
      }
      if (e.key === 'Enter' && s.current?.p && t.tagName !== 'BUTTON' && t.tagName !== 'A') location.hash = `#/p/${s.current.p.id}`
      if (e.key === 'PageDown') turn(s.page + 1)
      if (e.key === 'PageUp') turn(s.page - 1)
      const step = ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -s.cols, ArrowDown: s.cols } as Record<string, number>)[e.key]
      if (!step) return
      e.preventDefault()
      show(s.at + step)
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [seek, show, turn])

  const star = useCallback(async (p: Proposal) => {
    const full = await api.get(p.id)
    full.starred = !full.starred
    await api.save(full)
    reload()
  }, [reload])
  const remove = useCallback(async (p: Proposal) => {
    await api.remove(p.id)
    reload()
  }, [reload])
  const dismiss = useCallback((id: string) => setGone((g) => [...g, id]), [])

  // Kits in hand are sheets laid one over another. A new one fades in on top of the one before, which stays whole
  // underneath until it is covered: nothing ever fades out.
  const [stack, setStack] = useState<{ id: string; n: number; first: boolean }[]>([])
  const top = stack[stack.length - 1]
  if (current ? top?.id !== current.id : stack.length > 0) setStack(current ? [...stack.slice(-2), { id: current.id, n: (top?.n ?? 0) + 1, first: !top }] : [])
  const hand: InHand = useMemo(() => ({ at, total: items.length, layoutId, onLayout: setLayoutId, onMove: move }), [at, items.length, layoutId, setLayoutId, move])

  const day = (x: Item) => new Date(x.p ? x.p.createdAt : x.job.startedAt).toLocaleDateString([], { day: 'numeric', month: 'short' })
  const span = order === 'By day' && here.length && !byColour ? (day(here[0]) === day(here[here.length - 1]) ? day(here[0]) : `${day(here[0])} – ${day(here[here.length - 1])}`) : ''
  // the room a card leaves for its board
  const art = { w: (f.w - (f.big ? 34 : 26)) * 0.95, h: (f.h - (f.big ? 62 : 50)) * 0.92 }

  return (
    <>
      <div className="g-index">
        <div className={`g-top ${searching ? 'searching' : ''}`}>
          <div inert={searching}>
            <Composer onJob={onJob} />
            <div className="g-head">
              <div className="g-tabs" role="tablist" aria-label="Kits to show">
                {FILTERS.map((x, i) => (
                  <button key={x} role="tab" aria-selected={filter === x} className={`g-tab ${filter === x ? 'on' : ''}`} onClick={() => { setFilter(x); take(null) }}>
                    {x}
                    <span><Roll value={counts[i]} /></span>
                  </button>
                ))}
              </div>
              <button className="circle dashed" data-tip="Search · /" aria-label="Search" onClick={() => seek(true)}><Icon name="search" size={15} /></button>
            </div>
          </div>
          {/* Searching is a state of the whole top of the column: one panel stands where the idea box and the filters
              were, exactly as tall as they are, so the cards below never move. */}
          <div className="g-find" inert={!searching}>
            <label className="g-find-line">
              <Icon name="search" size={15} />
              <input ref={qRef} value={q} placeholder="Search by name or colour" aria-label="Search by name or colour" spellCheck={false} onChange={(e) => { setQ(e.target.value); take(null) }} />
              <button className="circle dashed" title="Close · Esc" aria-label="Close the search" onClick={(e) => { e.preventDefault(); seek(false) }}><Icon name="x" size={15} /></button>
            </label>
            <div className="g-hues">
              {Object.entries(HUES).map(([name, c]) => (
                <button key={name} className={picked === name ? 'on' : ''} title={name} aria-label={name} aria-pressed={picked === name} style={{ '--c': c } as React.CSSProperties} onClick={() => { setPicked(picked === name ? null : name); take(null) }} />
              ))}
            </div>
          </div>
        </div>

        {/* the folder the tabs open: its corner squares off under the first tab, which is part of it */}
        <div className={`g-folder ${filter !== FILTERS[0] || searching ? 'round' : ''}`}>
        <div className="g-wall" ref={wall}>
          <div
            className={`g-tiles ${f.big ? 'big' : ''}`}
            style={{ '--cols': f.cols, '--w': `${f.w.toFixed(2)}px`, '--h': `${f.h.toFixed(2)}px`, '--gap': `${f.gap}px`, '--dir': dir, '--aw': `${art.w.toFixed(1)}px`, '--ah': `${art.h.toFixed(1)}px` } as React.CSSProperties}
            onPointerMove={onPoint}
            onPointerLeave={() => { clearTimeout(rest.current); was.current = null }}
          >
            {here.map((x, i) => (
              <Tile key={x.id} item={x} number={x.p ? numbers.get(x.p.id) ?? 0 : 0} layoutId={layoutId} on={x.id === current?.id} fresh={fresh.includes(x.id)} order={i} />
            ))}
            {loaded && !items.length && <p className="g-none">{proposals.length ? 'Nothing matches.' : 'Nothing here yet. Describe an idea above, or switch on the daily scout in Settings.'}</p>}
          </div>
        </div>
        </div>

        <div className="g-pager">
          <button className="circle dashed" disabled={page <= 0} title="Previous page" aria-label="Previous page" onClick={() => turn(page - 1)}><Icon name="left" size={15} /></button>
          <button className="circle dashed" disabled={page >= pages - 1} title="Next page" aria-label="Next page" onClick={() => turn(page + 1)}><Icon name="right" size={15} /></button>
          {items.length > 0 && <b>{page + 1} / {pages}</b>}
          <span className="dim">{span}</span>
          <div className="spacer" />
          {byColour ? (
            <span className="dim">Most of it first</span>
          ) : (
            <div className="seg">
              {ORDERS.map((o) => (
                <button key={o} className={o === order ? 'on' : ''} onClick={() => setOrder(o)}>{o}</button>
              ))}
            </div>
          )}
        </div>
      </div>

      <main className="g-view">
        {loaded && !proposals.length && !stack.length && <Welcome layoutId={layoutId} onBlank={onBlank} />}
        {stack.map((s) => {
          // the one underneath stays whole even when the list it came from has changed
          const kit = proposals.find((p) => p.id === s.id)
          const x: Item | undefined = items.find((it) => it.id === s.id) ?? (kit && { id: kit.id, p: kit })
          if (!x) return null
          const onTop = s === top
          return (
            <section
              key={s.n}
              className={`g-sheet ${x.p ? '' : 'pending'} ${s.first ? 'first' : ''} ${onTop ? '' : 'under'}`}
              data-id={x.id}
              style={x.p ? groundOf(x.p) : undefined}
              inert={!onTop}
              onAnimationEnd={onTop ? (e) => e.target === e.currentTarget && setStack((was) => was.slice(-1)) : undefined}
            >
              {x.p ? <KitSheet p={x.p} number={numbers.get(x.p.id) ?? 0} hand={hand} onStar={star} onRemove={remove} /> : <JobSheet job={x.job} i={x.i} n={x.n} hand={hand} onDismiss={dismiss} />}
            </section>
          )
        })}
      </main>
    </>
  )
}
