import { memo, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { LAYOUTS } from '../shared/layouts.ts'
import { blankProposal, layoutStats, type Proposal } from '../shared/model.ts'
import { api, type Job } from './api.ts'
import { Thumb } from './Board.tsx'
import { Confirm, Flip, LayoutPicker, Pick, Roll, Seek, Stepper, useLayoutId } from './kit.tsx'
import { Icon, elapsed, inkOn, pad2, posterColor, useNow } from './ui.tsx'

const IDEAS = ['a sleepy frog', 'a slice of pizza', 'a lighthouse at dusk', 'a cassette tape', 'a panda eating bamboo', 'a cut avocado', 'a ladybird', 'a sunset over water', 'a cup of ramen', 'a ghost', 'an owl at night', 'a kiwi cross-section']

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

function Composer({ onJob }: { onJob: () => void }) {
  const [prompt, setPrompt] = useState('')
  const [image, setImage] = useState<{ name: string; url: string } | null>(null)
  const [variants, setVariants] = useState(3)
  const [busy, setBusy] = useState(false)
  const [over, setOver] = useState(false)
  const [err, setErr] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const ideas = useMemo(() => [...IDEAS].sort(() => Math.random() - 0.5).slice(0, 5), [])

  const attach = async (f: Blob | null | undefined) => {
    if (!f || !f.type.startsWith('image/')) return
    setErr('')
    try {
      setImage(await api.upload(f))
    } catch (e: any) {
      setErr(e.message)
    }
  }
  const go = async (text = prompt) => {
    if (busy || (!text.trim() && !image)) return
    setBusy(true)
    setErr('')
    try {
      const job = await api.generate({ prompt: text, image: image?.name, variants })
      expect(job.id, variants)
      setPrompt('')
      setImage(null)
      onJob()
    } catch (e: any) {
      setErr(e.message)
    }
    setBusy(false)
  }
  const ready = !busy && (!!prompt.trim() || !!image)
  return (
    <div
      className={`composer ${over ? 'over' : ''}`}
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
      <textarea
        value={prompt}
        rows={2}
        placeholder="Describe an idea, or drop a picture here"
        onChange={(e) => setPrompt(e.target.value)}
        onPaste={(e) => {
          const f = [...e.clipboardData.files][0]
          if (f) attach(f)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            go()
          }
        }}
      />
      <div className="composer-row">
        {image ? (
          <span className="attached">
            <img src={image.url} alt="" />
            <button className="circle sm solid" onClick={() => setImage(null)} title="Remove picture" aria-label="Remove picture"><Icon name="x" size={14} /></button>
          </span>
        ) : (
          <button className="circle dashed" onClick={() => fileRef.current?.click()} data-tip="Attach a picture" aria-label="Attach a picture"><Icon name="image" /></button>
        )}
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => attach(e.target.files?.[0])} />
        <span className="sentence">
          Make
          <Stepper value={variants} min={1} max={4} onChange={setVariants} label="Variants" />
          {variants === 1 ? 'variant' : 'variants'}
        </span>
        <div className="ideas">
          <span>Try</span>
          {ideas.map((i) => (
            <button key={i} onClick={() => setPrompt(i)}>{i}</button>
          ))}
        </div>
        {err && <span className="err">{err}</span>}
        <button className="circle lg solid" disabled={!ready} onClick={() => go()} data-tip="Generate · Enter" aria-label="Generate"><Icon name="up" size={24} /></button>
      </div>
    </div>
  )
}

const BLANK = blankProposal()
const LAYOUT_IDS = LAYOUTS.map((l) => l.id)
const TEN_MINUTES = 10 * 60_000

/**
 * Work in progress sits in the grid as the cards it is about to become: blank boards with a wave running
 * over them, one per proposal on its way. A job that failed stays for a while with its reason.
 */
