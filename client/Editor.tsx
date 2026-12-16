import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { KEYS } from '../shared/keys.ts'
import { KEY_LAYOUTS, LAYOUTS, LAYOUT_BY_ID } from '../shared/layouts.ts'
import { kitState, layoutStats, moveKeys, paintKeys, resolveColorId, slide, uid, type KitState, type Proposal } from '../shared/model.ts'
import { capForCode, paintableCode } from '../shared/physical.ts'
import { encodeKit } from '../shared/share.ts'
import { LEGEND_STYLES } from '../shared/legends.ts'
import { legendFontFaces } from './fonts.ts'
import { MAKERS, MAKER_BY_ID, nearestStock, stockAround, type MakerId } from '../shared/stock.ts'
import { renderSVG, renderSheet, svgSize } from '../shared/svg.ts'
import { api, type Job } from './api.ts'
import { Board, Thumb } from './Board.tsx'
import { Board3D, LIGHTINGS, type Shoot } from './Board3D.tsx'
import { SURFACES } from './surfaces.ts'
import { BarSlider, Confirm, Field, LayoutDial, Pick, Roll, useLayoutId, useProximity } from './kit.tsx'
import { Icon, inkOn, pad2, posterColor } from './ui.tsx'

type Tool = 'paint' | 'erase' | 'pick' | 'move' | 'type'
type View = 'flat' | '3d' | 'all'

function download(name: string, blob: Blob) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}

async function svgToPng(svg: string, scale = 2): Promise<Blob> {
  // an SVG drawn as an image sees none of the page's fonts: the legend fonts it uses go inside it
  const faces = await legendFontFaces(svg)
  if (faces) svg = svg.replace(/^(<svg[^>]*>)/, `$1<style>${faces}</style>`)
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

const VIEWS: View[] = ['flat', '3d', 'all']
const TOOLS: [Tool, string][] = [
  ['paint', 'Paint · B'],
  ['erase', 'Erase · E or Shift-click'],
  ['pick', 'Pick a color · I or Alt-click'],
  ['move', 'Select keys and move them · V'],
  ['type', 'Paint by typing on your keyboard · T'],
]
/**
 * A selection that has been moved. It remembers the kit and the keys as they were when it was picked up, and every
 * later step is taken from there: rows differ in how many keys they hold, so a move loses colours at the edges, and
 * stepping back has to bring them home.
 */
type Lift = { base: string; keys: string[]; layoutId: string; target: string; n: number; dx: number; dy: number; out: Proposal | null }
/** The contact sheet draws every layout at one scale: a TKL fills its cell. The drawn case is 0.84u wider than the keys. */
const SHEET_REF = 18.25 + 0.84

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'keytastic'
/** A value as text with its object keys sorted, so two kits painted in a different order compare equal. */
const canon = (v: unknown): string =>
  JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x))
// A version keeps what the kits are, not which add-ons are applied: switching one on or off is a way of looking at
// the board, so it neither counts as a change nor comes back with a version.
/** A kit as text for comparing, without its add-ons' switches. */
const plain = (k: KitState) => canon({ ...kitState(k), addons: k.addons.map(({ enabled: _on, ...a }) => a) })
/** A saved kit with each add-on switched the way it is on the board now. */
const applied = (saved: KitState, now: Pick<KitState, 'addons'>): KitState => ({ ...saved, addons: saved.addons.map((a) => ({ ...a, enabled: now.addons.find((x) => x.id === a.id)?.enabled ?? a.enabled })) })
/** A version's thumbnail, drawn with the add-ons that are applied now. */
function VersionThumb({ state, now, layoutId }: { state: KitState; now: KitState; layoutId: string }) {
  const switches = now.addons.map((a) => `${a.id}${a.enabled ? '+' : '-'}`).join()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const kit = useMemo(() => applied(state, now), [state, switches])
  return <Thumb kit={kit} layoutId={layoutId} />
}

