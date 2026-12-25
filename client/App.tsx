import { useCallback, useEffect, useRef, useState } from 'react'
import type { Proposal } from '../shared/model.ts'
import { api, type Job } from './api.ts'
import { Editor } from './Editor.tsx'
import { Gallery } from './Gallery.tsx'
import { SettingsPage } from './Settings.tsx'
import { SharedKit } from './SharedKit.tsx'
import { Icon } from './ui.tsx'
import logo from '../logo/keytastic-raised.svg'

type Route = { name: 'gallery' } | { name: 'editor'; id: string } | { name: 'settings' } | { name: 'shared'; code: string }

function parseHash(): Route {
  const h = location.hash.replace(/^#\/?/, '')
  if (h.startsWith('p/')) return { name: 'editor', id: h.slice(2) }
  if (h.startsWith('s/')) return { name: 'shared', code: h.slice(2) }
  if (h === 'settings') return { name: 'settings' }
  return { name: 'gallery' }
}

export function App() {
  const [route, setRoute] = useState<Route>(parseHash)
  const [proposals, setProposals] = useState<Proposal[]>([])
  const [jobs, setJobs] = useState<Job[]>([])
  const [loaded, setLoaded] = useState(false)
  const running = useRef(0)

  // a proposal that has not changed keeps its object, so a reload redraws only the cards that did
  const reload = useCallback(() => api.list().then((got) => setProposals((was) => {
    const old = new Map(was.map((p) => [p.id, p]))
    const next = got.map((p) => (old.get(p.id)?.updatedAt === p.updatedAt ? old.get(p.id)! : p))
    return next.length === was.length && next.every((p, i) => p === was[i]) ? was : next
  })).catch(() => {}).finally(() => setLoaded(true)), [])

  useEffect(() => {
    const on = () => setRoute(parseHash())
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])

  // poll jobs: fast while something runs, slow otherwise; refresh the gallery when one finishes
  useEffect(() => {
    let stop = false
    let timer = 0
    const tick = async () => {
      try {
        const js = await api.jobs()
        if (stop) return
        const now = js.filter((x) => x.status === 'running').length
        if (now < running.current) reload()
        running.current = now
        setJobs(js)
      } catch {
        /* server restarting */
      }
      if (!stop) timer = window.setTimeout(tick, running.current ? 1500 : 6000)
    }
    tick()
    reload()
    const slow = window.setInterval(reload, 60_000) // picks up proposals the daily scout wrote to disk
    return () => {
      stop = true
      clearTimeout(timer)
      clearInterval(slow)
    }
  }, [reload])

  const kick = () => {
    running.current = Math.max(running.current, 1)
    api.jobs().then(setJobs).catch(() => {})
  }
  const active = jobs.filter((x) => x.status === 'running').length
  const blank = async () => {
    const p = await api.create({})
    location.hash = `#/p/${p.id}`
  }
  const fresh = proposals.filter((p) => !p.seen).length
  // the same catalogue number the gallery shows: 1 is the oldest proposal
  const numberOf = (id: string) => {
    const i = [...proposals].sort((x, y) => (x.createdAt < y.createdAt ? -1 : 1)).findIndex((x) => x.id === id)
    return i < 0 ? undefined : i + 1
  }

  return (
    <div className={`app ${route.name === 'gallery' ? 'white on-gallery' : route.name === 'settings' ? 'white on-settings' : ''}`}>
      <header className="topbar">
        <div className="bar-start">
          <a href="#/" className={`bar-item here ${route.name !== 'settings' ? 'on' : ''}`}>
            Gallery{fresh > 0 && <span className="bar-chip">{fresh} new</span>}
          </a>
          {active > 0 && (
            <a className="working" href="#/">
              <i className="dot live" /> {active} generating
            </a>
          )}
        </div>
        <a className="wordmark" href="#/" aria-label="Keytastic">
          <img src={logo} alt="Keytastic" />
        </a>
        <div className="bar-end">
          {route.name === 'gallery' && <button className="bar-item outlined" onClick={blank}><Icon name="plus" size={13} /> Blank</button>}
          <a href="#/settings" className={`bar-item ${route.name === 'settings' ? 'on' : ''}`}>Settings</a>
        </div>
      </header>
      {route.name === 'gallery' && <Gallery proposals={proposals} loaded={loaded} jobs={jobs} reload={reload} onJob={kick} onBlank={blank} />}
      {route.name === 'editor' && <Editor key={route.id} id={route.id} number={numberOf(route.id)} jobs={jobs} onJob={kick} onChanged={reload} />}
      {route.name === 'settings' && <SettingsPage onJob={kick} />}
      {route.name === 'shared' && <SharedKit key={route.code} code={route.code} onSaved={reload} />}
    </div>
  )
}