function Pending({ jobs, layoutId }: { jobs: Job[]; layoutId: string }) {
  const [open, setOpen] = useState<string | null>(null)
  const [gone, setGone] = useState<string[]>([])
  const live = jobs.filter((j) => j.kind !== 'refine' && !gone.includes(j.id) && (j.status === 'running' || (j.status === 'error' && Date.now() - new Date(j.endedAt ?? j.startedAt).getTime() < TEN_MINUTES)))
  const now = useNow(live.some((j) => j.status === 'running'))
  if (!live.length) return null
  const shown = live.find((j) => j.id === open)
  return (
    <section>
      <h2 className="day" data-flip="day:now">
        Now <span className="dim"><Roll value={live.filter((j) => j.status === 'running').length} /></span>
      </h2>
      <div className="grid">
        {live.map((job) => {
          const running = job.status === 'running'
          const n = running ? Math.max(1, Math.min(8, job.expect ?? expected[job.id] ?? 1)) : 1
          return Array.from({ length: n }, (_, i) => (
            <div key={`${job.id}-${i}`} data-flip={`${job.id}-${i}`} className={`card pending ${job.status}`} role="button" tabIndex={0} title="Show the log" onClick={() => setOpen(open === job.id ? null : job.id)} onKeyDown={(e) => e.key === 'Enter' && setOpen(open === job.id ? null : job.id)}>
              <div className="card-top">
                <span className="flag">
                  <i className={`dot ${running ? 'live' : ''}`} /> {running ? (job.kind === 'daily' ? 'Scouting' : 'Generating') : 'Failed'}
                </span>
                {n > 1 && <span className="flag">{i + 1} of {n}</span>}
                <div className="spacer" />
                {running ? (
                  <Roll className="card-time" value={elapsed(job.startedAt, now)} />
                ) : (
                  <button className="card-act keep" aria-label="Dismiss" title="Dismiss" onClick={(e) => { e.stopPropagation(); setGone([...gone, job.id]) }}><Icon name="x" size={16} /></button>
                )}
              </div>
              <div className={`card-art ${running ? 'wave' : ''}`} style={{ '--lag': i } as React.CSSProperties}>
                <Thumb kit={BLANK} layoutId={layoutId} />
              </div>
              <div className="card-foot">
                <b>{job.title}</b>
                <p>{running ? job.log[job.log.length - 1] ?? 'starting…' : job.error}</p>
              </div>
            </div>
          ))
        })}
      </div>
      {shown && <pre className="job-log">{shown.log.join('\n') || '…'}</pre>}
    </section>
  )
}

const FILTERS = ['All', 'New', 'Starred', 'Daily', 'Mine'] as const
type Filter = (typeof FILTERS)[number]
const matches = (p: Proposal, f: Filter) => f === 'All' || (f === 'New' && !p.seen) || (f === 'Starred' && p.starred) || (f === 'Daily' && p.source.kind === 'daily') || (f === 'Mine' && p.source.kind !== 'daily')

/** The stretch of time a proposal is filed under: single days while they are recent, then whole months. */
function whenLabel(iso: string): string {
  const d = new Date(iso)
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const diff = Math.round((start(new Date()) - start(d)) / 86_400_000)
  if (diff <= 0) return 'Today'
  if (diff === 1) return 'Yesterday'
  if (diff <= 7) return 'Previous 7 days'
  return d.toLocaleDateString([], { month: 'long', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })
}

// ---- which cards are worth drawing ----
type Zone = 'far' | 'near' | 'seen' // out of reach, within a screen of the window, in it
const watched = new Map<Element, (z: { near?: boolean; seen?: boolean }) => void>()
const watch = (margin: string, key: 'near' | 'seen') =>
  typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver((es) => es.forEach((e) => watched.get(e.target)?.({ [key]: e.isIntersecting })), { rootMargin: margin })
const nearby = watch('100% 0px', 'near')
const onScreen = watch('0px', 'seen')

