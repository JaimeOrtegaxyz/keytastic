import { useEffect, useState } from 'react'
import { LAYOUT_BY_ID } from '../shared/layouts.ts'
import { sanitize, type Proposal } from '../shared/model.ts'
import { decodeKit, type Shared } from '../shared/share.ts'
import { svgSize } from '../shared/svg.ts'
import { api } from './api.ts'
import { Board } from './Board.tsx'
import { LayoutPicker } from './kit.tsx'
import { inkOn, posterColor } from './ui.tsx'

/** A kit someone sent as a link: shown as it is, and kept only if asked. */
export function SharedKit({ code, onSaved }: { code: string; onSaved: () => void }) {
  const [kit, setKit] = useState<Shared | null>(null)
  const [bad, setBad] = useState(false)
  const [layoutId, setLayoutId] = useState('tkl')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    decodeKit(code)
      .then((k) => {
        setKit(k)
        if (LAYOUT_BY_ID[k.focus]) setLayoutId(k.focus)
      })
      .catch(() => setBad(true))
  }, [code])

  if (bad) return <main className="empty">This link doesn’t hold a kit. It may have been cut short when it was copied. <a href="#/">Back to the gallery</a></main>
  if (!kit) return <main className="empty">Opening…</main>

  const keep = async () => {
    setSaving(true)
    const blank = await api.create({ name: kit.name })
    const p: Proposal = sanitize({ ...blank, ...structuredClone(kit), id: blank.id, source: { kind: 'link' }, seen: true })
    await api.save(p)
    onSaved()
    location.hash = `#/p/${p.id}`
  }
  const backdrop = posterColor(kit)
  const size = svgSize(layoutId, { unit: 60, quality: 'full' })
  const caseSize = svgSize(layoutId, { unit: 60 })
  const layout = LAYOUT_BY_ID[layoutId]
  return (
    <main className="shared" style={{ '--bg': backdrop, '--on': inkOn(backdrop) } as React.CSSProperties}>
      <header className="shared-top">
        <div>
          <small>Shared kit</small>
          <h1>{kit.name}</h1>
          {kit.concept && <p>{kit.concept}</p>}
        </div>
        <div className="shared-acts">
          <a className="pillbtn" href="#/">Not now</a>
          <button className="pillbtn solid" disabled={saving} onClick={keep}>{saving ? 'Adding…' : 'Add to gallery'}</button>
        </div>
      </header>
      <div className="shared-stage">
        <div className="board-wrap" style={{ '--ar': size.width / size.height, '--grow': size.width / caseSize.width, '--units': layout.width } as React.CSSProperties}>
          <Board kit={kit} layoutId={layoutId} legends />
        </div>
      </div>
      <LayoutPicker layoutId={layoutId} onChange={setLayoutId} />
    </main>
  )
}
