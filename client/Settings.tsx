import { useEffect, useRef, useState } from 'react'
import { api, type Settings } from './api.ts'
import { Field, Stepper, TimeCells } from './kit.tsx'
import { Icon } from './ui.tsx'
import { MAKERS } from '../shared/stock.ts'
import logo from '../logo/keytastic-raised.svg'

export function SettingsPage({ onJob }: { onJob: () => void }) {
  const [s, setS] = useState<Settings | null>(null)
  const [note, setNote] = useState('')
  const [err, setErr] = useState('')
  const [model, setModel] = useState('')
  const noteTimer = useRef(0)

  useEffect(() => {
    api
      .settings()
      .then((got) => {
        setS(got)
        setModel(got.model)
      })
      .catch((e) => setErr(e.message))
    return () => clearTimeout(noteTimer.current)
  }, [])
  if (!s) return <main className="empty">{err || 'Loading…'}</main>

  // every change saves at once; a word at the top of the window says so and fades
  const say = (text: string, ms = 1800) => {
    setNote(text)
    clearTimeout(noteTimer.current)
    noteTimer.current = window.setTimeout(() => setNote(''), ms)
  }
  const save = async (patch: Partial<Settings>) => {
    setErr('')
    try {
      setS(await api.saveSettings(patch))
      say('Saved')
    } catch (e: any) {
      setErr(e.message)
    }
  }
  const daily = (patch: Partial<Settings['daily']>) => save({ daily: { ...s.daily, ...patch } })
  const saveModel = () => model.trim() !== s.model && save({ model: model.trim() })

  return (
    <main className="settings">
      <h1 className="sr">Settings</h1>
      <span className={`save-state ${note ? 'show' : ''}`} role="status">{note}</span>
      <header className="settings-top">
        <img src={logo} alt="Keytastic" />
        <p>A box of crayons for mechanical keyboards.</p>
        <p>Prompted into existence by Jaime Ortega.</p>
        <p className="settings-source">
          <a href="https://github.com/JaimeOrtegaxyz/keytastic" target="_blank" rel="noreferrer">github.com/JaimeOrtegaxyz/keytastic</a> · MIT license
        </p>
      </header>
      <h2>Daily scout</h2>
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
            <span>Local time. Click and type four digits.</span>
          </div>
          <TimeCells label="Time of the daily run" hour={s.daily.hour} minute={s.daily.minute} onChange={(hour, minute) => daily({ hour, minute })} />
        </div>
        <div className="srow">
          <div>
            <b>Proposals per day</b>
            <span>Each takes several minutes of Claude time</span>
          </div>
          <Stepper className="big" label="Proposals per day" pad={2} value={s.daily.count} min={1} max={8} onChange={(count) => daily({ count, fromImages: Math.min(s.daily.fromImages, count) })} />
        </div>
        <div className="srow">
          <div>
            <b>From scraped pictures</b>
            <span>The rest come from Claude's own ideas</span>
          </div>
          <Stepper className="big" label="From scraped pictures" pad={2} value={s.daily.fromImages} min={0} max={s.daily.count} onChange={(fromImages) => daily({ fromImages })} />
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
            className="circle solid"
            data-tip="Run the scout now"
            aria-label="Run the scout now"
            onClick={async () => {
              setErr('')
              try {
                await api.runDaily()
                onJob()
                say('Started. It shows in the gallery.', 4000)
              } catch (e: any) {
                setErr(e.message)
              }
            }}
          >
            <Icon name="right" size={16} />
          </button>
        </div>
      </div>

      <h2>Generation</h2>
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
            <b>Colours</b>
            <span>
              {s.colors.mode === 'free'
                ? 'Any colour the picture wants. The editor still shows which ones are stock.'
                : s.colors.mode === 'prefer'
                  ? 'Stock plastics where they serve the picture, a custom mix only where it carries the image.'
                  : 'Stock plastics only: every colour is moved onto the nearest one.'}
            </span>
          </div>
          <div className="seg">
            {(['free', 'prefer', 'stock'] as const).map((m) => (
              <button key={m} className={s.colors.mode === m ? 'on' : ''} onClick={() => save({ colors: { ...s.colors, mode: m } })}>
                {m === 'free' ? 'Free' : m === 'prefer' ? 'Prefer stock' : 'Stock only'}
              </button>
            ))}
          </div>
        </div>
        {s.colors.mode !== 'free' && (
          <div className="srow">
            <div>
              <b>Whose stock</b>
              <span>Readings of physical samples, not maker data: a match is approximate</span>
            </div>
            <div className="seg">
              {MAKERS.map((m) => (
                <button key={m.id} className={s.colors.maker === m.id ? 'on' : ''} onClick={() => save({ colors: { ...s.colors, maker: m.id } })}>
                  {m.name}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="srow">
          <div>
            <b>Model</b>
            <span>Leave empty for the Claude Code default</span>
          </div>
          <Field className="wide" label="Model name" value={model} onChange={setModel} onEnter={saveModel} onBlur={saveModel} />
        </div>
      </div>
      {err && <p className="err">{err}</p>}
    </main>
  )
}
