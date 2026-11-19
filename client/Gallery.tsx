import { useEffect, useMemo, useRef, useState } from 'react'
import type { Proposal } from '../shared/model.ts'
import { api, type Job } from './api.ts'
import { Thumb } from './Board.tsx'
import { Icon, LayoutSelect, elapsed, inkOn, pad2, posterColor, useNow } from './ui.tsx'

const IDEAS = ['a sleepy frog', 'a slice of pizza', 'a lighthouse at dusk', 'a cassette tape', 'a panda eating bamboo', 'a cut avocado', 'a ladybird', 'a sunset over water', 'a cup of ramen', 'a ghost', 'an owl at night', 'a kiwi cross-section']

function Composer({ onJob }: { onJob: () => void }) {
  const [prompt, setPrompt] = useState('')
  const [image, setImage] = useState<{ name: string; url: string } | null>(null)
  const [variants, setVariants] = useState(3)
  const [focus, setFocus] = useState('tkl')
  const [busy, setBusy] = useState(false)
  const [over, setOver] = useState(false)
  const [err, setErr] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const ideas = useMemo(() => [...IDEAS].sort(() => Math.random() - 0.5).slice(0, 4), [])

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
      await api.generate({ prompt: text, image: image?.name, variants, focus })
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
            <button className="circle sm solid" onClick={() => setImage(null)} title="Remove picture"><Icon name="x" size={14} /></button>
          </span>
        ) : (
          <button className="circle dashed" onClick={() => fileRef.current?.click()} title="Attach a picture"><Icon name="image" /></button>
        )}
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => attach(e.target.files?.[0])} />
        <span className="sentence">
          Make
          <select className="tselect" value={variants} onChange={(e) => setVariants(Number(e.target.value))}>
            {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n} {n === 1 ? 'variant' : 'variants'}</option>)}
          </select>
          composed for
          <LayoutSelect value={focus} onChange={setFocus} />
        </span>
        <div className="spacer" />
        {err && <span className="err">{err}</span>}
        <button className="circle lg solid" disabled={!ready} onClick={() => go()} title="Generate (Enter)"><Icon name="up" size={24} /></button>
      </div>
      <div className="ideas">
        <span>Try</span>
        {ideas.map((i) => (
          <button key={i} onClick={() => setPrompt(i)}>{i}</button>
        ))}
      </div>
    </div>
  )
}

function Jobs({ jobs }: { jobs: Job[] }) {
  const [open, setOpen] = useState<string | null>(null)
  const recent = jobs.filter((x) => x.status === 'running' || Date.now() - new Date(x.endedAt ?? x.startedAt).getTime() < 10 * 60_000)
  const now = useNow(recent.some((x) => x.status === 'running'))
  if (!recent.length) return null
  return (
    <div className="jobs">
      {recent.map((job) => (
        <div key={job.id} className={`job ${job.status}`} onClick={() => setOpen(open === job.id ? null : job.id)}>
          <div className="job-head">
            <i className={`dot ${job.status === 'running' ? 'live' : ''}`} />
            <div className="job-text">
              <b>{job.title}</b>
              <span>{job.status === 'running' ? job.log[job.log.length - 1] ?? 'starting…' : job.status === 'error' ? job.error : `${job.proposalIds.length} proposal${job.proposalIds.length === 1 ? '' : 's'} ready`}</span>
            </div>
            <span className="job-time">{elapsed(job.startedAt, job.endedAt ? new Date(job.endedAt).getTime() : now)}</span>
          </div>
          {job.status === 'running' && <div className="ruler moving" />}
          {open === job.id && <pre>{job.log.join('\n') || '…'}</pre>}
        </div>
      ))}
    </div>
  )
}

const FILTERS = ['All', 'New', 'Starred', 'Daily', 'Mine'] as const
type Filter = (typeof FILTERS)[number]
const matches = (p: Proposal, f: Filter) => f === 'All' || (f === 'New' && !p.seen) || (f === 'Starred' && p.starred) || (f === 'Daily' && p.source.kind === 'daily') || (f === 'Mine' && p.source.kind !== 'daily')

function dayLabel(iso: string): string {
  const d = new Date(iso)
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const diff = Math.round((start(new Date()) - start(d)) / 86_400_000)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Yesterday'
  return d.toLocaleDateString([], { month: 'long', day: 'numeric', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })
}

