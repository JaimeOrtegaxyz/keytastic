import { useEffect, useState } from 'react'
import { api, type Settings } from './api.ts'
import { Icon } from './ui.tsx'

export function SettingsPage({ onJob }: { onJob: () => void }) {
  const [s, setS] = useState<Settings | null>(null)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')

  useEffect(() => {
    api.settings().then(setS).catch((e) => setErr(e.message))
  }, [])
  if (!s) return <main className="empty">{err || 'Loading…'}</main>

  const save = async (patch: Partial<Settings>) => {
    setErr('')
    setMsg('')
    try {
      setS(await api.saveSettings(patch))
      setMsg('Saved')
    } catch (e: any) {
      setErr(e.message)
    }
  }
  const daily = (patch: Partial<Settings['daily']>) => save({ daily: { ...s.daily, ...patch } })
  const time = `${String(s.daily.hour).padStart(2, '0')}:${String(s.daily.minute).padStart(2, '0')}`

  return (
    <main className="settings">
      <h1>
        Daily<br />
        <span className="dim">scout.</span>
      </h1>
      <p className="lede">
        Once a day Claude invents fresh subjects, pulls a reference picture for some of them, designs a proposal for each, reviews its own render, and files the results in the gallery as new. It runs as a macOS background job, so the app can be closed; if the Mac is asleep it runs on the next wake.
      </p>
      <div className="rows">
        <div className="srow">
          <div>
            <b>Run every day</b>
            <span>{s.launchd.loaded ? 'Scheduled' : 'Not scheduled'}</span>
          </div>
          <label className="switch big">
            <input type="checkbox" checked={s.daily.enabled} onChange={(e) => daily({ enabled: e.target.checked })} />
            <i />
          </label>
        </div>
        <div className="srow">
          <div>
            <b>At</b>
            <span>Local time</span>
          </div>
          <input className="bigfield" type="time" value={time} onChange={(e) => { const [h, m] = e.target.value.split(':').map(Number); if (!Number.isNaN(h)) daily({ hour: h, minute: m || 0 }) }} />
        </div>
        <div className="srow">
          <div>
            <b>Proposals per day</b>
            <span>Each takes several minutes of Claude time</span>
          </div>
          <div className="stepper">
            <button className="circle dashed" onClick={() => daily({ count: Math.max(1, s.daily.count - 1), fromImages: Math.min(s.daily.fromImages, Math.max(1, s.daily.count - 1)) })}>−</button>
            <b>{String(s.daily.count).padStart(2, '0')}</b>
            <button className="circle dashed" onClick={() => daily({ count: Math.min(8, s.daily.count + 1) })}>+</button>
          </div>
        </div>
        <div className="srow">
          <div>
            <b>From scraped pictures</b>
            <span>The rest come from Claude's own ideas</span>
          </div>
          <div className="stepper">
            <button className="circle dashed" onClick={() => daily({ fromImages: Math.max(0, s.daily.fromImages - 1) })}>−</button>
            <b>{String(s.daily.fromImages).padStart(2, '0')}</b>
            <button className="circle dashed" onClick={() => daily({ fromImages: Math.min(s.daily.count, s.daily.fromImages + 1) })}>+</button>
          </div>
        </div>
        <div className="srow">
          <div>
            <b>Run once now</b>
            <span>
              {s.dailyState.lastRun ? `Last run ${s.dailyState.lastRun}: ${s.dailyState.lastCount ?? 0} proposals.` : 'Has not run yet.'}
              {s.dailyState.lastError ? ` Last error: ${s.dailyState.lastError}` : ''}
            </span>
          </div>
          <button
            className="circle solid lg"
            title="Run the scout now"
            onClick={async () => {
              setErr('')
              try {
                await api.runDaily()
                onJob()
                setMsg('Started. Progress shows in the gallery.')
              } catch (e: any) {
                setErr(e.message)
              }
            }}
          >
            <Icon name="right" size={24} />
          </button>
        </div>
      </div>

      <h2>
        Generation <span className="dim">settings</span>
      </h2>
      <div className="rows">
        <div className="srow">
          <div>
            <b>Art-director pass</b>
            <span>Claude looks at a render of each draft and fixes it. Slower, clearly better.</span>
          </div>
          <label className="switch big">
            <input type="checkbox" checked={s.critique} onChange={(e) => save({ critique: e.target.checked })} />
            <i />
          </label>
        </div>
        <div className="srow">
          <div>
            <b>Model</b>
            <span>Leave empty for the Claude Code default</span>
          </div>
          <input className="bigfield" type="text" placeholder="default" defaultValue={s.model} onBlur={(e) => e.target.value !== s.model && save({ model: e.target.value.trim() })} />
        </div>
      </div>
      {msg && <p className="dim">{msg}</p>}
      {err && <p className="err">{err}</p>}
    </main>
  )
}
