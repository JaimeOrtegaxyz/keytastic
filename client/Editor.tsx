import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { KEYS } from '../shared/keys.ts'
import { KEY_LAYOUTS, LAYOUTS, LAYOUT_BY_ID, LAYOUT_GROUPS } from '../shared/layouts.ts'
import { kitState, layoutStats, resolveColorId, uid, type KitState, type Proposal } from '../shared/model.ts'
import { renderSVG, renderSheet } from '../shared/svg.ts'
import { api, type Job } from './api.ts'
import { Board, Thumb } from './Board.tsx'
import { Board3D } from './Board3D.tsx'
import { Icon, inkOn, pad2, posterColor } from './ui.tsx'

type Tool = 'paint' | 'erase' | 'pick'
type View = 'flat' | '3d' | 'all'

function download(name: string, blob: Blob) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}

async function svgToPng(svg: string, scale = 2): Promise<Blob> {
  const img = new Image()
  img.src = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
  await img.decode()
  const c = document.createElement('canvas')
  c.width = img.width * scale
  c.height = img.height * scale
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
  URL.revokeObjectURL(img.src)
  return new Promise((res) => c.toBlob((b) => res(b!), 'image/png'))
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'keypix'

export function Editor({ id, jobs, onJob, onChanged }: { id: string; jobs: Job[]; onJob: () => void; onChanged: () => void }) {
  const [p, setP] = useState<Proposal | null>(null)
  const [missing, setMissing] = useState(false)
  const [layoutId, setLayoutId] = useState(() => localStorage.getItem('kp.layout') || 'tkl')
  const [view, setView] = useState<View>('flat')
  const [legends, setLegends] = useState(true)
  const [mirror, setMirror] = useState(false)
  const [exposure, setExposure] = useState(() => Number(localStorage.getItem('kp.exposure')) || 1)
  useEffect(() => localStorage.setItem('kp.exposure', String(exposure)), [exposure])
  const [brush, setBrush] = useState('')
  const [tool, setTool] = useState<Tool>('paint')
  const [target, setTarget] = useState('base') // 'base' or an add-on id
  const [hover, setHover] = useState<string | null>(null)
  const [instruction, setInstruction] = useState('')
  const [refineJob, setRefineJob] = useState<string | null>(null)
  const [saved, setSaved] = useState(true)
  const cur = useRef<Proposal | null>(null)
  const undo = useRef<string[]>([])
  const redo = useRef<string[]>([])
  const lastEdit = useRef({ kind: '', at: 0 })
  const stroke = useRef(0)
  const saveTimer = useRef(0)

  useEffect(() => localStorage.setItem('kp.layout', layoutId), [layoutId])

  const load = useCallback(async () => {
    try {
      const got = await api.get(id)
      if (!got.seen) {
        got.seen = true
        await api.save(got)
        onChanged()
      }
      cur.current = got
      setP(got)
      setBrush((b) => (got.colors.some((c) => c.id === b) ? b : (got.colors.find((c) => c.id !== got.base) ?? got.colors[0])?.id ?? ''))
    } catch {
      setMissing(true)
    }
  }, [id, onChanged])
  useEffect(() => {
    load()
  }, [load])

  const flush = useCallback(async () => {
    clearTimeout(saveTimer.current)
    saveTimer.current = 0
    if (cur.current) {
      await api.save(cur.current).catch(() => {})
      setSaved(true)
    }
  }, [])
  // save pending edits when leaving the editor
  useEffect(() => () => {
    if (saveTimer.current && cur.current) {
      clearTimeout(saveTimer.current)
      api.save(cur.current).then(onChanged).catch(() => {})
    }
  }, [onChanged])

  /** Every edit goes through here: undo bookkeeping, state update, debounced autosave. */
  const apply = useCallback(
    (kind: string, fn: (d: Proposal) => void, trackUndo = true) => {
      const before = cur.current
      if (!before) return
      const now = Date.now()
      if (trackUndo && (kind !== lastEdit.current.kind || (!kind.startsWith('stroke') && now - lastEdit.current.at > 900))) {
        undo.current.push(JSON.stringify(kitState(before)))
        if (undo.current.length > 150) undo.current.shift()
        redo.current = []
      }
      lastEdit.current = { kind, at: now }
      const d = structuredClone(before)
      fn(d)
      cur.current = d
      setP(d)
      setSaved(false)
      clearTimeout(saveTimer.current)
      saveTimer.current = window.setTimeout(flush, 600)
    },
    [flush],
  )

  const step = useCallback(
    (from: string[], to: string[]) => {
      const state = from.pop()
      if (!state || !cur.current) return
      to.push(JSON.stringify(kitState(cur.current)))
      lastEdit.current = { kind: '', at: 0 }
      apply('history', (d) => Object.assign(d, JSON.parse(state)), false)
    },
    [apply],
  )

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT') return
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        e.shiftKey ? step(redo.current, undo.current) : step(undo.current, redo.current)
        return
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const k = e.key.toLowerCase()
      if (k === 'b') setTool('paint')
      else if (k === 'e') setTool('erase')
      else if (k === 'i') setTool('pick')
      else if (k === 'm') setMirror((v) => !v)
      else if (k === 'l') setLegends((v) => !v)
      else if (k === 'arrowleft' || k === 'arrowright') {
        e.preventDefault()
        setLayoutId((id) => {
          const i = LAYOUTS.findIndex((l) => l.id === id)
          return LAYOUTS[(i + (k === 'arrowright' ? 1 : LAYOUTS.length - 1)) % LAYOUTS.length].id
        })
      } else if (/^[1-9]$/.test(k)) {
        const c = cur.current?.colors[Number(k) - 1]
        if (c) {
          setBrush(c.id)
          setTool((t) => (t === 'erase' ? 'paint' : t))
        }
      }
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [step])

  // a refine job finished: pull the server's version
  useEffect(() => {
    if (!refineJob) return
    const job = jobs.find((x) => x.id === refineJob)
    if (job && job.status !== 'running') {
      setRefineJob(null)
      if (job.status === 'done') {
        setInstruction('')
        load()
      }
    }
  }, [jobs, refineJob, load])

  const stats = useMemo(() => (p ? layoutStats(p, layoutId) : null), [p, layoutId])

  if (missing) return <main className="empty">This proposal no longer exists. <a href="#/">Back to the gallery</a></main>
  if (!p) return <main className="empty">Loading…</main>

  const layout = LAYOUT_BY_ID[layoutId] ?? LAYOUT_BY_ID.tkl
  const refining = !!refineJob
  const refineErr = jobs.find((x) => x.kind === 'refine' && x.status === 'error' && x.title.startsWith(p.name) && Date.now() - new Date(x.endedAt ?? 0).getTime() < 60_000)?.error

  const onStroke = (keyId: string, e: React.PointerEvent, first: boolean) => {
    const mode: Tool = e.altKey ? 'pick' : e.shiftKey ? 'erase' : tool
    if (mode === 'pick') return setBrush(resolveColorId(p, keyId))
    if (first) stroke.current++
    const twin = mirror ? layout.mirror[keyId] : undefined
    apply(`stroke${stroke.current}`, (d) => {
      const addon = d.addons.find((a) => a.id === target)
      const map = addon ? addon.overrides : d.assign
      for (const id of twin ? [keyId, twin] : [keyId]) {
        if (mode === 'erase') delete map[id]
        else {
          map[id] = brush
          // painting a plain key with the base colour is the same as leaving it unassigned
          if (!addon && brush === d.base && !KEYS[id].inherits) delete map[id]
        }
      }
    })
  }

  const addColor = () => {
    const cid = uid('c')
    apply('add-color', (d) => d.colors.push({ id: cid, name: `Color ${d.colors.length + 1}`, hex: '#8a8f98', legend: '#f4f2ec', showLegend: true }))
    setBrush(cid)
  }
  const removeColor = (cid: string) =>
    apply('rm-color', (d) => {
      if (d.colors.length < 2) return
      d.colors = d.colors.filter((c) => c.id !== cid)
      if (d.base === cid) d.base = d.colors[0].id
      for (const m of [d.assign, ...d.addons.map((a) => a.overrides)]) for (const k of Object.keys(m)) if (m[k] === cid) delete m[k]
      if (brush === cid) setBrush(d.colors[0].id)
    })

  const exportPng = async () => download(`${slug(p.name)}-${layoutId}.png`, await svgToPng(renderSVG(p, layoutId, { legends, unit: 72, quality: 'full' })))
  const exportSheet = async () => download(`${slug(p.name)}-all-layouts.png`, await svgToPng(renderSheet(p, LAYOUTS.map((l) => l.id), 44, legends, 'full'), 1.5))
  const exportJson = () => download(`${slug(p.name)}.json`, new Blob([JSON.stringify(p, null, 1)], { type: 'application/json' }))
  const export3d = () => (document.querySelector('.board3d canvas') as HTMLCanvasElement | null)?.toBlob((b) => b && download(`${slug(p.name)}-${layoutId}-3d.png`, b))

  const duplicate = async () => {
    await flush()
    const copy = await api.create({ duplicateOf: p.id })
    onChanged()
    location.hash = `#/p/${copy.id}`
  }
  const remove = async () => {
    if (!confirm(`Delete "${p.name}"? It moves to data/trash.`)) return
    clearTimeout(saveTimer.current)
    saveTimer.current = 0
    cur.current = null
    await api.remove(p.id)
    onChanged()
    location.hash = '#/'
  }
  const runRefine = async () => {
    if (!instruction.trim() || refining) return
    await flush()
    const job = await api.refine(p.id, instruction.trim())
    setRefineJob(job.id)
    onJob()
  }

  const hoverDef = hover ? KEYS[hover] : null
  const backdrop = posterColor(p)
  const usedInBase = new Set([p.base, ...Object.values(p.assign)])
  const layoutIndex = LAYOUTS.findIndex((l) => l.id === layout.id)
  const cycle = (by: number) => setLayoutId(LAYOUTS[(layoutIndex + by + LAYOUTS.length) % LAYOUTS.length].id)
  const canMirror = Object.keys(layout.mirror).length > 0
  const setColor = (cid: string, kind: string, fn: (c: Proposal['colors'][number]) => void, track = true) => apply(`${kind}-${cid}`, (d) => fn(d.colors.find((x) => x.id === cid)!), track)
  const pick = (cid: string) => {
    setBrush(cid)
    if (tool === 'erase') setTool('paint')
  }

  return (
    <main className="editor">
      <div className="ed-head">
        <a className="circle dashed" href="#/" title="Back to the gallery" onClick={() => flush().then(onChanged)}><Icon name="left" /></a>
        <div className="ed-title">
          <input className="name" value={p.name} placeholder="Untitled" onChange={(e) => apply('name', (d) => (d.name = e.target.value), false)} />
          <input className="concept" value={p.concept} placeholder="What it depicts, and how the keys make it read" onChange={(e) => apply('concept', (d) => (d.concept = e.target.value), false)} />
        </div>
        <span className="save-state">{saved ? 'Saved' : 'Saving…'}</span>
        <button className={`circle ${p.starred ? 'solid' : 'dashed'}`} onClick={() => apply('star', (d) => (d.starred = !d.starred), false)} title={p.starred ? 'Unstar' : 'Star'}><Icon name="star" fill={p.starred} /></button>
        <button className="circle dashed" onClick={duplicate} title="Duplicate"><Icon name="copy" /></button>
        <details className="menu">
          <summary className="circle dashed" title="Export"><Icon name="download" /></summary>
          <div>
            <button onClick={exportPng}>PNG, this layout</button>
            <button onClick={exportSheet}>PNG, all layouts</button>
            {view === '3d' && <button onClick={export3d}>PNG, 3D shot</button>}
            <button onClick={exportJson}>JSON</button>
          </div>
        </details>
        <button className="circle dashed danger" onClick={remove} title="Delete"><Icon name="trash" /></button>
      </div>

      <div className="ed-body">
        <aside className={`rail ${refining ? 'busy' : ''}`}>
          <section>
            <h3>Colors <span className="dim">{usedInBase.size} in the base kit</span></h3>
            <div className="bands">
              {p.colors.map((c, i) => {
                const on = brush === c.id
                return (
                  <div key={c.id} className={`band ${on ? 'on' : ''}`} style={{ background: c.hex, color: inkOn(c.hex) }} onClick={() => pick(c.id)}>
                    <div className="band-row">
                      <span className="num" title={`Caps of this color on ${layout.name}`}>{stats?.perColor[c.id] ?? 0}</span>
                      <input className="band-name" value={c.name} onChange={(e) => setColor(c.id, 'cname', (x) => (x.name = e.target.value), false)} />
                      {p.base === c.id && <span className="flag">Base</span>}
                      <button
                        className="legend-chip"
                        style={{ color: c.showLegend ? c.legend : undefined }}
                        title={c.showLegend ? 'Legends on. Click for blank caps' : 'Blank caps. Click to show legends'}
                        onClick={(e) => {
                          e.stopPropagation()
                          setColor(c.id, 'leg', (x) => (x.showLegend = !x.showLegend))
                        }}
                      >
                        {c.showLegend ? 'Aa' : '—'}
                      </button>
                      {i < 9 && <kbd>{i + 1}</kbd>}
                    </div>
                    {on && (
                      <div className="band-ctl" onClick={(e) => e.stopPropagation()}>
                        <label className="dab" title="Cap color">
                          <input type="color" value={c.hex} onChange={(e) => setColor(c.id, 'hex', (x) => (x.hex = e.target.value))} />
                          Cap
                        </label>
                        <label className={`dab ${c.showLegend ? '' : 'off'}`} title="Legend color">
                          <input type="color" value={c.legend} disabled={!c.showLegend} onChange={(e) => setColor(c.id, 'legc', (x) => (x.legend = e.target.value))} />
                          Legend
                        </label>
                        <div className="spacer" />
                        {p.base !== c.id && <button className="pillbtn" title="Every unassigned key takes the base color" onClick={() => apply('base', (d) => (d.base = c.id))}>Make base</button>}
                        <button className="pillbtn icon-only" title="Remove this color" disabled={p.colors.length < 2} onClick={() => removeColor(c.id)}><Icon name="trash" size={14} /></button>
                      </div>
                    )}
                  </div>
                )
              })}
              <button className="band add" onClick={addColor}><Icon name="plus" size={16} /> Add a color</button>
            </div>
          </section>

          <section>
            <h3>Kits <span className="dim">painting goes into the selected one</span></h3>
            <div className="kits">
              <div className={`kit ${target === 'base' ? 'on' : ''}`} onClick={() => setTarget('base')}>
                <span className="radio" />
                <b>Base kit</b>
                <div className="spacer" />
                <span className="count">{Object.keys(p.assign).length}</span>
              </div>
              {p.addons.map((a) => (
                <div
                  key={a.id}
                  className={`kit ${target === a.id ? 'on' : ''}`}
                  onClick={() => {
                    setTarget(a.id)
                    if (!a.enabled) apply('addon-on', (d) => (d.addons.find((x) => x.id === a.id)!.enabled = true))
                  }}
                >
                  <span className="radio" title="Paint into this add-on" />
                  <input className="kit-name" value={a.name} onChange={(e) => apply(`aname-${a.id}`, (d) => (d.addons.find((x) => x.id === a.id)!.name = e.target.value), false)} />
                  <span className="count">{Object.keys(a.overrides).length}</span>
                  <label className="switch" title="Show this add-on on the board" onClick={(e) => e.stopPropagation()}>
                    <input type="checkbox" checked={a.enabled} onChange={(e) => apply(`aen-${a.id}`, (d) => (d.addons.find((x) => x.id === a.id)!.enabled = e.target.checked))} />
                    <i />
                  </label>
                  <button
                    className="x"
                    title="Delete add-on"
                    onClick={(e) => {
                      e.stopPropagation()
                      if (target === a.id) setTarget('base')
                      apply('rm-addon', (d) => (d.addons = d.addons.filter((x) => x.id !== a.id)))
                    }}
                  >
                    <Icon name="x" size={14} />
                  </button>
                  {a.note && <p className="note">{a.note}</p>}
                </div>
              ))}
              <button
                className="textbtn"
                onClick={() => {
                  const aid = uid('a_')
                  apply('add-addon', (d) => d.addons.push({ id: aid, name: `Add-on ${d.addons.length + 1}`, enabled: true, overrides: {} }))
                  setTarget(aid)
                }}
              >
                <Icon name="plus" size={15} /> Add-on kit
              </button>
            </div>
          </section>

          <section>
            <h3>Stage</h3>
            <div className="dabs">
              <label className="dab" title="Keyboard case color">
                <input type="color" value={p.caseColor} onChange={(e) => apply('case', (d) => (d.caseColor = e.target.value))} />
                Case
              </label>
              <label className="dab" title="Backdrop behind the board, also used for its gallery card">
                <input type="color" value={backdrop} onChange={(e) => apply('backdrop', (d) => (d.backdrop = e.target.value), false)} />
                Backdrop
              </label>
              <div className="spacer" />
              {p.backdrop && <button className="pillbtn" onClick={() => apply('backdrop-auto', (d) => delete d.backdrop, false)}>Auto</button>}
              <button className="pillbtn" onClick={() => apply('backdrop-n', (d) => (d.backdrop = '#e2e2e2'), false)}>Neutral</button>
            </div>
          </section>
        </aside>

        <div className="stage-col">
          <div className={`stage view-${view} tool-${tool} ${refining ? 'busy' : ''}`} style={{ '--bg': backdrop, '--on': inkOn(backdrop) } as React.CSSProperties}>
            <div className="stage-top">
              <div className="seg">
                {(['flat', '3d', 'all'] as View[]).map((v) => (
                  <button key={v} className={view === v ? 'on' : ''} onClick={() => setView(v)}>{v === 'flat' ? 'Flat' : v === '3d' ? '3D' : 'All layouts'}</button>
                ))}
              </div>
              <div className="spacer" />
              {view === '3d' ? (
                <label className="light" title="Scene brightness">
                  Light
                  <input type="range" min={0.5} max={1.6} step={0.05} value={exposure} onChange={(e) => setExposure(Number(e.target.value))} />
                </label>
              ) : (
                <span className="stage-note">{layout.keys.length} keys · {stats?.colorsUsed} colors</span>
              )}
              <button className={`toggle ${legends ? 'on' : ''}`} onClick={() => setLegends(!legends)} title="Show legends (L)"><Icon name="type" size={15} /> Legends</button>
            </div>

            <div className="stage-mid">
              {view === 'flat' && (
                <div className="board-wrap" style={{ maxWidth: `${layout.width * 66}px` }}>
                  <Board kit={p} layoutId={layout.id} legends={legends} onStroke={refining ? undefined : onStroke} onHover={setHover} />
                </div>
              )}
              {view === '3d' && <Board3D kit={p} layoutId={layout.id} legends={legends} backdrop={backdrop} exposure={exposure} />}
              {view === 'all' && (
                <div className="all">
                  {LAYOUTS.map((l, i) => (
                    <button key={l.id} className="all-cell" style={{ flexBasis: `${l.width * 24}px` }} onClick={() => { setLayoutId(l.id); setView('flat') }}>
                      <Thumb kit={p} layoutId={l.id} legends={legends} />
                      <span><b>{pad2(i + 1)}</b> {l.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {view === 'flat' && (
              <div className="stage-bottom">
                <div className="dock">
                  {(['paint', 'erase', 'pick'] as Tool[]).map((t) => (
                    <button key={t} className={tool === t ? 'on' : ''} onClick={() => setTool(t)} title={t === 'paint' ? 'Paint (B)' : t === 'erase' ? 'Erase back to the inherited color (E, or Shift-click)' : 'Pick a color from a key (I, or Alt-click)'}>
                      <Icon name={t} />
                    </button>
                  ))}
                  <i className="sep" />
                  <button className={mirror && canMirror ? 'on' : ''} disabled={!canMirror} onClick={() => setMirror(!mirror)} title={canMirror ? 'Mirror: paint both halves at once (M)' : 'Mirroring is not available on this layout'}><Icon name="mirror" /></button>
                  <i className="sep" />
                  <button onClick={() => step(undo.current, redo.current)} title="Undo (⌘Z)"><Icon name="undo" /></button>
                  <button onClick={() => step(redo.current, undo.current)} title="Redo (⇧⌘Z)"><Icon name="redo" /></button>
                </div>
                <p className="hint">
                  {hoverDef && hover ? (
                    <>
                      <b>{hoverDef.label.replace('\n', ' ') || 'Space'}</b> {hoverDef.w}u{hoverDef.h > 1 ? ` × ${hoverDef.h}u` : ''}
                      {hoverDef.inherits && <> · follows {KEYS[hoverDef.inherits].label.replace('\n', ' ') || 'Space'} {KEYS[hoverDef.inherits].w}u{p.assign[hover] ? ', overridden' : ''}</>}
                      {' · '}on {KEY_LAYOUTS[hover]?.length ?? 0} of {LAYOUTS.length} layouts
                    </>
                  ) : (
                    <>Drag to {tool}{mirror && canMirror ? ', mirrored' : ''} into {target === 'base' ? 'the base kit' : `“${p.addons.find((a) => a.id === target)?.name ?? ''}”`}. The same keycap changes on every layout.</>
                  )}
                </p>
              </div>
            )}
            {view === '3d' && <p className="hint">Drag to orbit · scroll to zoom · right-drag to pan</p>}
          </div>

          {view !== 'all' && (
            <div className="scrub">
              <div className="scrub-now">
                <b>{pad2(layoutIndex + 1)}</b>
                <sup>/{LAYOUTS.length}</sup>
                <span>{layout.name}</span>
              </div>
              <div className="scrub-strip">
                <div className="ruler" />
                <div className="scrub-names">
                  {LAYOUT_GROUPS.map((g) => (
                    <span key={g} className="lgroup">
                      {LAYOUTS.filter((l) => l.group === g).map((l) => (
                        <button key={l.id} className={layout.id === l.id ? 'on' : ''} onClick={() => setLayoutId(l.id)}>{l.name}</button>
                      ))}
                    </span>
                  ))}
                </div>
              </div>
              <div className="scrub-nav">
                <button className="circle dashed" onClick={() => cycle(-1)} title="Previous layout (←)"><Icon name="left" /></button>
                <button className="circle solid" onClick={() => cycle(1)} title="Next layout (→)"><Icon name="right" /></button>
              </div>
            </div>
          )}
        </div>

        <aside className="rail right">
          <section>
            <h3>Refine <span className="dim">with Claude</span></h3>
            <div className="refine">
              <textarea rows={3} value={instruction} disabled={refining} placeholder="Make the eyes bigger and move the nose one key down" onChange={(e) => setInstruction(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); runRefine() } }} />
              <button className="circle solid" disabled={refining || !instruction.trim()} onClick={runRefine} title="Refine (Enter)"><Icon name="up" /></button>
            </div>
            {refining && (
              <>
                <div className="ruler moving" />
                <p className="small dim">{jobs.find((x) => x.id === refineJob)?.log.slice(-1)[0] ?? 'starting…'}</p>
              </>
            )}
            {refineErr && !refining && <p className="err small">{refineErr}</p>}
          </section>

          <section>
            <h3>Kit <span className="dim">on {layout.name}</span></h3>
            <div className="figures">
              <div><b>{pad2(stats?.colorsUsed ?? 0)}</b><span>colors</span></div>
              <div><b>{layout.keys.length}</b><span>keys</span></div>
              <div><b>{pad2(p.addons.length)}</b><span>add-ons</span></div>
            </div>
          </section>

          <section>
            <h3>
              Versions <span className="dim">{p.snapshots.length || ''}</span>
              <button
                className="textbtn"
                onClick={() => {
                  const name = prompt('Name this version', `Version ${p.snapshots.length + 1}`)
                  if (name) apply('snap', (d) => d.snapshots.unshift({ id: uid('s_'), name, at: new Date().toISOString(), state: kitState(d) }), false)
                }}
              >
                <Icon name="plus" size={15} /> Save
              </button>
            </h3>
            {!p.snapshots.length && <p className="small dim">Save a named version before a big change and restore it any time.</p>}
            {p.snapshots.map((s) => (
              <div key={s.id} className="snap">
                <button className="snap-thumb" title="Restore this version" onClick={() => apply(`restore-${s.id}-${Date.now()}`, (d) => Object.assign(d, structuredClone(s.state) as KitState))}>
                  <Thumb kit={s.state} layoutId={layout.id} />
                </button>
                <div>
                  <b>{s.name}</b>
                  <span>{new Date(s.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</span>
                </div>
                <button className="x" title="Delete version" onClick={() => apply('rm-snap', (d) => (d.snapshots = d.snapshots.filter((x) => x.id !== s.id)), false)}><Icon name="x" size={14} /></button>
              </div>
            ))}
          </section>

          {(p.source.prompt || p.source.image) && (
            <section>
              <h3>Source</h3>
              {p.source.image && <img className="src-img" src={p.source.image} alt="" />}
              {p.source.prompt && <p className="small dim">{p.source.prompt}</p>}
              {p.source.credit && (
                <p className="small dim">
                  Picture: {p.source.creditUrl ? <a href={p.source.creditUrl} target="_blank" rel="noreferrer">{p.source.credit}</a> : p.source.credit}
                </p>
              )}
            </section>
          )}

          <section className="keys">
            <h3>Shortcuts</h3>
            <p><kbd>1</kbd>–<kbd>9</kbd> color · <kbd>B</kbd> paint · <kbd>E</kbd> erase · <kbd>I</kbd> pick · <kbd>M</kbd> mirror · <kbd>L</kbd> legends · <kbd>←</kbd><kbd>→</kbd> layout · <kbd>⌘Z</kbd> undo</p>
          </section>
        </aside>
      </div>
    </main>
  )
}