// Cards coming up are drawn one at a time, whenever the page has a moment: a whole row at once would catch the scroll
const line: (() => void)[] = []
let pumping = false
const idle = (fn: (d?: IdleDeadline) => void) => ('requestIdleCallback' in window ? requestIdleCallback(fn, { timeout: 120 }) : setTimeout(fn, 16))
function pump(d?: IdleDeadline) {
  // drawn here and now, so the time it took counts against the moment there was
  do flushSync(() => line.shift()?.())
  while (line.length && (d?.timeRemaining() ?? 0) > 12)
  pumping = line.length > 0
  if (pumping) idle(pump)
}
function queue(fn: () => void) {
  line.push(fn)
  if (!pumping) idle(pump)
  pumping = true
}

function useZone(): [React.RefObject<HTMLAnchorElement | null>, Zone] {
  const ref = useRef<HTMLAnchorElement>(null)
  const [zone, setZone] = useState<Zone>(nearby ? 'far' : 'seen')
  useLayoutEffect(() => {
    const el = ref.current!
    if (!nearby || !onScreen) return
    const r = el.getBoundingClientRect()
    const at = { near: r.bottom > -innerHeight && r.top < 2 * innerHeight, seen: r.bottom > 0 && r.top < innerHeight }
    const of = (): Zone => (at.seen ? 'seen' : at.near ? 'near' : 'far')
    setZone(at.seen ? 'seen' : 'far') // what is in the window is there from the first frame; the rest follows
    watched.set(el, (z) => {
      Object.assign(at, z)
      // one that is already drawn keeps its board; by its turn in the line a card may have gone by, so it looks again
      if (at.seen) setZone('seen')
      else if (at.near) queue(() => watched.has(el) && setZone(of()))
      else setZone('far')
    })
    nearby.observe(el)
    onScreen.observe(el)
    return () => {
      watched.delete(el)
      nearby.unobserve(el)
      onScreen.unobserve(el)
    }
  }, [])
  return [ref, zone]
}

/**
 * A proposal as a poster: its board on the layout being shown, its name, and a strip of what the kit is made of.
 * Away from the window it is only its colour, its number and its name. A board is over a thousand shapes, so the page
 * draws the few that can be seen, and takes as long with a thousand proposals as with twenty.
 */
const Card = memo(function Card({ p, number, layoutId, fresh, onStar, onRemove }: { p: Proposal; number: number; layoutId: string; fresh: boolean; onStar: (p: Proposal) => void; onRemove: (p: Proposal) => void }) {
  const [ref, zone] = useZone()
  const later = useDeferredValue(layoutId)
  const bg = posterColor(p)
  return (
    <a ref={ref} className={`card ${fresh ? 'fresh' : ''}`} data-id={p.id} data-flip={p.id} href={`#/p/${p.id}`} style={{ '--bg': bg, '--on': inkOn(bg) } as React.CSSProperties}>
      {zone === 'far' ? (
        <>
          <div className="card-top"><span className="num">{pad2(number)}</span></div>
          <div className="card-art" />
          <div className="card-foot"><b>{p.name}</b><p /><div className="strip-row" /></div>
        </>
      ) : (
        // a change of layout redraws what is on screen at once, and what is just outside it when there is a moment
        <CardFace p={p} number={number} layoutId={zone === 'seen' ? layoutId : later} onStar={onStar} onRemove={onRemove} />
      )}
    </a>
  )
})

