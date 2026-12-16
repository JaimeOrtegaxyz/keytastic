// Render proposals to one PNG: tsx scripts/render.ts <out.png> <layoutIds,comma|all> [proposal.json ...]
import fs from 'node:fs'
import { Resvg } from '@resvg/resvg-js'
import { LEGEND_FONTS } from '../shared/legends.ts'
import { LAYOUTS } from '../shared/layouts.ts'
import { blankProposal } from '../shared/model.ts'
import { renderSheet } from '../shared/svg.ts'

const [out = 'out.png', ids = 'all', ...files] = process.argv.slice(2)
const layoutIds = ids === 'all' ? LAYOUTS.map((l) => l.id) : ids.split(',')
const sheets = (files.length ? files.map((f) => JSON.parse(fs.readFileSync(f, 'utf8'))) : [blankProposal()]).map((p) => renderSheet(p, layoutIds, 30, true))
let x = 0
let h = 0
const parts = sheets.map((s) => {
  const w = Number(s.match(/width="([\d.]+)"/)![1])
  h = Math.max(h, Number(s.match(/height="([\d.]+)"/)![1]))
  const part = `<svg x="${x}" ${s.slice(4)}`
  x += w
  return part
})
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${x}" height="${h}">${parts.join('')}</svg>`
fs.writeFileSync(out, new Resvg(svg, { font: { loadSystemFonts: true, fontFiles: LEGEND_FONTS.map((f) => `client/public/fonts/${f.file}`) } }).render().asPng())
console.log('wrote', out)
