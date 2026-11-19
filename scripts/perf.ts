// rough cost of one flat render, without font loading
import { Resvg } from '@resvg/resvg-js'
import fs from 'node:fs'
import { renderSVG } from '../shared/svg.ts'
const p = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
for (const quality of ['lite', 'full'] as const) {
  let t = Date.now()
  let svg = ''
  for (let i = 0; i < 20; i++) svg = renderSVG(p, 'tkl', { unit: 60, legends: false, quality })
  const build = (Date.now() - t) / 20
  t = Date.now()
  for (let i = 0; i < 5; i++) new Resvg(svg, { font: { loadSystemFonts: false } }).render()
  console.log(quality, `build ${build.toFixed(1)}ms`, `raster ${((Date.now() - t) / 5).toFixed(0)}ms`, `${Math.round(svg.length / 1024)}KB`)
}