const CardFace = memo(function CardFace({ p, number, layoutId, onStar, onRemove }: { p: Proposal; number: number; layoutId: string; onStar: (p: Proposal) => void; onRemove: (p: Proposal) => void }) {
  const [lit, setLit] = useState<string | null>(null) // the colour the pointer is on, in the strip
  const stats = useMemo(() => layoutStats(p, layoutId), [p, layoutId])
  const used = p.colors.filter((c) => stats.perColor[c.id])
  const litColor = used.find((c) => c.id === lit)
  return (
    <>
      {/* point at a colour in the strip and the board shows only the caps of that colour */}
      {litColor && <style>{`.card[data-id="${p.id}"] .key:not([data-c="${litColor.hex.slice(1)}"]) { opacity: 0.16; }`}</style>}
      <div className="card-top">
        <span className="num" title={new Date(p.createdAt).toLocaleDateString([], { dateStyle: 'long' })}>{pad2(number)}</span>
        {!p.seen && <span className="flag"><i className="dot" /> New</span>}
        {p.source.kind === 'daily' && <span className="flag">Daily</span>}
        {p.source.image && <span className="flag icon" title="Made from a picture"><Icon name="image" size={13} /></span>}
      </div>
      <div className="card-acts">
        <Confirm className="card-act" label="Delete" question="Delete?" size={16} tip={false} onConfirm={() => onRemove(p)} />
        <button className={`card-act ${p.starred ? 'keep' : ''}`} title={p.starred ? 'Unstar' : 'Star'} aria-label={p.starred ? 'Unstar' : 'Star'} onClick={(e) => { e.preventDefault(); onStar(p) }}><Icon name="star" size={17} fill={p.starred} /></button>
      </div>
      <div className="card-art">
        <Thumb kit={p} layoutId={layoutId} />
      </div>
      <div className="card-foot">
        <b>{p.name}</b>
        <p>{p.concept}</p>
        {/* the count reads above the strip, on the text column: a line of small type does not sit in the round corner */}
        <div className="strip-row">
          <span>
            {litColor ? (
              <>{litColor.name} · <Roll value={stats.perColor[litColor.id]} /></>
            ) : (
              <><Roll value={used.length} /> colors{p.addons.length > 0 && ` · +${p.addons.length} add-on${p.addons.length > 1 ? 's' : ''}`}</>
            )}
          </span>
          <div className="strip" onPointerLeave={() => setLit(null)}>
            {used.map((c) => (
              <i key={c.id} className={lit && lit !== c.id ? 'off' : ''} style={{ flexGrow: stats.perColor[c.id], background: c.hex }} onPointerEnter={() => setLit(c.id)} />
            ))}
          </div>
        </div>
      </div>
    </>
  )
})

/** Where the gallery was left: coming back from a kit lands on the same card, under the same filter and search. */
const left = { filter: 'All' as Filter, q: '', y: 0 }

/** Puts the page back where it was. It stands before the cards, so they find out where they are after it has moved. */
function Return() {
  useLayoutEffect(() => {
    if (left.y) window.scrollTo(0, left.y)
    const on = () => (left.y = window.scrollY)
    window.addEventListener('scroll', on, { passive: true })
    return () => window.removeEventListener('scroll', on)
  }, [])
  return null
}

/** Which stretch of time is on screen, and a way straight to any other. */
function Jump({ sections }: { sections: { label: string; items: Proposal[] }[] }) {
  const [at, setAt] = useState(0)
  const sig = sections.map((s) => `${s.label}${s.items.length}`).join()
  const bar = () => document.querySelector('.layouts-wrap.pinned')?.getBoundingClientRect().bottom ?? 0
  const heads = () => [...document.querySelectorAll<HTMLElement>('[data-when]')]
  useEffect(() => {
    let frame = 0
    const look = () => {
      frame = 0
      const line = bar() + 80
      setAt(Math.max(0, heads().filter((h) => h.getBoundingClientRect().top < line).length - 1))
    }
    const on = () => (frame ||= requestAnimationFrame(look))
    look()
    window.addEventListener('scroll', on, { passive: true })
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', on)
    }
  }, [sig])
  if (sections.length < 2) return null
  const now = sections[Math.min(at, sections.length - 1)].label
  return (
    <Pick
      className="jump"
      title="Jump to another time"
      value={now}
      options={sections.map((s) => ({ id: s.label, name: s.label, note: s.items.length }))}
      onPick={(id) => {
        const h = heads().find((x) => x.dataset.when === id)
        // the bar is as tall once it is pinned as it is now, wherever it happens to be
        const tall = document.querySelector('.layouts-wrap.pinned')?.getBoundingClientRect().height ?? 0
        if (h) window.scrollTo(0, window.scrollY + h.getBoundingClientRect().top - tall - 24)
      }}
    />
  )
}

