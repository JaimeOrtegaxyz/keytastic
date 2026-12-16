// Render one proposal the way the editor shows it: tsx scripts/shot.ts <out.png> <proposal.json|-> [layout] [unit] [full|lite] [backdrop]
import fs from 'node:fs'
import { Resvg } from '@resvg/resvg-js'
import { LEGEND_FONTS } from '../shared/legends.ts'
import { blankProposal } from '../shared/model.ts'
import { renderSVG, svgSize } from '../shared/svg.ts'

const [out = 'out.png', file = '-', layout = 'tkl', unit = '60', quality = 'full', backdrop = '#e9a13b'] = process.argv.slice(2)
const p = file === '-' ? blankProposal() : JSON.parse(fs.readFileSync(file, 'utf8'))
const o = { unit: Number(unit), legends: true, quality: quality as 'full' | 'lite' }
const { width, height } = svgSize(layout, o)
const inner = renderSVG(p, layout, o)
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width + 80}" height="${height + 80}"><rect width="100%" height="100%" fill="${backdrop}"/><svg x="40" y="40" ${inner.slice(4)}</svg>`
const t = Date.now()
fs.writeFileSync(out, new Resvg(svg, { font: { loadSystemFonts: true, fontFiles: LEGEND_FONTS.map((f) => `client/public/fonts/${f.file}`) } }).render().asPng())
console.log('wrote', out, `${Math.round(width)}x${Math.round(height)}`, `${Date.now() - t}ms`, `${Math.round(inner.length / 1024)}KB svg`)
