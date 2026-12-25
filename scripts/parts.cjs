// Makes client/public/parts/split-parts.bin: the makers' own 3D models of what sits on a split keyboard, in a form the
// app can load. Only needed again if the parts change. It reads STEP files, which takes occt-import-js: that is not
// one of this project's packages, so install it somewhere apart (npm i occt-import-js) and run this from there:
//   node parts.cjs <folder with the STEP files> <out file>
// The STEP files are in kbd.3dshapes of https://github.com/foostan/kbd (MIT), with spaces in their names made "_".
// File: uint32 length of a JSON header, the header, padding to 4 bytes, then the data it points into.
// Every part is in the app's frame: key units (19.05 mm), y up, origin where the part meets the circuit board.
const fs = require('fs'), path = require('path')
const occtimportjs = require('occt-import-js')
const MM = 1 / 19.05
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
const C = { black: ['plastic', '#17181b'], board: ['plastic', '#16213f'], gold: ['metal', '#c9a24a'], silver: ['metal', '#c4c7cc'], steel: ['metal', '#c8ccd2'],
  glass: ['glass', '#07080b'], lit: ['glass', '#020203'], tan: ['plastic', '#a58a63'], pale: ['plastic', '#e4e0cf'], red: ['plastic', '#8d0905'], green: ['plastic', '#005f39'], dark: ['plastic', '#2e2e30'] }
const near = (a, b, t = 0.25) => Math.abs(a - b) < t
// what each piece of a model is made of: by its name, its CAD colour (0-255) and its size in mm
const RULES = {
  oled: (m) => m.rgb ? C.silver : near(m.size[1], 37.9) ? C.board : near(m.size[1], 30.1) ? C.glass : near(m.size[1], 27.5) ? C.lit : near(m.size[1], 2.5) && m.size[0] > 9 ? C.black : C.gold,
  promicro: (m) => /TQFP|R_0603|D_|TSOT/.test(m.name) ? C.black : /USB|Crystal/.test(m.name) ? C.steel : /C_0603|C_1806/.test(m.name) ? C.tan : /LED/.test(m.name) ? C.pale
    : m.rgb && m.rgb[0] > 200 ? C.silver : near(m.size[1], 33) ? C.board : near(m.size[1], 30.5) ? C.black : C.gold,
  byColour: (m) => { const [r, g, b] = m.rgb || [34, 34, 34]
    return r === g && g === b ? (r > 200 ? C.silver : r > 60 ? C.silver : r > 30 ? C.dark : C.black) : r > 200 ? C.gold : g > r ? C.green : C.red },
}
const PARTS = [
  ['oled', 'OLED-Module-with-Pins.step', RULES.oled, 0.04, 0.5],
  ['promicro', 'ProMicro.step', RULES.promicro, 0.25, 1.0],
  ['switch', 'CherryMX_Switch.step', RULES.byColour, 0.05, 0.5],
  ['trrs', 'PJ320A.step', RULES.byColour, 0.05, 0.5],
  ['usbc', 'TYPE-C-31-M-13C.step', RULES.byColour, 0.05, 0.5],
  ['reset', 'TS-1088R-02026.step', RULES.byColour, 0.05, 0.5],
  ['encoder', 'RotarryEncoder_EC12-SW.step', RULES.byColour, 0.05, 0.5],
  ['screw', 'm2_4mm.step', () => C.steel, 0.05, 0.5],
]
;(async () => {
  const [dir, out] = process.argv.slice(2)
  const occt = await occtimportjs()
  const header = { unit: 'key (19.05 mm), y up', parts: {} }, chunks = []
  let at = 0
  const push = (typed) => { const b = Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength); const pad = (4 - (b.length % 4)) % 4; chunks.push(b, Buffer.alloc(pad)); const o = at; at += b.length + pad; return o }
  for (const [name, file, rule, defl, ang] of PARTS) {
    const r = occt.ReadStepFile(new Uint8Array(fs.readFileSync(path.join(dir, file))), { linearUnit: 'millimeter', linearDeflectionType: 'absolute_value', linearDeflection: defl, angularDeflection: ang })
    if (!r.success) throw new Error('cannot read ' + file)
    const piles = {} // class -> { p, n, c, i }
    const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]
    for (const m of r.meshes) {
      const p = m.attributes.position.array, n = m.attributes.normal ? m.attributes.normal.array : null, idx = m.index.array
      const mlo = [1e9, 1e9, 1e9], mhi = [-1e9, -1e9, -1e9]
      for (let i = 0; i < p.length; i += 3) for (let a = 0; a < 3; a++) { mlo[a] = Math.min(mlo[a], p[i + a]); mhi[a] = Math.max(mhi[a], p[i + a]) }
      const faces = m.brep_faces && m.brep_faces.some((f) => f.color) ? m.brep_faces : [{ first: 0, last: idx.length / 3 - 1, color: null }]
      for (const f of faces) {
        const col = f.color || m.color
        const [cls, colour] = rule({ name: m.name || '', rgb: col ? col.map((v) => Math.round(v * 255)) : null, size: mhi.map((v, a) => v - mlo[a]), lo: mlo, hi: mhi })
        const pile = (piles[cls] ??= { p: [], n: [], c: [], i: [], map: new Map() })
        const rgb = hex(colour)
        for (let t = f.first * 3; t <= f.last * 3 + 2; t++) {
          const v = idx[t], key = v + '|' + colour + '|' + r.meshes.indexOf(m)
          let w = pile.map.get(key)
          if (w === undefined) {
            w = pile.p.length / 3; pile.map.set(key, w)
            const q = [p[v * 3] * MM, p[v * 3 + 2] * MM, -p[v * 3 + 1] * MM] // CAD z is up; the app's y is
            pile.p.push(...q); q.forEach((x, a) => { lo[a] = Math.min(lo[a], x); hi[a] = Math.max(hi[a], x) })
            if (n) pile.n.push(n[v * 3], n[v * 3 + 2], -n[v * 3 + 1]); else pile.n.push(0, 1, 0)
            pile.c.push(...rgb, 255)
          }
          pile.i.push(w)
        }
      }
    }
    const part = (header.parts[name] = { box: [lo.map((v) => +(v / MM).toFixed(2)), hi.map((v) => +(v / MM).toFixed(2))], source: file, pieces: {} })
    let tris = 0
    for (const [cls, pile] of Object.entries(piles)) {
      const count = pile.p.length / 3
      part.pieces[cls] = { verts: count, position: push(new Float32Array(pile.p)), normal: push(new Int8Array(pile.n.map((v) => Math.max(-127, Math.min(127, Math.round(v * 127)))))), colour: push(new Uint8Array(pile.c)),
        indices: pile.i.length, wide: count > 65535, index: push(count > 65535 ? new Uint32Array(pile.i) : new Uint16Array(pile.i)) }
      tris += pile.i.length / 3
    }
    console.log(name.padEnd(9), String(tris).padStart(6), 'tris  box mm', part.box[0].join(','), '→', part.box[1].join(','), ' ', Object.keys(piles).join(' '))
  }
  const json = Buffer.from(JSON.stringify(header)); const pad = (4 - (json.length % 4)) % 4
  const head = Buffer.alloc(4); head.writeUInt32LE(json.length + pad)
  fs.writeFileSync(out, Buffer.concat([head, json, Buffer.alloc(pad, 0x20), ...chunks]))
  console.log('wrote', out, (fs.statSync(out).size / 1024).toFixed(0), 'KB')
})()