export function Gallery({ proposals, loaded, jobs, reload, onJob }: { proposals: Proposal[]; loaded: boolean; jobs: Job[]; reload: () => void; onJob: () => void }) {
  const [filter, setFilter] = useState<Filter>(left.filter)
  const [q, setQ] = useState(left.q)
  useEffect(() => void Object.assign(left, { filter, q }), [filter, q])
  const [layoutId, setLayoutId] = useLayoutId()

  // ← and → step through the layouts here as they do in the editor
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
      e.preventDefault()
      setLayoutId(LAYOUT_IDS[(LAYOUT_IDS.indexOf(layoutId) + (e.key === 'ArrowRight' ? 1 : LAYOUT_IDS.length - 1)) % LAYOUT_IDS.length])
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [layoutId, setLayoutId])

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
  const days = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const out: { label: string; items: Proposal[] }[] = []
    for (const p of proposals) {
      if (!matches(p, filter)) continue
      if (needle && !`${p.name} ${p.concept} ${p.source.prompt ?? ''}`.toLowerCase().includes(needle)) continue
      const label = whenLabel(p.createdAt)
      if (out[out.length - 1]?.label === label) out[out.length - 1].items.push(p)
      else out.push({ label, items: [p] })
    }
    return out
  }, [proposals, filter, q])
  const shown = days.reduce((n, d) => n + d.items.length, 0)
  // everything that decides which cards are on the page and in what order; when it changes, the grid moves as one
  const sig = [...jobs.filter((j) => j.kind !== 'refine').map((j) => `${j.id}:${j.status}:${j.expect ?? ''}`), ...days.map((d) => `${d.label}=${d.items.map((p) => p.id).join(',')}`)].join('|')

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
  const blank = async () => {
    const p = await api.create({})
    location.hash = `#/p/${p.id}`
  }

  return (
    <main className="gallery">
      <Composer onJob={onJob} />

      <div className="filters">
        <div className="tabs">
          {FILTERS.map((f, i) => (
            <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>
              {f}
              <sup><Roll value={counts[i]} /></sup>
            </button>
          ))}
        </div>
        <div className="spacer" />
        <Seek value={q} onChange={setQ} />
        <button className="textbtn" onClick={blank}><Icon name="plus" size={15} /> Blank</button>
      </div>

      {/* one picker for every card: the whole gallery changes layout at once */}
      <LayoutPicker layoutId={layoutId} onChange={setLayoutId} className="pinned">
        <Jump sections={days} />
      </LayoutPicker>
      <Return />

      <Flip sig={sig}>
      <Pending jobs={jobs} layoutId={layoutId} />

      {loaded && !shown && <p className="empty" data-flip="empty">{proposals.length ? 'Nothing matches.' : 'Nothing here yet. Describe an idea above, or switch on the daily scout in Settings.'}</p>}

      {days.map((day) => (
        <section key={day.label}>
          <h2 className="day" data-flip={`day:${day.label}`} data-when={day.label}>
            {day.label} <span className="dim"><Roll value={day.items.length} /></span>
          </h2>
          <div className="grid">
            {day.items.map((p) => (
              <Card key={p.id} p={p} number={numbers.get(p.id) ?? 0} layoutId={layoutId} fresh={fresh.includes(p.id)} onStar={star} onRemove={remove} />
            ))}
          </div>
        </section>
      ))}
      </Flip>
    </main>
  )
}