export function Gallery({ proposals, loaded, jobs, reload, onJob }: { proposals: Proposal[]; loaded: boolean; jobs: Job[]; reload: () => void; onJob: () => void }) {
  const [filter, setFilter] = useState<Filter>('All')
  const [q, setQ] = useState('')
  const [layoutId, setLayoutId] = useState(() => localStorage.getItem('kp.galleryLayout') || 'tkl')
  useEffect(() => localStorage.setItem('kp.galleryLayout', layoutId), [layoutId])

  // a stable catalogue number: 1 is the oldest proposal
  const numbers = useMemo(() => {
    const m = new Map<string, number>()
    ;[...proposals].sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1)).forEach((p, i) => m.set(p.id, i + 1))
    return m
  }, [proposals])

  const days = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const out: { label: string; items: Proposal[] }[] = []
    for (const p of proposals) {
      if (!matches(p, filter)) continue
      if (needle && !`${p.name} ${p.concept} ${p.source.prompt ?? ''}`.toLowerCase().includes(needle)) continue
      const label = dayLabel(p.createdAt)
      if (out[out.length - 1]?.label === label) out[out.length - 1].items.push(p)
      else out.push({ label, items: [p] })
    }
    return out
  }, [proposals, filter, q])
  const shown = days.reduce((n, d) => n + d.items.length, 0)

  const star = async (p: Proposal) => {
    const full = await api.get(p.id)
    full.starred = !full.starred
    await api.save(full)
    reload()
  }
  const remove = async (p: Proposal) => {
    if (!confirm(`Delete "${p.name}"? It moves to data/trash.`)) return
    await api.remove(p.id)
    reload()
  }
  const blank = async () => {
    const p = await api.create({})
    location.hash = `#/p/${p.id}`
  }

  return (
    <main className="gallery">
      <section className="hero">
        <Composer onJob={onJob} />
        <Jobs jobs={jobs} />
      </section>

      <div className="filters">
        <div className="tabs">
          {FILTERS.map((f) => (
            <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>
              {f}
              <sup>{proposals.filter((p) => matches(p, f)).length}</sup>
            </button>
          ))}
        </div>
        <div className="spacer" />
        <input className="search" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="sentence">
          shown on
          <LayoutSelect value={layoutId} onChange={setLayoutId} />
        </span>
        <button className="textbtn" onClick={blank}><Icon name="plus" size={15} /> Blank</button>
      </div>

      {loaded && !shown && <p className="empty">{proposals.length ? 'Nothing matches.' : 'Nothing here yet. Describe an idea above, or switch on the daily scout in Settings.'}</p>}

      {days.map((day) => (
        <section key={day.label}>
          <h2 className="day">
            {day.label} <span className="dim">{day.items.length}</span>
          </h2>
          <div className="grid">
            {day.items.map((p) => {
              const bg = posterColor(p)
              return (
                <a key={p.id} className="card" href={`#/p/${p.id}`} style={{ background: bg, color: inkOn(bg) }}>
                  <div className="card-top">
                    <span className="num">{pad2(numbers.get(p.id) ?? 0)}</span>
                    {!p.seen && <span className="flag"><i className="dot" /> New</span>}
                    {p.source.kind === 'daily' && <span className="flag">Daily</span>}
                    {p.source.image && <span className="flag">From picture</span>}
                    <div className="spacer" />
                    <button className="card-act hide" title="Delete" onClick={(e) => { e.preventDefault(); remove(p) }}><Icon name="trash" size={16} /></button>
                    <button className={`card-act ${p.starred ? '' : 'hide'}`} title={p.starred ? 'Unstar' : 'Star'} onClick={(e) => { e.preventDefault(); star(p) }}><Icon name="star" size={18} fill={p.starred} /></button>
                  </div>
                  <div className="card-art">
                    <Thumb kit={p} layoutId={layoutId} />
                  </div>
                  <div className="card-foot">
                    <b>{p.name}</b>
                    <p>{p.concept}</p>
                    <div className="swatches">
                      {p.colors.map((c) => <i key={c.id} style={{ background: c.hex }} title={c.name} />)}
                      {p.addons.length > 0 && <span>+{p.addons.length} add-on{p.addons.length > 1 ? 's' : ''}</span>}
                    </div>
                  </div>
                </a>
              )
            })}
          </div>
        </section>
      ))}
    </main>
  )
}