export function Editor({ id, number, jobs, onJob, onChanged }: { id: string; number?: number; jobs: Job[]; onJob: () => void; onChanged: () => void }) {
  const [p, setP] = useState<Proposal | null>(null)
  const [missing, setMissing] = useState(false)
  const [layoutId, setLayoutId] = useLayoutId()
  const [view, setView] = useState<View>('flat')
  const [under, setUnder] = useState<View | null>(null) // the view just left, still drawn while the new one comes in over it
  const [ready3d, setReady3d] = useState(false) // the 3D scene has drawn its first frame
  const swap = useRef(0)
  const [legends, setLegends] = useState(true)
  const [focus, setFocus] = useState(false) // the 3D view's shallow focus: off unless asked for
  const [blur, setBlur] = useState(50) // how soft it gets away from the focus point, 5 to 100
  const [mirror, setMirror] = useState(false)
  // 0 to 100: exposure up to the middle, then a fill that lifts the darks and leaves the whites alone (see Board3D)
  const [light, setLight] = useState(() => {
    const saved = localStorage.getItem('kp.light')
    return saved === null || isNaN(Number(saved)) ? 50 : Math.min(100, Math.max(0, Number(saved)))
  })
  useEffect(() => localStorage.setItem('kp.light', String(light)), [light])
  const [brush, setBrush] = useState('')
  const [tool, setTool] = useState<Tool>('paint')
  const [target, setTarget] = useState('base') // where paint goes: 'base', or the id of the add-on that is open
  const [litKit, setLitKit] = useState<string | null>(null) // the add-on under the pointer in the rail: the board shows only its caps
  const [hover, setHover] = useState<string | null>(null)
  const [instruction, setInstruction] = useState('')
  const [refineJob, setRefineJob] = useState<string | null>(null)
  const [saved, setSaved] = useState(true)
  const [lit, setLit] = useState<string | null>(null) // the colour band under the pointer: the board shows only its caps
  const [naming, setNaming] = useState<string | null>(null) // the name being typed for a new version
  const [asking, setAsking] = useState<string | null>(null) // the version whose restore is waiting for an answer
  const [fresh, setFresh] = useState(false) // a refined design has just arrived: its caps fill in
  const dock = useProximity<HTMLDivElement>('button', 76)
  const [editingConcept, setEditingConcept] = useState(false)
  const conceptRef = useRef<HTMLTextAreaElement>(null)
  const menuRef = useRef<HTMLDetailsElement>(null)
  const shoot = useRef<Shoot | null>(null) // takes the 3D shot, while the 3D view is up
  const cur = useRef<Proposal | null>(null)
  const undo = useRef<string[]>([])
  const redo = useRef<string[]>([])
  const lastEdit = useRef({ kind: '', at: 0 })
  const stroke = useRef(0)
  const [sel, setSel] = useState<string[]>([]) // the keys selected with the Move tool
  const lift = useRef<Lift | null>(null)
  const grab = useRef({ dx: 0, dy: 0 }) // how far the selection had already moved when a drag took hold of it
  const hot = useRef<((e: KeyboardEvent) => boolean) | null>(null) // the Move tool's keys, while it has a selection
  const typer = useRef<((e: KeyboardEvent) => boolean) | null>(null) // the Type tool: the keyboard is the brush
  const [press, setPress] = useState<{ id: string; n: number } | null>(null) // the cap just typed, which dips
  const [miss, setMiss] = useState<string | null>(null) // a typed key the layout has no cap for
  const missTimer = useRef(0)
  const saveTimer = useRef(0)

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

  // An open add-on is always one that is on the board. If it is switched off, deleted, or gone after an undo or a
  // restored version, paint goes back to the base kit instead of into something that cannot be seen.
  useEffect(() => {
    if (target !== 'base' && p && !p.addons.some((a) => a.id === target && a.enabled)) setTarget('base')
  }, [p, target])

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
      // undoing a move puts the selection back on the keys it was picked up from
      if (from === undo.current && lift.current?.out === cur.current) setSel(lift.current.keys)
      lift.current = null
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
      if (hot.current?.(e)) return e.preventDefault()
      if (typer.current?.(e)) return e.preventDefault()
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const k = e.key.toLowerCase()
      if (k === 'b') setTool('paint')
      else if (k === 'v') setTool('move')
      else if (k === 'e') setTool('erase')
      else if (k === 'i') setTool('pick')
      else if (k === 't') setTool('type')
      else if (k === 'm') setMirror((v) => !v)
      else if (k === 'l') setLegends((v) => !v)
      else if (k === 'escape') setTarget('base')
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
        // the class is on before the new drawing lands, so its caps start empty and fill in
        setFresh(true)
        load().finally(() => setTimeout(() => setFresh(false), 1800))
      }
    }
  }, [jobs, refineJob, load])

  // a selection belongs to the Move tool on one layout: it is let go when either changes
  useEffect(() => {
    lift.current = null
    setSel((s) => (s.length ? [] : s))
  }, [tool, layoutId, view])

  const stats = useMemo(() => (p ? layoutStats(p, layoutId) : null), [p, layoutId])

  // the concept opens to its full length while it is being edited
  const conceptText = p?.concept ?? ''
  useLayoutEffect(() => {
    const el = conceptRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [editingConcept, conceptText])

  // the export menu closes on a click anywhere else
  useEffect(() => {
    const close = (e: PointerEvent) => {
      const m = menuRef.current
      if (m?.open && !m.contains(e.target as Node)) m.open = false
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [])

  const [linked, setLinked] = useState(false) // the share link has just been copied

  if (missing) return <main className="empty">This proposal no longer exists. <a href="#/">Back to the gallery</a></main>
  if (!p) return <main className="empty">Loading…</main>

  const layout = LAYOUT_BY_ID[layoutId] ?? LAYOUT_BY_ID.tkl
  const refining = !!refineJob
  const refineErr = jobs.find((x) => x.kind === 'refine' && x.status === 'error' && x.title.startsWith(p.name) && Date.now() - new Date(x.endedAt ?? 0).getTime() < 60_000)?.error

  const onStroke = (keyId: string, e: React.PointerEvent, first: boolean) => {
    const mode: Tool = e.altKey ? 'pick' : e.shiftKey ? 'erase' : tool
    if (mode === 'pick') {
      setBrush(resolveColorId(p, keyId))
      if (tool === 'pick') setTool('paint') // the eyedropper is one shot: pick a color, then paint with it
      return
    }
    if (first) stroke.current++
    const twin = mirror ? layout.mirror[keyId] : undefined
    const touched = twin ? [keyId, twin] : [keyId]
    apply(`stroke${stroke.current}`, (d) => paintKeys(d, layout, target, new Map(touched.map((id) => [id, mode === 'erase' ? null : brush]))))
  }

  const pickKeys = (keys: string[]) => {
    lift.current = null
    setSel(keys)
  }
  /** The move in progress, if the board is still as that move left it. */
  const lifted = () => {
    const l = lift.current
    return l && l.out === cur.current && l.layoutId === layout.id && l.target === target ? l : null
  }
  /** Puts the selection `dx` keys across and `dy` rows down from where it was picked up. One move, however many steps, is one undo. */
  const slideTo = (dx: number, dy: number, copy: boolean) => {
    let l = lifted()
    if (!l) {
      if (!sel.length || !cur.current) return
      l = lift.current = { base: JSON.stringify(kitState(cur.current)), keys: sel, layoutId: layout.id, target, n: ++stroke.current, dx: 0, dy: 0, out: cur.current }
    }
    const { base, keys } = l
    const lands = dx || dy ? Object.keys(slide(layout, keys, dx, dy)) : keys
    if (!lands.length) return // off the board altogether: it stays on the last keys it reached
    apply(`stroke-move${l.n}`, (d) => {
      Object.assign(d, JSON.parse(base))
      if (dx || dy) moveKeys(d, layout, target, keys, dx, dy, copy)
    })
    Object.assign(l, { dx, dy, out: cur.current })
    setSel(lands)
  }
  const onSlide = (dx: number, dy: number, copy: boolean, first: boolean) => {
    if (first) grab.current = { dx: lifted()?.dx ?? 0, dy: lifted()?.dy ?? 0 }
    slideTo(grab.current.dx + dx, grab.current.dy + dy, copy)
  }
  const moving = view === 'flat' && tool === 'move' && !refineJob
  hot.current = !moving || !sel.length ? null : (e) => {
    if (e.metaKey || e.ctrlKey) return false
    const by = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[e.key]
    if (by) slideTo((lifted()?.dx ?? 0) + by[0], (lifted()?.dy ?? 0) + by[1], e.altKey)
    else if (e.key === 'Escape') pickKeys([])
    else if (e.key === 'Backspace' || e.key === 'Delete') apply('erase-keys', (d) => paintKeys(d, layout, target, new Map(sel.map((k) => [k, null]))))
    else return false
    return true
  }
  // Typing paints: each key pressed gives its own cap the brush colour, mirrored when mirroring is on. Every key is a
  // cap here, so the tool shortcuts and the number keys paint too; Esc hands back to the Paint tool.
  typer.current = tool !== 'type' || view === 'all' || refineJob ? null : (e) => {
    if (e.metaKey || e.ctrlKey) return false
    if (e.key === 'Escape') {
      setTool('paint')
      return true
    }
    if (!paintableCode(e.code)) return false
    if (e.repeat) return true
    const id = capForCode(e.code, layout)
    if (!id) {
      setMiss(e.code.replace(/^(Key|Digit)/, ''))
      clearTimeout(missTimer.current)
      missTimer.current = window.setTimeout(() => setMiss(null), 1600)
      return true
    }
    setMiss(null)
    const twin = mirror ? layout.mirror[id] : undefined
    apply('type', (d) => paintKeys(d, layout, target, new Map((twin ? [id, twin] : [id]).map((k) => [k, brush]))))
    setPress((x) => ({ id, n: (x?.n ?? 0) + 1 }))
    return true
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
  const export3d = async () => {
    const shot = await shoot.current?.()
    if (shot) download(`${slug(p.name)}-${layoutId}-3d.png`, shot)
  }

  const copyLink = async () => {
    await navigator.clipboard.writeText(`${location.origin}/#/s/${await encodeKit({ ...p, focus: layoutId })}`)
    setLinked(true)
    setTimeout(() => setLinked(false), 1600)
  }

  const duplicate = async () => {
    await flush()
    const copy = await api.create({ duplicateOf: p.id })
    onChanged()
    location.hash = `#/p/${copy.id}`
  }
  const remove = async () => {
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
    // the layout on screen joins the render Claude reviews, so "move the nose" is judged where you are looking
    const job = await api.refine(p.id, instruction.trim(), layout.id)
    setRefineJob(job.id)
    onJob()
  }


  const hoverDef = hover ? KEYS[hover] : null
  const hoverKit = hover ? [...p.addons].reverse().find((a) => a.enabled && a.overrides[hover]) : undefined // the add-on whose cap is showing on that key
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
  const litHex = lit ? p.colors.find((c) => c.id === lit)?.hex : undefined
  const litKeys = Object.keys(p.addons.find((a) => a.id === litKit)?.overrides ?? {}) // pointing at an add-on shows which caps are in it
  const saveVersion = () => {
    const name = naming?.trim()
    if (name) apply('snap', (d) => d.snapshots.unshift({ id: uid('s_'), name, at: new Date().toISOString(), state: kitState(d) }), false)
    setNaming(null)
  }
  /** Puts a saved version back on the board. `keep` saves what is on the board as a version of its own first. */
  const restore = (s: Proposal['snapshots'][number], keep = false) => {
    apply(`restore-${s.id}-${Date.now()}`, (d) => {
      if (keep) d.snapshots.unshift({ id: uid('s_'), name: `Version ${d.snapshots.length + 1}`, at: new Date().toISOString(), state: kitState(d) })
      Object.assign(d, structuredClone(applied(s.state, d)))
    })
    setAsking(null)
  }
  // work that is in no saved version would only survive a restore in the undo stack, so that restore asks first
  const pickVersion = (s: Proposal['snapshots'][number]) => {
    if (asking === s.id) return setAsking(null)
    const now = plain(p)
    if (p.snapshots.some((x) => plain(x.state) === now)) restore(s)
    else setAsking(s.id)
  }
  // the drawing carries a margin for the case's shadow; the board is sized by the case itself, so its edges meet the poster's margins
  const boardSize = svgSize(layout.id, { unit: 60, quality: 'full' })
  const caseSize = svgSize(layout.id, { unit: 60 })
  /**
   * Changes the view with nothing blank in between. The 3D scene is a layer over the stage: going in, the flat view
   * stays drawn until the scene has its first frame and has faded in over it; going out, the scene fades away over
   * the view that is already there. Flat and All swap in place.
   */
  const settle = (to: View) => {
    clearTimeout(swap.current)
    swap.current = window.setTimeout(() => {
      setUnder(null)
      if (to !== '3d') setReady3d(false) // the scene is gone; the next one has to draw again
    }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 380) // just past the layer's fade in styles.css
  }
  const go = (v: View) => {
    if (v === view) return
    clearTimeout(swap.current)
    setView(v)
    if (v === '3d') {
      setUnder(view)
      if (ready3d) settle(v) // a scene that was on its way out is still there: it only has to fade back in
    } else if (view === '3d') {
      setUnder('3d')
      settle(v)
    } else setUnder(null)
  }
  /** A change to how the 3D scene is dressed. It shows nowhere else, so it also brings the 3D view up. */
  const scene = (fn: (d: Proposal) => void) => {
    apply('scene', fn, false)
    if (view !== '3d') go('3d')
  }
  const mid = view !== '3d' ? view : under !== '3d' ? under : null // what the stage draws in the flow, under the 3D layer
  const brushName = p.colors.find((c) => c.id === brush)?.name ?? 'a color'
  const targetName = target === 'base' ? 'the base kit' : `“${p.addons.find((a) => a.id === target)?.name ?? ''}”`
  const origin = p.source.kind === 'daily' ? 'from the daily scout' : p.source.kind === 'link' ? 'from a link' : p.source.image ? 'from a picture' : p.source.kind === 'prompt' ? 'from a prompt' : ''
  // long names step down in size instead of running into the actions
  const fit = Math.min(1, 13 / Math.max(1, p.name.length))
  // the export menu, in two parts: the picture of the view on screen, then the rest
  const flatOne = { label: `Flat, ${layout.name}`, kind: 'PNG', run: exportPng }
  const flatAll = { label: `Flat, all ${LAYOUTS.length} layouts`, kind: 'PNG', run: exportSheet }
  const exportsHere = view === '3d' ? [{ label: '3D shot, as framed', kind: 'PNG', run: export3d }] : view === 'all' ? [flatAll] : [flatOne]
  // how the palette stands against a maker's stock colours: what is stock, and what would be a custom mix
  const maker = p.maker === 'none' ? null : MAKER_BY_ID[p.maker ?? 'gmk'] ? (p.maker ?? 'gmk') as MakerId : 'gmk'
  const usedIds = new Set([p.base, ...Object.values(p.assign), ...p.addons.flatMap((a) => Object.values(a.overrides))])
  const plastics = maker ? [...new Set(p.colors.filter((c) => usedIds.has(c.id)).flatMap((c) => (c.showLegend ? [c.hex, c.legend] : [c.hex])).map((h) => h.toLowerCase()))] : []
  const customs = maker ? plastics.filter((h) => nearestStock(h, maker).kind !== 'stock').length : 0
  const snapAll = () =>
    maker &&
    apply('snap-stock', (d) => {
      for (const c of d.colors) {
        c.hex = nearestStock(c.hex, maker).hex
        c.legend = nearestStock(c.legend, maker).hex
      }
    })
  const exportsElse = [...[flatOne, flatAll].filter((x) => !exportsHere.includes(x)), { label: 'Kit data', kind: 'JSON', run: exportJson }]
  const exportAs = (fn: () => void) => () => {
    if (menuRef.current) menuRef.current.open = false
    fn()
  }

  return (
    <main className="editor">
      <div className="ed-body">
        <aside className={`rail left ${refining ? 'busy' : ''}`}>
          <div className="rail-scroll">
            <section>
              <h3>Colors <span className="dim"><Roll value={usedInBase.size} /> in the base kit</span></h3>
              {maker && (
                <p className="stock-sum" title={`Cap colours, and legend colours where legends are on, against ${MAKER_BY_ID[maker].name} stock. ${MAKER_BY_ID[maker].custom}`}>
                  <span>
                    {plastics.length} plastics: {customs ? <>{plastics.length - customs} {MAKER_BY_ID[maker].short} stock, <b>{customs} custom</b></> : <>all {MAKER_BY_ID[maker].short} stock</>}
                  </span>
                  {customs > 0 && <button className="pillbtn" title={`Move every cap and legend colour to its nearest ${MAKER_BY_ID[maker].name} stock colour (one undo)`} onClick={snapAll}>Stock version</button>}
                </p>
              )}
              <div className="bands" onPointerLeave={() => setLit(null)}>
                {p.colors.map((c, i) => {
                  const on = brush === c.id
                  return (
                    <div key={c.id} className={`band ${on ? 'on' : ''}`} style={{ '--c': c.hex, '--i': inkOn(c.hex) } as React.CSSProperties} onClick={() => pick(c.id)} onPointerEnter={() => setLit(c.id)}>
                      <div className="band-row">
                        {i < 9 ? <kbd title={`Press ${i + 1} to paint with this color`}>{i + 1}</kbd> : <span className="kbd-gap" />}
                        <input className="band-name" value={c.name} spellCheck={false} onChange={(e) => setColor(c.id, 'cname', (x) => (x.name = e.target.value), false)} />
                        {p.base === c.id && <span className="flag">Base</span>}
                        {maker && <StockTag hex={c.hex} maker={maker} />}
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
                        <span className="count" title={`Caps of this color on ${layout.name}`}><Roll value={stats?.perColor[c.id] ?? 0} /></span>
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
                          <div className="band-acts">
                            {p.base !== c.id && <button className="pillbtn" title="Every unassigned key takes the base color" onClick={() => apply('base', (d) => (d.base = c.id))}>Make base</button>}
                            <button className="pillbtn icon-only" title="Remove this color" aria-label="Remove this color" disabled={p.colors.length < 2} onClick={() => removeColor(c.id)}><Icon name="trash" size={14} /></button>
                          </div>
                          {maker && <StockRow label="Cap" hex={c.hex} maker={maker} onPick={(h) => setColor(c.id, 'hex', (x) => (x.hex = h))} />}
                          {maker && c.showLegend && <StockRow label="Legend" hex={c.legend} maker={maker} onPick={(h) => setColor(c.id, 'legc', (x) => (x.legend = h))} />}
                        </div>
                      )}
                    </div>
                  )
                })}
                <button className="band add" onClick={addColor}><Icon name="plus" size={16} /> Add a color</button>
              </div>
            </section>

            <section>
              <h3>Kits <span className="dim">open one to paint into it</span></h3>
              <div className="kits">
                {/* the base kit is what paint goes into whenever no add-on is open */}
                <div className="kit base" onClick={() => setTarget('base')}>
                  <b className="kit-name">Base kit</b>
                  <span className="kit-end"><span className="count" title="Keys painted in the base kit"><Roll value={Object.keys(p.assign).length} /></span></span>
                </div>
                {p.addons.map((a) => {
                  const open = target === a.id
                  const edit = (fn: (x: Proposal['addons'][number]) => void, kind: string, track = true) => apply(`${kind}-${a.id}`, (d) => fn(d.addons.find((x) => x.id === a.id)!), track)
                  return (
                    <div
                      key={a.id}
                      className={`kit ${open ? 'on' : ''}`}
                      title={open ? undefined : 'Open to paint into this add-on'}
                      onPointerEnter={() => setLitKit(a.id)}
                      onPointerLeave={() => setLitKit(null)}
                      onClick={() => {
                        // one click opens it (and puts it on the board, since an open kit is always shown); another closes it
                        setTarget(open ? 'base' : a.id)
                        if (!open && !a.enabled) edit((x) => (x.enabled = true), 'aon')
                      }}
                    >
                      <input
                        className="kit-name"
                        value={a.name}
                        spellCheck={false}
                        onClick={(e) => open && e.stopPropagation()}
                        onKeyDown={(e) => (e.key === 'Enter' || e.key === 'Escape') && e.currentTarget.blur()}
                        onChange={(e) => edit((x) => (x.name = e.target.value), 'aname', false)}
                      />
                      <label className="switch" title={a.enabled ? 'On the board. Switch off to hide it' : 'Switch on to see it on the board'} onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={a.enabled}
                          onChange={(e) => {
                            const on = e.target.checked
                            if (!on && open) setTarget('base')
                            edit((x) => (x.enabled = on), 'aen')
                          }}
                        />
                        <i />
                      </label>
                      <span className="kit-end">
                        <span className="count" title="Keys this add-on replaces"><Roll value={Object.keys(a.overrides).length} /></span>
                        <Confirm
                          className="kit-x"
                          icon="x"
                          size={14}
                          tip={false}
                          label="Delete add-on"
                          question="Delete?"
                          onConfirm={() => {
                            if (open) setTarget('base')
                            apply('rm-addon', (d) => (d.addons = d.addons.filter((x) => x.id !== a.id)))
                          }}
                        />
                      </span>
                      {a.note && <p className="note" title={a.note}>{a.note}</p>}
                      {open && (
                        <p className="kit-open">
                          Painting into this kit
                          <button className="pillbtn" title="Back to painting the base kit (Esc)" onClick={(e) => { e.stopPropagation(); setTarget('base') }}>Done</button>
                        </p>
                      )}
                    </div>
                  )
                })}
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
          </div>

          <section className="rail-foot">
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
              {p.backdrop && <button className="pillbtn" title="Take the backdrop from the palette" onClick={() => apply('backdrop-auto', (d) => delete d.backdrop, false)}>Auto</button>}
              <button className="pillbtn" title="A plain grey backdrop" onClick={() => apply('backdrop-n', (d) => (d.backdrop = '#dae0e7'), false)}>Neutral</button>
            </div>
            <div className="dabs">
              <Pick
                label="Legends"
                title="How the legends are printed: GMK's Cherry style or SA's Gorton (open-source stand-ins for both fonts)"
                value={p.legendStyle ?? 'plain'}
                options={LEGEND_STYLES}
                onPick={(id) => {
                  apply('legend-style', (d) => (d.legendStyle = id))
                  setLegends(true)
                }}
              />
              <Pick
                label="Plastic"
                title="Whose stock colours the palette is measured against. Colours stay free: off-stock ones are marked custom"
                value={p.maker ?? 'gmk'}
                options={[...MAKERS.map((m) => ({ id: m.id as MakerId | 'none', name: m.name })), { id: 'none', name: 'Don’t compare' }]}
                onPick={(id) => apply('maker', (d) => (d.maker = id), false)}
              />
            </div>
            {/* the two below only show in the 3D view, so choosing one goes there */}
            <div className="dabs">
              <Pick label="Surface" title="What the board stands on in the 3D view" value={p.surface ?? 'plain'} options={[{ id: 'plain', name: 'Plain' }, ...SURFACES]} onPick={(id) => scene((d) => (id === 'plain' ? delete d.surface : (d.surface = id)))} />
              <Pick label="Lighting" title="How the 3D view is lit" value={LIGHTINGS.some((l) => l.id === p.lighting) ? p.lighting! : 'studio'} options={LIGHTINGS} onPick={(id) => scene((d) => (d.lighting = id))} />
            </div>
          </section>
        </aside>

        <div className="stage-col">
          <h3 className="stage-label">
            <a href="#/" title="Back to the gallery" onClick={() => flush().then(onChanged)}>← Gallery</a>
            <span className="dim" title="Its number in the gallery">{number != null ? `/ ${pad2(number)}` : ''}</span>
            <span className="save-state">{saved ? 'Saved' : 'Saving…'}</span>
          </h3>
          <div className={`stage view-${view} tool-${tool} ${refining ? 'busy' : ''} ${fresh ? 'fresh' : ''}`} style={{ '--bg': backdrop, '--on': inkOn(backdrop) } as React.CSSProperties}>
            <div className="stage-top">
              <div className="stage-id">
                <label className="name-fit" data-value={p.name || 'Untitled'} style={{ '--fit': fit } as React.CSSProperties}>
                  <input className="name" size={1} value={p.name} placeholder="Untitled" spellCheck={false} aria-label="Name" onChange={(e) => apply('name', (d) => (d.name = e.target.value), false)} />
                </label>
              </div>
              <div className="stage-acts">
                <button className={`circle tip-down ${p.starred ? 'solid' : 'dashed'}`} data-tip={p.starred ? 'Unstar' : 'Star'} aria-label={p.starred ? 'Unstar' : 'Star'} onClick={() => apply('star', (d) => (d.starred = !d.starred), false)}><Icon name="star" fill={p.starred} /></button>
                <button className="circle dashed tip-down" data-tip={linked ? 'Link copied' : 'Copy a link to this kit'} aria-label="Copy a link to this kit" onClick={copyLink}><Icon name={linked ? 'check' : 'link'} /></button>
                <button className="circle dashed tip-down" data-tip="Duplicate" aria-label="Duplicate" onClick={duplicate}><Icon name="copy" /></button>
                <details className="menu" ref={menuRef}>
                  <summary className="circle dashed tip-down" data-tip="Export" aria-label="Export"><Icon name="download" /></summary>
                  {/* what is on screen comes first and is named for what it is; everything else says "flat" out loud */}
                  <div>
                    <small>This view</small>
                    {exportsHere.map((x, k) => (
                      <button key={x.label} style={{ '--k': k } as React.CSSProperties} onClick={exportAs(x.run)}>
                        {x.label} <i>{x.kind}</i>
                      </button>
                    ))}
                    <small>Also</small>
                    {exportsElse.map((x, k) => (
                      <button key={x.label} style={{ '--k': exportsHere.length + k } as React.CSSProperties} onClick={exportAs(x.run)}>
                        {x.label} <i>{x.kind}</i>
                      </button>
                    ))}
                  </div>
                </details>
                <Confirm className="tip-down" label="Delete" question="Delete it?" onConfirm={remove} />
              </div>
            </div>

            {(view === '3d' || under === '3d') && (
              <div className={`stage-3d ${view === '3d' && ready3d ? 'in' : ''}`}>
                <Board3D kit={p} layoutId={layout.id} legends={legends} backdrop={backdrop} light={light} blur={focus ? blur : 0} lighting={p.lighting ?? 'studio'} surface={p.surface ?? null} shoot={shoot} onReady={() => { setReady3d(true); settle(view) }} />
              </div>
            )}
            <div className={`stage-mid ${mid === 'all' ? 'scrolls' : ''}`}>
              {mid === 'flat' && (
                <div className={`board-wrap ${litHex || litKeys.length ? 'lit' : ''}`} style={{ '--ar': boardSize.width / boardSize.height, '--grow': boardSize.width / caseSize.width, '--units': layout.width } as React.CSSProperties}>
                  {litHex && <style>{`.board-wrap.lit .key:not([data-c="${litHex.slice(1)}"]) { opacity: 0.22; }`}</style>}
                  {press && tool === 'type' && <style>{`.board-wrap .key[data-key="${press.id}"] { animation: kt-press${press.n % 2} .24s cubic-bezier(.3,.7,.4,1); }`}</style>}
                  {!litHex && litKeys.length > 0 && <style>{`.board-wrap.lit .key${litKeys.map((k) => `:not([data-key="${k}"])`).join('')} { opacity: 0.22; }`}</style>}
                  <Board kit={p} layoutId={layout.id} legends={legends} onStroke={refining || tool === 'move' ? undefined : onStroke} picking={moving ? { keys: sel, onPick: pickKeys, onSlide } : undefined} onHover={setHover} />
                </div>
              )}
              {mid === 'all' && (
                <div className="all">
                  {LAYOUTS.map((l, i) => (
                    <button key={l.id} className={`all-cell ${l.id === layout.id ? 'on' : ''}`} style={{ '--w': (l.width + 0.84) / SHEET_REF } as React.CSSProperties} onClick={() => { setLayoutId(l.id); go('flat') }}>
                      <Thumb kit={p} layoutId={l.id} legends={legends} />
                      <span><b>{pad2(i + 1)}</b> {l.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="stage-bottom">
              <div className="stage-tools">
                <div className="seg">
                  {VIEWS.map((v) => (
                    <button key={v} className={view === v ? 'on' : ''} onClick={() => go(v)}>
                      {v === 'flat' ? 'Flat' : v === '3d' ? '3D' : <>All<span className="more"> layouts</span></>}
                    </button>
                  ))}
                </div>
                {view === 'flat' ? (
                  <div className="dock" ref={dock}>
                    {TOOLS.map(([t, tip]) => (
                      <button key={t} className={tool === t ? 'on' : ''} data-tip={tip} aria-label={tip} onClick={() => setTool(t)}><Icon name={t} /></button>
                    ))}
                    <i className="sep" />
                    <button className={mirror && canMirror ? 'on' : ''} disabled={!canMirror} data-tip={canMirror ? 'Mirror both halves · M' : 'No mirroring on this layout'} aria-label="Mirror" onClick={() => setMirror(!mirror)}><Icon name="mirror" /></button>
                    <i className="sep" />
                    <button disabled={!undo.current.length} data-tip="Undo · ⌘Z" aria-label="Undo" onClick={() => step(undo.current, redo.current)}><Icon name="undo" /></button>
                    <button disabled={!redo.current.length} data-tip="Redo · ⇧⌘Z" aria-label="Redo" onClick={() => step(redo.current, undo.current)}><Icon name="redo" /></button>
                  </div>
                ) : view === '3d' ? (
                  <div className="scene-tools">
                    <div className="light" title="Scene brightness">
                      Light
                      <BarSlider label="Scene brightness" value={light} min={0} max={100} step={5} bars={21} onChange={setLight} format={(v) => `${Math.round(v)}%`} />
                      <Roll className="light-n" value={Math.round(light)} />
                    </div>
                    {/* a shallow focus for shots: off by default. On, a ring on the board marks the point in focus and can be dragged */}
                    <button className={`toggle ${focus ? 'on' : ''}`} data-tip="Soften the picture away from a focus point" aria-pressed={focus} onClick={() => setFocus(!focus)}>Focus</button>
                    {focus && (
                      <div className="light" title="How soft it gets away from the focus point">
                        Blur
                        <BarSlider label="Blur away from the focus point" value={blur} min={5} max={100} step={5} bars={15} onChange={setBlur} format={(v) => `${Math.round(v)}%`} />
                        <Roll className="light-n" value={Math.round(blur)} />
                      </div>
                    )}
                  </div>
                ) : (
                  <span />
                )}
                <button className={`toggle ${legends ? 'on' : ''}`} data-tip="Legends · L" onClick={() => setLegends(!legends)}>Legends</button>
              </div>
              <p className="hint">
                {view === '3d' ? (
                  tool === 'type' ? (
                    <>Type to paint <b>{brushName}</b> into {targetName}{miss ? <> · <b>{miss}</b> has no cap on {layout.name}</> : null} · Esc stops</>
                  ) : (
                    <>Drag to orbit · scroll to zoom · right-drag to pan{focus ? ' · drag the ring to move the focus' : ''}</>
                  )
                ) : view === 'all' ? (
                  <>One kit on all {LAYOUTS.length} layouts, drawn at the same scale. Click one to open it.</>
                ) : tool === 'move' && sel.length ? (
                  <><b>{sel.length} {sel.length === 1 ? 'key' : 'keys'}</b> selected. Drag them or press the arrow keys to move them · Alt copies · Delete erases · Esc lets go</>
                ) : tool === 'type' ? (
                  miss ? (
                    <><b>{miss}</b> has no cap on {layout.name}.</>
                  ) : (
                    <>Type on your keyboard: each key you press takes <b>{brushName}</b> in {targetName}{mirror && canMirror ? ', mirrored' : ''}. Clicking paints too. Esc stops.</>
                  )
                ) : tool === 'move' ? (
                  <>Drag a box over the keys to move: a row, a few rows, any block of them. Shift adds to the selection.</>
                ) : hoverDef && hover ? (
                  <>
                    <b>{hoverDef.label.replace('\n', ' ') || 'Space'}</b> {hoverDef.w}u{hoverDef.h > 1 ? ` × ${hoverDef.h}u` : ''}
                    {hoverDef.inherits && <> · follows {KEYS[hoverDef.inherits].label.replace('\n', ' ') || 'Space'} {KEYS[hoverDef.inherits].w}u{p.assign[hover] ? ', overridden' : ''}</>}
                    {hoverKit && <> · in “{hoverKit.name}”</>}
                    {' · '}on {KEY_LAYOUTS[hover]?.length ?? 0} of {LAYOUTS.length} layouts
                  </>
                ) : (
                  tool === 'paint' ? (
                    <>Drag to paint <b>{brushName}</b> into {targetName}{mirror && canMirror ? ', mirrored' : ''}. The same keycap changes on every layout.</>
                  ) : tool === 'erase' ? (
                    <>Drag to erase{mirror && canMirror ? ', mirrored' : ''}: {target === 'base' ? 'keys go back to the base color' : `keys drop out of ${targetName}`}.</>
                  ) : (
                    <>Click a key to pick up its color, then paint with it.</>
                  )
                )}
              </p>
            </div>
          </div>

          <LayoutDial layoutId={layout.id} onChange={setLayoutId} />
        </div>

        <aside className="rail right">
          <div className="rail-scroll">
            <section>
              <h3>Concept <span className="dim">{origin}</span></h3>
              {p.source.image && <img className="src-img" src={p.source.image} alt="The picture this set was drawn from" />}
              {editingConcept ? (
                <textarea
                  ref={conceptRef}
                  className="concept"
                  autoFocus
                  rows={1}
                  value={p.concept}
                  placeholder="What it depicts, and how the keys make it read"
                  onChange={(e) => apply('concept', (d) => (d.concept = e.target.value), false)}
                  onBlur={() => setEditingConcept(false)}
                  onKeyDown={(e) => e.key === 'Escape' && e.currentTarget.blur()}
                />
              ) : (
                <p className={`concept ${p.concept ? '' : 'blank'}`} tabIndex={0} title="Click to read it all and edit" onClick={() => setEditingConcept(true)} onFocus={() => setEditingConcept(true)}>
                  {p.concept || 'What it depicts, and how the keys make it read'}
                </p>
              )}
              {p.source.prompt && <p className="src-prompt" title={p.source.prompt}>“{p.source.prompt}”</p>}
              {p.source.credit && (
                <p className="small dim">
                  Picture: {p.source.creditUrl ? <a href={p.source.creditUrl} target="_blank" rel="noreferrer">{p.source.credit}</a> : p.source.credit}
                </p>
              )}
            </section>

            <section>
              <h3>
                Versions <span className="dim">{p.snapshots.length || ''}</span>
                {naming === null && (
                  <button className="textbtn" onClick={() => setNaming(`Version ${p.snapshots.length + 1}`)}>
                    <Icon name="plus" size={15} /> Save
                  </button>
                )}
              </h3>
              {naming !== null && (
                <div className="naming">
                  <Field label="Name this version" value={naming} autoFocus onChange={setNaming} onEnter={saveVersion} onEscape={() => setNaming(null)} />
                  <button className="circle solid" disabled={!naming.trim()} aria-label="Save this version" title="Save (Enter)" onClick={saveVersion}><Icon name="check" /></button>
                </div>
              )}
              {!p.snapshots.length && naming === null && <p className="small dim">Save a named version before a big change and restore it any time.</p>}
              {p.snapshots.map((s) => (
                <div key={s.id} className="snap" onPointerLeave={(e) => e.pointerType === 'mouse' && setAsking(null)} onKeyDown={(e) => e.key === 'Escape' && setAsking(null)}>
                  <button className="snap-thumb" title="Restore this version" onClick={() => pickVersion(s)}>
                    <VersionThumb state={s.state} now={p} layoutId={layout.id} />
                  </button>
                  {asking === s.id ? (
                    <div className="snap-ask">
                      <b>Replace your changes?</b>
                      <div>
                        <button className="pillbtn" title="Save what is on the board as a new version, then restore this one" onClick={() => restore(s, true)}>Save first</button>
                        <button className="pillbtn" title="Restore this version over what is on the board (Undo brings it back)" onClick={() => restore(s)}>Replace</button>
                      </div>
                    </div>
                  ) : (
                    <div>
                      <b>{s.name}</b>
                      <span>{new Date(s.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</span>
                    </div>
                  )}
                  {asking !== s.id && <button className="x" title="Delete version" aria-label="Delete version" onClick={() => apply('rm-snap', (d) => (d.snapshots = d.snapshots.filter((x) => x.id !== s.id)), false)}><Icon name="x" size={14} /></button>}
                </div>
              ))}
            </section>
          </div>

          <section className="rail-foot">
            <h3>Refine <span className="dim">with Claude</span></h3>
            <div className="refine">
              <textarea rows={3} value={instruction} disabled={refining} placeholder="Make the eyes bigger and move the nose one key down" onChange={(e) => setInstruction(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); runRefine() } }} />
              <button className="circle solid" disabled={refining || !instruction.trim()} onClick={runRefine} title="Refine (Enter)" aria-label="Refine"><Icon name="up" /></button>
            </div>
            {refining && (
              <>
                <div className="ruler moving" />
                <p className="small dim">{jobs.find((x) => x.id === refineJob)?.log.slice(-1)[0] ?? 'starting…'}</p>
              </>
            )}
            {refineErr && !refining && <p className="err small">{refineErr}</p>}
          </section>
        </aside>
      </div>
    </main>
  )
}

/** A colour's nearest stock plastic: its code when it is one, "≈ code" when it is close, "custom" when it is neither. */
function StockTag({ hex, maker }: { hex: string; maker: MakerId }) {
  const m = nearestStock(hex, maker)
  const name = MAKER_BY_ID[maker].name
  const tip =
    m.kind === 'stock' ? `${name} stock ${m.code}` : m.kind === 'near' ? `Close to ${name} ${m.code} (ΔE ${m.de.toFixed(1)}): stock could do` : `A custom mix. Nearest ${name} stock is ${m.code}, ΔE ${m.de.toFixed(1)} away`
  return (
    <span className={`stock-tag ${m.kind}`} title={tip}>
      {m.kind === 'stock' ? m.code : m.kind === 'near' ? `≈${m.code}` : 'custom'}
    </span>
  )
}

/** The stock colours nearest one of a colour's plastics, to swap it for one. The colour itself stays free to be anything. */
function StockRow({ label, hex, maker, onPick }: { label: string; hex: string; maker: MakerId; onPick: (hex: string) => void }) {
  const near = stockAround(hex, maker, 7)
  return (
    <div className="stock-row">
      <span>{label}</span>
      {near.map((s) => (
        <button
          key={s.code}
          className={`stock-dot ${s.de < 0.5 ? 'on' : ''}`}
          style={{ '--s': s.hex, '--t': inkOn(s.hex) } as React.CSSProperties}
          title={`${MAKER_BY_ID[maker].name} ${s.code} · ${s.hex} · ΔE ${s.de.toFixed(1)}`}
          onClick={() => onPick(s.hex)}
        >
          {s.code}
        </button>
      ))}
    </div>
  )
}
