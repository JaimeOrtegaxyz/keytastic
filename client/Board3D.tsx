import { AreaLighting } from './area.ts'
import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js'
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js'
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js'
import { KEYS } from '../shared/keys.ts'
import polygonClipping from 'polygon-clipping'
import { CASE_MARGIN, LAYOUT_BY_ID, rotatePoint, type PlacedKey, type Layout } from '../shared/layouts.ts'
import { PLATE_EDGE, area, insetOutline, tidy } from '../shared/outline.ts'
import { colorOf, type KitState } from '../shared/model.ts'
import { HOMING, shade } from '../shared/svg.ts'
import { legendLines, type LegendStyle } from '../shared/legends.ts'
import { legendFontsReady } from './fonts.ts'
import { SURFACE, surfaceUrl, type SurfaceId } from './surfaces.ts'
import { Fitted, loadParts, partSet, type Finish } from './parts.ts'

// Scene units: 1 = 1u (19.05 mm). Cherry-like sculpt: top rows lean toward the typist, bottom rows away.
const HEIGHT = { 1: 0.5, 2: 0.42, 3: 0.39, 4: 0.45 } as const
const TILT = { 1: 0.1, 2: 0.04, 3: -0.03, 4: -0.11 } as const // radians, > 0 = back edge higher
const GAP = 0.055
const TOP_DX = 0.32 // top face is this much narrower than the base
const TOP_DZ = 0.24
const TOP_BACK = 0.035 // top face sits slightly toward the back
const DISH = 0.04
const CAP_Y = 0.1
const TYPING_ANGLE = 0.11 // about 6 degrees
const FLOOR_Y = -0.74
const CASE_M = CASE_MARGIN // case margin around the keys
const CASE_TOP = 0.27 // top deck height, local to the board
const CASE_FRONT = 0.8 // case thickness at its front edge
const WELL = 0.06 // clearance between the keys and the well walls
const PLATE_TOP = CAP_Y - 0.015
const BEV = 0.05 // the bevel along the deck's edge
// A split board has no case around it. As its makers build it (the crkbd, Lily58 and Sofle build guides), it is a flat
// stack: a switch plate and a bottom plate held apart by M2 spacers of 7 to 7.5 mm, with the circuit board between
// them and nothing tilting it. Heights are local to the board, in key units. The 5 mm from the board up to the plate's
// top is the MX switch's own; how much housing shows under a cap (5.3 mm) and the bottom plate's 1.6 mm are estimates.
const MM = 1 / 19.05
const STACK = (() => {
  const plateTop = CAP_Y - 5.3 * MM
  const plateBottom = plateTop - 1.5 * MM
  const pcbTop = plateTop - 5 * MM
  const bottomTop = plateBottom - 7.5 * MM
  return { plateTop, plateBottom, pcbTop, pcbBottom: pcbTop - 1.6 * MM, bottomTop, bottom: bottomTop - 1.6 * MM }
})()
const FLOOR_R = 300 // the floor is a disc this wide around the origin; fog hides its edge
const CASE_R = 0.32 // corner radius of the case, seen from above
// The USB-C port: a pill-shaped cutout in the back wall with the connector's metal shell set back inside it.
// Not to scale (the real opening is smaller); sized to read as a port from where the camera usually sits.
// It sits below the circuit board, as on a daughterboard: the plate's top is at 0.085 and the board is about 0.26 to
// 0.35 under that, so the whole opening (y -0.61 to -0.29) clears it.
const PORT = { w: 0.7, h: 0.32, y: -0.45, depth: 0.12, shellW: 0.48, shellH: 0.18, wall: 0.03 }

type Top = { tw: number; td: number; y: (x: number, z: number) => number; normal: (x: number) => [number, number, number] }

function topOf(w: number, h: number, p: 1 | 2 | 3 | 4, space: boolean): Top {
  const tw = w - GAP - TOP_DX
  const td = h - GAP - TOP_DZ
  const tan = Math.tan(TILT[p])
  const dish = space ? 0 : DISH
  return {
    tw,
    td,
    y: (x, z) => HEIGHT[p] - tan * (z + TOP_BACK) - dish * (1 - Math.min(1, Math.abs((2 * x) / tw)) ** 2),
    // exact surface normal of the dished, tilted top: shading stays smooth whatever the triangulation
    normal: (x) => {
      const dx = Math.abs(x) < tw / 2 ? (dish * 8 * x) / (tw * tw) : 0
      const l = Math.hypot(dx, 1, tan)
      return [-dx / l, 1 / l, tan / l]
    },
  }
}

/** Rounded rectangle outline. `ex` extra points subdivide the two long edges so the dish is followed closely. */
function ring(wid: number, dep: number, rad: number, n: number, ex: number): [number, number][] {
  const pts: [number, number][] = []
  const r = Math.max(0.004, Math.min(rad, wid / 2, dep / 2))
  const cx = wid / 2 - r
  const cz = dep / 2 - r
  const centers = [[cx, cz], [-cx, cz], [-cx, -cz], [cx, -cz]]
  for (let c = 0; c < 4; c++) {
    for (let i = 0; i <= n; i++) {
      const a = ((c + i / n) * Math.PI) / 2
      pts.push([centers[c][0] + r * Math.cos(a), centers[c][1] + r * Math.sin(a)])
    }
    // after corner 0 comes the front edge (right to left), after corner 2 the back edge (left to right)
    if (c === 0 || c === 2) {
      const dir = c === 0 ? -1 : 1
      const z = c === 0 ? dep / 2 : -dep / 2
      for (let i = 1; i <= ex; i++) pts.push([-dir * cx + dir * ((2 * cx * i) / (ex + 1)), z])
    }
  }
  return pts
}

const geoCache = new Map<string, THREE.BufferGeometry>()
const UVS = 1 // grain texture repeats once per key unit
const TOP_R = 0.12

/** A sculpted keycap: rounded tapered body lofted from base to a dished, tilted top. */
export function capGeometry(w: number, h: number, p: 1 | 2 | 3 | 4, space: boolean): THREE.BufferGeometry {
  const key = `${w}|${h}|${p}|${space}`
  const hit = geoCache.get(key)
  if (hit) return hit
  const N = 6
  const bw = w - GAP
  const bd = h - GAP
  const top = topOf(w, h, p, space)
  const EX = Math.max(0, Math.ceil((top.tw - 2 * TOP_R) / Math.max(0.1, top.tw / 12)) - 1)
  const M = 4 * (N + 1) + 2 * EX
  const pos: number[] = []
  const uv: number[] = []
  const col: number[] = []
  const idx: number[] = []
  const rings: number[] = [] // start index of each ring. Every ring repeats its first point at its end, so the grain can wrap round without a seam
  // The walls, from the plate up to the top's edge; vertex colour darkens them toward the plate, standing in for
  // occlusion between neighbours. The grain runs round them by distance along the ring and up them by distance along the
  // wall, so it keeps its size on the corners and the long edges alike
  const walls = [0, 0.3, 0.62, 0.9, 1].map((t) => {
    const zoff = -TOP_BACK * t
    const pts = ring(bw + (top.tw - bw) * t, bd + (top.td - bd) * t, 0.05 + (TOP_R - 0.05) * t, N, EX).map(([x, z]) => [x, t * top.y(x, z), z + zoff] as const) // y on the top's own axis, as everywhere
    return { pts, shade: 0.5 + 0.5 * t ** 0.75 }
  })
  const d3 = (p: readonly number[], q: readonly number[]) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])
  const round = walls.map(({ pts }) => {
    const s = [0]
    for (let j = 1; j <= M; j++) s.push(s[j - 1] + d3(pts[j - 1], pts[j % M]))
    return s
  })
  const u = round[0].map((_, j) => round.reduce((sum, s) => sum + s[j], 0) / round.length) // the same for every ring: no shear
  let up = new Array(M + 1).fill(0)
  walls.forEach(({ pts, shade }, r) => {
    if (r) up = up.map((v, j) => v + d3(walls[r - 1].pts[j % M], pts[j % M]))
    rings.push(pos.length / 3)
    for (let j = 0; j <= M; j++) {
      pos.push(...pts[j % M])
      col.push(shade, shade, shade)
      uv.push(u[j] * UVS, up[j] * UVS)
    }
  })
  // the top, from the same edge (again: the grain lies flat on it, from above) inward by even insets so wide keys get an
  // even bevel
  const flatRing = (wid: number, dep: number, rad: number, z0?: number) => {
    rings.push(pos.length / 3)
    const pts = ring(wid, dep, rad, N, EX)
    for (let j = 0; j <= M; j++) {
      const [x, z] = pts[j % M]
      const zl = z0 ?? z // on the top's own axis
      pos.push(x, top.y(x, zl), zl - TOP_BACK)
      col.push(1, 1, 1)
      uv.push(x * UVS, zl * UVS)
    }
  }
  const edgeAgain = rings.length
  flatRing(top.tw, top.td, TOP_R)
  const firstTop = pos.length / 3
  const m = Math.min(top.tw, top.td) / 2
  for (const f of [0.09, 0.32, 0.62, 0.9]) flatRing(top.tw - 2 * f * m, top.td - 2 * f * m, TOP_R - f * m)
  // close along a spine, not to a point: every edge then runs front-to-back, where the dish is flat
  flatRing(top.tw - 1.8 * m, top.td - 1.8 * m, TOP_R - 0.9 * m, 0)
  for (let r = 0; r < rings.length - 1; r++) {
    if (r + 1 === edgeAgain) continue // the top's edge twice over: nothing between
    const a0 = rings[r]
    const b0 = rings[r + 1]
    for (let j = 0; j < M; j++) {
      const a = a0 + j, b = a0 + j + 1, c = b0 + j + 1, d = b0 + j
      idx.push(a, d, b, b, d, c)
    }
  }
  const end = pos.length / 3
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  g.setIndex(idx)
  // normals by position, not by vertex: a point that is there twice (where the grain wraps, and the top's edge) shades
  // as one, from every face around it
  const at = (i: number) => `${pos[i * 3].toFixed(5)},${pos[i * 3 + 1].toFixed(5)},${pos[i * 3 + 2].toFixed(5)}`
  const sums = new Map<string, THREE.Vector3>()
  const v = [0, 1, 2].map(() => new THREE.Vector3())
  for (let i = 0; i < idx.length; i += 3) {
    v.forEach((p, k) => p.fromArray(pos, idx[i + k] * 3))
    const n = v[2].clone().sub(v[1]).cross(v[0].clone().sub(v[1])) // as three.js does: its length weighs it by area
    for (let k = 0; k < 3; k++) {
      const key = at(idx[i + k])
      const sum = sums.get(key)
      if (sum) sum.add(n)
      else sums.set(key, n.clone())
    }
  }
  const normals = new Float32Array(pos.length)
  for (let i = 0; i < end; i++) sums.get(at(i))?.clone().normalize().toArray(normals, i * 3)
  g.setAttribute('normal', new THREE.BufferAttribute(normals, 3))
  const nrm = g.attributes.normal
  for (let i = firstTop; i < end; i++) {
    const [nx, ny, nz] = top.normal(pos[i * 3])
    nrm.setXYZ(i, nx, ny, nz)
  }
  geoCache.set(key, g)
  return g
}

export function isoGeometry(): THREE.BufferGeometry {
  const hit = geoCache.get('iso')
  if (hit) return hit
  // L-shaped ISO enter, origin at the centre of its 1.5 x 2 bounding box
  const s = new THREE.Shape()
  const i = GAP / 2 + 0.1
  const pts: [number, number][] = [[-0.75 + i, 1 - i], [0.75 - i, 1 - i], [0.75 - i, -1 + i], [-0.5 + i, -1 + i], [-0.5 + i, 0 + i], [-0.75 + i, 0 + i]]
  s.moveTo(pts[0][0], pts[0][1])
  for (const [x, y] of pts.slice(1)) s.lineTo(x, y)
  s.closePath()
  const g = new THREE.ExtrudeGeometry(s, { depth: HEIGHT[2] - 0.12, bevelEnabled: true, bevelThickness: 0.12, bevelSize: 0.1, bevelOffset: 0, bevelSegments: 5 })
  g.rotateX(-Math.PI / 2)
  // same occlusion shading as the lofted caps
  const pos = g.attributes.position
  const col = new Float32Array(pos.count * 3)
  for (let v = 0; v < pos.count; v++) col.fill(0.5 + 0.5 * Math.min(1, Math.max(0, pos.getY(v) / HEIGHT[2])) ** 0.75, v * 3, v * 3 + 3)
  g.setAttribute('color', new THREE.BufferAttribute(col, 3))
  geoCache.set('iso', g)
  return g
}

let grain: THREE.Texture | null = null
/** Fine plastic grain: drives both micro-bumps and roughness variation. */
function grainTexture(): THREE.Texture {
  if (grain) return grain
  const small = document.createElement('canvas')
  small.width = small.height = 128
  const sc = small.getContext('2d')!
  const img = sc.createImageData(128, 128)
  for (let i = 0; i < img.data.length; i += 4) {
    const v = 150 + Math.random() * 105
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v
    img.data[i + 3] = 255
  }
  sc.putImageData(img, 0, 0)
  const c = document.createElement('canvas')
  c.width = c.height = 256
  const ctx = c.getContext('2d')!
  ctx.imageSmoothingEnabled = true
  ctx.drawImage(small, 0, 0, 256, 256)
  grain = new THREE.CanvasTexture(c)
  grain.wrapS = grain.wrapT = THREE.RepeatWrapping
  grain.colorSpace = THREE.NoColorSpace
  grain.anisotropy = 8
  return grain
}

// ---------- light ----------
// The light slider is two controls end to end. Up to its middle it is exposure. Past the middle exposure stops
// where it is and a fill takes over: every pixel is scaled by 1 + fill * (1 - v)^2, v being its brightest channel.
// Darks and mids come up, a white barely moves (and can never pass 1), black stays black, hue and saturation hold.
const KNEE = 1.25 // the exposure the middle of the slider gives, and the most there is
const DIM = 0.5 // the exposure at the bottom of the slider
const FILL = 1.8 // the fill at the top: mid grey comes up about a stop
// three has one tone-mapping uniform, so it carries both: up to KNEE it is the exposure, anything over is the fill
THREE.ShaderChunk.tonemapping_pars_fragment = THREE.ShaderChunk.tonemapping_pars_fragment.replace(
  /vec3 CustomToneMapping\( vec3 color \) \{[^}]*\}/,
  `vec3 CustomToneMapping( vec3 color ) {
	float e = min( toneMappingExposure, ${KNEE.toFixed(3)} );
	float fill = max( toneMappingExposure - ${KNEE.toFixed(3)}, 0.0 ) * ${FILL.toFixed(3)};
	// Area uses the published camera's highlight shoulder before ACES.
    #if defined( SHADOWMAP_TYPE_BASIC ) || defined( AREA_FOCUS )
      e *= .9894 / ${KNEE.toFixed(3)};
      float excess = max(0.,e*max(color.r,max(color.g,color.b))-.31);
      float shoulder = 1.+.82*excess*excess/(excess+.46);
      color = ACESFilmicToneMapping(color*(e/toneMappingExposure)*inversesqrt(shoulder));
    #else
      color = NeutralToneMapping( color * ( e / toneMappingExposure ) );
    #endif
	float v = clamp( max( color.r, max( color.g, color.b ) ), 0.0, 1.0 );
	return color * ( 1.0 + fill * ( 1.0 - v ) * ( 1.0 - v ) );
}`,
)
/** Slider position (0 to 100, 50 in the middle) to the value the tone mapper reads. */
const lightUniform = (light: number) => (light <= 50 ? DIM + (KNEE - DIM) * (light / 50) : KNEE + (light - 50) / 50)

// Nothing in the scene glows. A lighting is an environment map that every material is lit and reflected by: a
// picture of a whole room, lamps included. "Softbox" is drawn here, a sphere for the ambient level and a few bright
// panels, baked on first use. "Octabox" is a photograph of a real photo studio (an HDR panorama from Poly Haven, CC0,
// in client/public/lighting/), halved to 512 by 256, which is plenty for lighting, and turned so that its main
// lamp stands behind and to the left of the board like Softbox's. It is fetched when first chosen.
// One directional light is added on top, only because an environment map cannot cast shadows.
export type LightingId = 'area' | 'studio' | 'octabox'
export const LIGHTINGS: { id: LightingId; name: string }[] = [
  { id: 'area', name: 'Area' },
  { id: 'studio', name: 'Softbox' },
  { id: 'octabox', name: 'Octabox' },
]
type RGB = [number, number, number]
type Rig = {
  /** a photographed studio, by file name; or the drawn one: */
  hdr?: string
  room?: RGB // radiance of everything that is not a panel
  panels?: { size: [number, number]; at: [number, number, number]; glow: RGB; turn?: number }[] // each one faces the board
  /**
   * Lamps that light the board themselves, with the room turned down to little more than what the metal reflects.
   * They and the room panels are given in camera coordinates (x right, y up, z toward the viewer).
   */
  lamps?: {
    key: Lamp
    fill: Lamp
    rim: Lamp
    amber: Lamp
    sky: { color: string; ground: string; power: number }
    /** a card between the key and the board: the key fades out across it. Direction on the picture, where, how gradually */
    flag: [number, number, number, number]
    /** how wide the shadows' edges open with the distance to what casts them */
    soft: number
    /** every lamp and the room times this: the extra fill compensates for the flatter subject */
    gain: number
  }
  /** how strongly the environment lights the scene: the photographs are several times brighter than the drawn room */
  env: number
  /**
   * The shadow-casting light. `from` is where it stands, measured from the board's centre: across as a share of the
   * board's width, then up and back in units. `aim` instead gives a bearing and a height in degrees (0 is the board's
   * right, -90 straight behind it), for the photographs, whose lamp is where it was in the room.
   */
  key: { color: string; power: number; from?: [number, number, number]; aim?: [number, number] }
}
type Lamps = { key: THREE.RectAreaLight; fill: THREE.RectAreaLight; rim: THREE.RectAreaLight; amber: THREE.RectAreaLight; sky: THREE.HemisphereLight }
type Lamp = { color: string; size: [number, number]; at: [number, number, number]; turn: number; power: number }
const grey = (v: number): RGB => [v, v, v]
const glow = (power: number, tint: RGB = [1, 0.993, 0.988]): RGB => [tint[0] * power, tint[1] * power, tint[2] * power]
const KEY_BEARING = -132 // where the photographs' main lamp is turned to, and Softbox's key stands
const RIGS: Record<LightingId, Rig> = {
  // a dark room, a big overhead softbox, strip lights front and sides
  studio: {
    room: [0.14, 0.14, 0.15],
    panels: [
      { size: [10, 7], at: [0, 9, -3], glow: grey(1.6) }, // overhead softbox, a little behind the board
      { size: [16, 3], at: [0, 3, 11], glow: grey(2.4) }, // low front strip: catches the front faces of the caps
      { size: [2.5, 9], at: [-12, 4, 2], glow: grey(1.8) }, // left edge light
      { size: [2.5, 9], at: [12, 5, -2], glow: grey(0.8) }, // right fill
    ],
    env: 1,
    key: { color: '#ffffff', power: 1.4, from: [-0.35, 16, -7] },
  },
  // a dark studio with one bare lamp high behind and a large octabox filling from the front right: more contrast
  // (studio_small_03). The room is turned up far enough for the metal body, which shows mostly what it reflects, to stay pale
  octabox: { hdr: 'octabox', env: 0.3, key: { color: '#ffffff', power: 0.62, aim: [KEY_BEARING, 44] } },
  // Eleveight's published Rim scene (y3 / scene-data), in picture coordinates.
  // The warm strip and cool rim are behind the subject on the left.
  // Reduce amber (17.5) and raise the fill (0.342) and room (0.172) for legible plastic caps.
  area: {
    room: [0.094, 0.096, 0.105],
    panels: [
      { size: [1.7, 7], at: [4, 1.3, 4], glow: glow(3.8, [0.923, 0.951, 1]), turn: 0.27 },
      { size: [6, 1.6], at: [-2, -5.7, 4], glow: glow(2.4, [0.95, 0.961, 1]), turn: 0.19 },
      { size: [10, 3.2], at: [0, 5, -4], glow: glow(4.5) },
      { size: [2.2, 10], at: [-6, 0, -1.7], glow: glow(2.8) },
      { size: [5, 3.4], at: [5, -3, -5], glow: glow(1.6) },
      { size: [2.7, 6.4], at: [-1.9, 1, 7.9], glow: glow(1.65, [0.986, 0.993, 1]), turn: -0.61 },
      { size: [0.36, 5.8], at: [2.35, -1, 8], glow: glow(1.5, [1, 0.986, 0.976]), turn: -0.62 },
      { size: [1.2, 2.6], at: [0.22, -0.3, 7], glow: glow(0.035, [1, 1, 1]), turn: -0.61 },
    ],
    env: 0.32,
    key: { color: '#fffaf7', power: 0.196 },
    lamps: {
      key: { color: '#fff9f4', size: [4675, 3112], at: [4593, 998, -976], turn: 0.18, power: 4.873 },
      fill: { color: '#eaf0ff', size: [3080, 4200], at: [-3514, -720, 1573], turn: -0.18, power: 1.1 },
      rim: { color: '#e4eeff', size: [680, 3600], at: [-3375, 1560, -2060], turn: 0, power: 8.449 },
      amber: { color: '#ff620d', size: [550, 4560], at: [-2590, -920, -3950], turn: 0.57, power: 3.6 },
      sky: { color: '#fafaff', ground: '#bec1cc', power: 0.0204 },
      flag: [-0.694485, 0.76, -676, 456.86],
      soft: 1.27,
      gain: 1.37,
    },
  },
}

const RIG_WIDTH = 2110 // width of the reference chassis in its lighting coordinates
RectAreaLightUniformsLib.init()

function environment(renderer: THREE.WebGLRenderer, rig: Rig): THREE.Texture {
  const s = new THREE.Scene()
  const room = new THREE.Group()
  s.add(room)
  room.add(new THREE.Mesh(new THREE.SphereGeometry(60, 32, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color(...(rig.room ?? grey(0.14))), side: THREE.BackSide })))
  for (const p of rig.panels ?? []) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(...p.size), new THREE.MeshBasicMaterial({ color: new THREE.Color(...p.glow), side: THREE.DoubleSide }))
    m.position.set(...p.at)
    m.lookAt(0, 0, 0)
    if (p.turn) m.rotateZ(p.turn)
    room.add(m)
  }
  const pmrem = new THREE.PMREMGenerator(renderer)
  const tex = pmrem.fromScene(s, rig.lamps ? 0 : 0.03).texture
  pmrem.dispose()
  s.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (mesh.isMesh) {
      mesh.geometry.dispose()
      ;(mesh.material as THREE.Material).dispose()
    }
  })
  return tex
}

const texCache = new Map<string, THREE.Texture>()

/** A legend in white: its material tints it, so a legend can change colour without being drawn again. */
function legendTexture(label: string, tw: number, td: number, keyId: string, style: LegendStyle): THREE.Texture {
  const key = style === 'plain' ? `${label}|${tw.toFixed(2)}|${td.toFixed(2)}` : `${style}|${keyId}|${tw.toFixed(2)}|${td.toFixed(2)}`
  const hit = texCache.get(key)
  if (hit) return hit
  const PX = 220
  const c = document.createElement('canvas')
  c.width = Math.round(tw * PX)
  c.height = Math.round(td * PX)
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.textBaseline = 'alphabetic'
  const font = (size: number, weight: number) => (ctx.font = `${weight} ${Math.round(size * PX)}px "Helvetica Neue", Helvetica, Arial, sans-serif`)
  const x = 0.07 * PX
  const lines = label.split('\n')
  if (style !== 'plain') {
    // the face here is the cap's whole top, which runs a little deeper than the flat drawing's: the legend keeps its
    // proportions to it
    for (const l of legendLines(keyId, style, tw, td)) {
      ctx.font = `${l.weight} ${Math.round(l.size * PX)}px ${l.family}`
      ctx.textAlign = l.anchor === 'middle' ? 'center' : l.anchor === 'end' ? 'right' : 'left'
      ctx.fillText(l.text, l.x * PX, l.y * PX)
    }
  } else if (lines.length === 2) {
    font(0.2, 600)
    ctx.fillText(lines[0], x, 0.27 * PX)
    ctx.fillText(lines[1], x, 0.56 * PX)
  } else if (lines[0].length === 1) {
    font(0.33, 700)
    ctx.fillText(lines[0], x, 0.38 * PX)
  } else {
    let size = 0.18
    font(size, 500)
    const max = c.width - 2 * x
    const wpx = ctx.measureText(lines[0]).width
    if (wpx > max) font((size *= max / wpx), 500)
    ctx.fillText(lines[0], x, 0.27 * PX)
  }
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  texCache.set(key, t)
  if (texCache.size > 1500) texCache.delete(texCache.keys().next().value!)
  return t
}

function legendMesh(label: string, top: Top, keyId: string, style: LegendStyle): THREE.Mesh {
  const g = new THREE.PlaneGeometry(top.tw, top.td, 8, 2)
  g.rotateX(-Math.PI / 2)
  const pos = g.attributes.position
  for (let i = 0; i < pos.count; i++) pos.setY(i, top.y(pos.getX(i), pos.getZ(i)) + 0.004)
  g.translate(0, 0, -TOP_BACK)
  g.computeVertexNormals()
  const m = new THREE.MeshStandardMaterial({ map: legendTexture(label, top.tw, top.td, keyId, style), transparent: true, roughness: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 })
  return new THREE.Mesh(g, m)
}

function buildBoard(area: AreaLighting, kit: KitState, layoutId: string, legends: boolean): THREE.Group {
  const layout = LAYOUT_BY_ID[layoutId] ?? LAYOUT_BY_ID.tkl
  const style = kit.legendStyle ?? 'plain'
  const group = new THREE.Group()
  // materials belong to a colour of the kit, not to a hex: changing what the colour is only repaints them (recolour)
  const mats = new Map<string, THREE.MeshStandardMaterial>()
  const mat = (id: string) => {
    let m = mats.get(id)
    if (!m) mats.set(id, (m = new THREE.MeshStandardMaterial({ roughness: 0.62, roughnessMap: grainTexture(), bumpMap: grainTexture(), bumpScale: 0.0012, metalness: 0, vertexColors: true })))
    return m
  }
  const bars = new Map<string, THREE.MeshStandardMaterial>()
  const barMat = (id: string) => {
    let m = bars.get(id)
    if (!m) bars.set(id, (m = new THREE.MeshStandardMaterial({ roughness: 0.62, metalness: 0 })))
    return m
  }
  const printed: [string, THREE.MeshStandardMaterial][] = [] // every legend, with the colour it belongs to
  const legendOn = (id: string, label: string, top: Top, keyId: string) => {
    const lm = legendMesh(label, top, keyId, style)
    printed.push([id, lm.material as THREE.MeshStandardMaterial])
    return lm
  }
  for (const key of layout.keys) {
    const def = KEYS[key.id]
    const c = colorOf(kit, key.id)
    const [cx, cz] = rotatePoint(key.x + key.w / 2, key.y + key.h / 2, key.r, key.rx, key.ry)
    const holder = new THREE.Group()
    holder.position.set(cx, CAP_Y, cz)
    holder.rotation.y = (-key.r * Math.PI) / 180
    const space = def.kind === 'space'
    const mesh = new THREE.Mesh(def.shape === 'iso' ? isoGeometry() : capGeometry(key.w, key.h, key.p, space), mat(c.id))
    mesh.castShadow = true
    mesh.receiveShadow = true
    holder.add(mesh)
    if (legends && c.showLegend && def.label) {
      if (def.shape === 'iso') {
        const flat: Top = { tw: 1.1, td: 0.7, y: () => HEIGHT[2], normal: () => [0, 1, 0] }
        const lm = legendOn(c.id, def.label, flat, key.id)
        lm.position.set(0.05, 0, -0.5)
        holder.add(lm)
      } else holder.add(legendOn(c.id, def.label, topOf(key.w, key.h, key.p, space), key.id))
    }
    if (HOMING.has(key.id)) {
      // homing bar: a rounded ridge half sunk into the top face, toward the front
      const top = topOf(key.w, key.h, key.p, space)
      const z = top.td / 2 - 0.1 // on the top face's own axis, which sits TOP_BACK behind the cap's centre
      const bar = new THREE.Mesh(new THREE.CapsuleGeometry(0.02, 0.16, 6, 12), barMat(c.id))
      bar.rotation.z = Math.PI / 2
      bar.position.set(0, top.y(0, z) + 0.004, z - TOP_BACK)
      bar.castShadow = true
      holder.add(bar)
    }
    group.add(holder)
  }
  const W = layout.width, D = layout.height
  const split = layout.cases
  const caseMat = new THREE.MeshStandardMaterial({ roughness: 0.36, metalness: 0.45 })
  const plateMat = new THREE.MeshStandardMaterial({ roughness: 0.75 })
  // a split's plates are cut from circuit-board sheet or acrylic, not machined from metal: in the kit's colour, but
  // matt and with nothing of a mirror about them, so they take light and shadow the way the caps do
  const sheetMat = new THREE.MeshStandardMaterial({ roughness: 0.62, metalness: 0 })
  const solid = (g: THREE.BufferGeometry, m: THREE.Material, casts = true) => {
    const mesh = new THREE.Mesh(g, m)
    mesh.castShadow = casts
    mesh.receiveShadow = true
    group.add(mesh)
  }
  // a split lies flat on its bottom plate; any other board is a wedge that sits on the floor with its top tilted
  const tilt = split ? 0 : TYPING_ANGLE
  const py = split ? FLOOR_Y + 0.003 - STACK.bottom : FLOOR_Y - (CASE_TOP - CASE_FRONT) * Math.cos(TYPING_ANGLE) + (D + CASE_M) * Math.sin(TYPING_ANGLE)
  // local height at which the tilted body meets the level floor
  const bottomAt = (z: number) => (FLOOR_Y + 0.003 - py + z * Math.sin(TYPING_ANGLE)) / Math.cos(TYPING_ANGLE)
  const knobFrom = split ? STACK.pcbTop + 13.5 * MM : CASE_TOP // a knob sits on its encoder's shaft, or on the deck
  if (split) {
    const parts = layout.parts!
    // the two plates in the board's colour, the circuit board dark between them, and the switches the caps stand on
    split.forEach((_, i) => {
      const edge = parts.unders[i]
      solid(slab(edge, STACK.bottom, STACK.bottomTop), sheetMat)
      solid(slab(edge, STACK.pcbBottom, STACK.pcbTop), plateMat)
      solid(slab(parts.plates[i], STACK.plateBottom, STACK.plateTop), sheetMat)
    })
    // what sits on the boards: the makers' own models of each part, where their files put it
    const real = partSet()
    if (real) {
      const on = new Fitted(), T = STACK.pcbTop
      for (const k of layout.keys) {
        const [cx, cz] = rotatePoint(k.x + k.w / 2, k.y + k.h / 2, k.r, k.rx, k.ry)
        on.add(real.switch, cx, T, cz, k.r)
      }
      for (const k of layout.knobs ?? []) on.add(real.encoder, k.x, T, k.y)
      // a controller is soldered with its parts facing the board, on headers 2.5 mm tall
      for (const c of parts.controllers) on.add(real.promicro, c.x, T + 2.5 * MM, c.y, 0, true)
      const sockets: number[] = []
      for (const d of parts.screens) {
        // over a controller the display stands in a socket, which lifts it clear
        const lift = d.low ? 0 : 3.5
        on.add(real.oled, d.x, T + lift * MM, d.y)
        if (lift) prism(sockets, d.x, d.y, 0, [[T, 5.1 * MM, 1.25 * MM], [T + lift * MM, 5.1 * MM, 1.25 * MM]], true)
      }
      parts.jacks.forEach((j, i) => {
        // the model's body runs back from its mouth. It sits where the circuit board really ends: its sleeve stands
        // out past the edge, its body and its pins do not
        const turn = (-Math.atan2(-j.dx, -j.dy) * 180) / Math.PI
        const inside: Pt = [j.x + j.dx * 0.5, j.y + j.dy * 0.5]
        const out = reach(parts.unders[i % parts.unders.length], inside, -j.dx, -j.dy)
        const back = Number.isFinite(out) ? 0.5 - out + 4.5 * MM : 4.5 * MM
        on.add(real.trrs, j.x + j.dx * back, j.under ? STACK.pcbBottom : T, j.y + j.dy * back, turn, j.under)
      })
      for (const [x, z] of parts.plugs) on.add(real.usbc, x, STACK.pcbBottom, z + 2.9 * MM, 0, true)
      for (const [x, z] of parts.resets) on.add(real.reset, x, T, z, 90)
      // the screws that hold the plates to their spacers, from above and from below
      for (const [x, z] of parts.posts) {
        on.add(real.screw, x, STACK.plateTop, z)
        on.add(real.screw, x, STACK.bottom, z, 0, true)
      }
      const finishes: Record<Finish, THREE.MeshStandardMaterial> = {
        plastic: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62 }),
        metal: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.34, metalness: 0.9 }),
        glass: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.1 }),
      }
      for (const finish of Object.keys(finishes) as Finish[]) {
        const g = on.geometry(finish)
        if (g) solid(g, finishes[finish])
      }
      if (sockets.length) solid(loose(sockets), new THREE.MeshStandardMaterial({ color: '#17181b', roughness: 0.7 }))
    }
    // what holds the plates apart: a brass spacer at each hole
    const brass = new THREE.MeshStandardMaterial({ color: '#b3925a', roughness: 0.38, metalness: 1 })
    for (const [x, z] of parts.posts) solid(new THREE.CylinderGeometry(1.6 * MM, 1.6 * MM, STACK.plateBottom - STACK.bottomTop, 20).translate(x, (STACK.plateBottom + STACK.bottomTop) / 2, z), brass)
  } else {
    // case: a wedge-shaped body, with the keys in a well on its tilted top
    for (const g of caseGeometries(W, D, bottomAt, layout.keys)) solid(g, caseMat)
    for (const g of baseGeometries(W, D, bottomAt)) solid(g, caseMat, false)
    group.add(...portParts(W))
    // plate: closes the well just under the caps, so nothing shows through between or beneath them
    solid(new THREE.BoxGeometry(W + 2 * WELL + 0.02, 0.2, D + 2 * WELL + 0.02).translate(W / 2, PLATE_TOP - 0.1, D / 2), plateMat, false)
  }
  // rotary knobs, in the case's own metal
  for (const k of layout.knobs ?? []) {
    const knob = new THREE.Mesh(new THREE.CylinderGeometry(k.r * 0.95, k.r, 0.5, 48), caseMat)
    knob.position.set(k.x, knobFrom + 0.25, k.y)
    knob.castShadow = knob.receiveShadow = true
    group.add(knob)
  }
  // shadow core: an unseen block inside the body that only casts. Shadows are cast by the faces looking away from
  // the light, so without it the caster next to the floor is the outer wall itself, and the shadow test fails in a
  // thin line where the two meet. The core's faces sit well inside, which leaves no such line.
  const coreIn = 0.12, coreDepth = 2.5
  const cores: THREE.BufferGeometry[] = split
    ? split.map((c) => new THREE.ExtrudeGeometry(flat(insetOutline(c, PLATE_EDGE + coreIn)), { depth: coreDepth, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, STACK.bottomTop - coreDepth, 0))
    : [new THREE.BoxGeometry(W + 2 * (CASE_M - coreIn), coreDepth, D + 2 * (CASE_M - coreIn)).translate(W / 2, -coreDepth / 2, D / 2)]
  const unseen = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false })
  if (split) cores.push(underCaps(layout.keys))
  for (const g of cores) {
    const core = new THREE.Mesh(g, unseen)
    core.castShadow = true
    group.add(core)
  }
  group.rotation.x = tilt
  group.position.y = py
  group.userData.size = [W, D]
  const recolour = (k: KitState) => {
    area.paint(layout, k)
    for (const c of k.colors) {
      mats.get(c.id)?.color.set(c.hex)
      bars.get(c.id)?.color.set(c.hex)
    }
    const ink = new Map(k.colors.map((c) => [c.id, c.legend]))
    for (const [id, m] of printed) m.color.set(ink.get(id) ?? '#ffffff')
    const body = k.caseColor || '#d9d5cc'
    caseMat.color.set(body)
    sheetMat.color.set(body)
    plateMat.color.set(shade(body, -0.86))
  }
  recolour(kit)
  area.bind(group, caseMat)
  group.userData.recolour = recolour
  return group
}

type Pt = [number, number]

/** How far it is from a point to an outline, going the way of (dx, dz). */
function reach(outline: Pt[], [x, z]: Pt, dx: number, dz: number): number {
  let near = Infinity
  outline.forEach(([ax, az], i) => {
    const [bx, bz] = outline[(i + 1) % outline.length]
    const ex = bx - ax, ez = bz - az, cross = dx * ez - dz * ex
    if (Math.abs(cross) < 1e-9) return
    const t = ((ax - x) * ez - (az - z) * ex) / cross, u = ((ax - x) * dz - (az - z) * dx) / cross
    if (t > 0 && u >= 0 && u <= 1) near = Math.min(near, t)
  })
  return near
}

/** An outline laid on the deck as a shape: shape y is -z, so it faces up once turned flat. */
const flat = (r: Pt[]) => new THREE.Shape(r.map(([x, z]) => new THREE.Vector2(x, -z)))

/**
 * A flat sheet with the given outline, from height y0 up to y1. Its edges are left square, as a cut sheet's are: the
 * makers' outlines turn their corners in steps far smaller than any easing, which folds an eased edge into spikes.
 */
function slab(outline: Pt[], y0: number, y1: number): THREE.BufferGeometry {
  return new THREE.ExtrudeGeometry(flat(outline), { depth: y1 - y0, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, y0, 0)
}

/**
 * Adds an upright block to `pos` as loose triangles: rings of [height, half width, half depth] around (cx, cz), turned
 * like the key that stands there, joined ring to ring. A side looks away from the block's centre; a step between two
 * rings at one height looks up where the block narrows and down where it widens. `ends` closes its bottom and top.
 */
function prism(pos: number[], cx: number, cz: number, turn: number, rings: [number, number, number][], ends = false) {
  const at = ([, hw, hd]: [number, number, number]) => ([[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]] as Pt[]).map(([dx, dz]) => rotatePoint(cx + dx, cz + dz, turn, cx, cz))
  const face = (quad: number[][], want: number[]) => {
    const u = quad[1].map((v, n) => v - quad[0][n]), w = quad[3].map((v, n) => v - quad[0][n])
    const normal = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]
    const [a, b, c, d] = normal[0] * want[0] + normal[1] * want[1] + normal[2] * want[2] > 0 ? quad : [quad[3], quad[2], quad[1], quad[0]]
    pos.push(...a, ...b, ...c, ...a, ...c, ...d)
  }
  for (let r = 0; r < rings.length - 1; r++) {
    const lo = at(rings[r]), hi = at(rings[r + 1]), y0 = rings[r][0], y1 = rings[r + 1][0]
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4
      const quad = [[lo[i][0], y0, lo[i][1]], [hi[i][0], y1, hi[i][1]], [hi[j][0], y1, hi[j][1]], [lo[j][0], y0, lo[j][1]]]
      face(quad, y0 === y1 ? [0, rings[r + 1][1] < rings[r][1] ? 1 : -1, 0] : [(quad[0][0] + quad[3][0]) / 2 - cx, 0, (quad[0][2] + quad[3][2]) / 2 - cz])
    }
  }
  if (ends)
    for (const [ring, up] of [[rings[0], -1], [rings[rings.length - 1], 1]] as const) face(at(ring).map(([x, z]) => [x, ring[0], z]), [0, up, 0])
}

const loose = (pos: number[]) => {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.computeVertexNormals()
  return g
}

/**
 * What stops the light under the caps of a board with no well: under each one a closed shape that only casts, widening
 * out just above its switch's lip to the cap's own footprint and up into the cap. Without it the light slips under
 * the caps: it lights patches of plate between the switches and lands beyond the caps as bands of shadow with
 * nothing above them. Its foot is inside the switch's lip and nothing of it touches the plate: where a caster meets
 * the surface it shades, the shadow test leaves a hairline, and here that line falls inside the switch.
 */
function underCaps(keys: PlacedKey[]): THREE.BufferGeometry {
  const pos: number[] = []
  for (const k of keys) {
    const [cx, cz] = rotatePoint(k.x + k.w / 2, k.y + k.h / 2, k.r, k.rx, k.ry)
    // a hair wider than the cap and a little way up into it. A cap is an open shell, and only its walls that face
    // away from the light cast: drawn any narrower, this leaves a lit sliver between its own shadow and theirs
    const hw = (k.w - GAP) / 2 + 0.01, hd = (k.h - GAP) / 2 + 0.01
    const stem = STACK.plateTop + 0.5 * MM, over = STACK.plateTop + 1.3 * MM // the lip is 1 mm thick
    prism(pos, cx, cz, k.r, [[stem, 7.3 * MM, 7.3 * MM], [over, 7.3 * MM, 7.3 * MM], [over, hw, hd], [CAP_Y + 0.03, hw, hd]], true)
  }
  return loose(pos)
}

/**
 * The wells cut into the top deck: the key footprints, each grown by the clearance, merged into as few outlines as
 * there are blocks of keys. Each well is its outline followed by any islands of deck left standing inside it.
 */
export function wellOutlines(keys: PlacedKey[]): Pt[][][] {
  const rects = keys.map((k) => {
    const x0 = k.x - WELL, x1 = k.x + k.w + WELL, z0 = k.y - WELL, z1 = k.y + k.h + WELL
    const ring = ([[x0, z0], [x1, z0], [x1, z1], [x0, z1], [x0, z0]] as Pt[]).map(([x, z]) => rotatePoint(x, z, k.r, k.rx, k.ry) as Pt)
    return [ring]
  })
  if (!rects.length) return []
  // merged rings come back closed; drop the repeated last point. Slivers of deck between angled blocks are not
  // worth standing up: a well keeps only islands big enough to read as case
  return polygonClipping
    .union(rects[0], ...rects.slice(1))
    .map((poly) => poly.map((ring) => tidy(ring.slice(0, -1) as Pt[])))
    .map(([outer, ...islands]) => [outer, ...islands.filter((r) => Math.abs(area(r)) > 0.2)])
}

/** Outer shell, the wells' inner walls, top deck (with a well cut out around each block of keys), and the back wall's flat with the port's cutout and its walls. Local to the board group. */
export { fitShadow }

export function caseGeometries(W: number, D: number, bottomAt: (z: number) => number, keys: PlacedKey[]): THREE.BufferGeometry[] {
  const all = wellOutlines(keys)
  const N = 8
  const outline = (inset: number) => ring(W + 2 * CASE_M - 2 * inset, D + 2 * CASE_M - 2 * inset, CASE_R - inset, N, 0).map(([x, z]) => [x + W / 2, z + D / 2] as Pt)
  const [shell, walls, deck] = bodyGeometries(outline, all, bottomAt)

  // The back wall's flat (one quad of the shell, between its two back corners) is taken out and put back as a panel
  // with the port cut out of it. The shell keeps the normals it had with the quad in place, so the corners shade as before.
  const M = outline(0).length
  const backEdge = 3 * (N + 1) - 1 // the last point of the back-left corner; the next one starts the back-right corner
  const idx = Array.from(shell.index!.array)
  idx.splice((M + backEdge) * 6, 6)
  shell.setIndex(idx)
  const zb = -CASE_M
  const panel = new THREE.Shape([[CASE_R - CASE_M, bottomAt(zb) + 0.05], [W + CASE_M - CASE_R, bottomAt(zb) + 0.05], [W + CASE_M - CASE_R, CASE_TOP - BEV], [CASE_R - CASE_M, CASE_TOP - BEV]].map(([x, y]) => new THREE.Vector2(-x, y)))
  panel.holes.push(new THREE.Path(pill(PORT.w, PORT.h).map(([x, y]) => new THREE.Vector2(-(x + W / 2), y + PORT.y))))
  const back = new THREE.ShapeGeometry(panel)
  back.rotateY(Math.PI) // drawn mirrored facing +z, so that turned around it faces out of the back
  back.translate(0, 0, zb)
  return [shell, walls, deck, back, portWalls(W)]
}

/** The underside of each body: flat, where it would meet a floor, facing down. Seen once the board is turned over. */
function baseGeometries(W: number, D: number, bottomAt: (z: number) => number): THREE.BufferGeometry[] {
  const edge = 0.035 // the shell's lowest ring
  const outlines = [ring(W + 2 * CASE_M - 2 * edge, D + 2 * CASE_M - 2 * edge, CASE_R - edge, 8, 0).map(([x, z]) => [x + W / 2, z + D / 2] as Pt)]
  return outlines.map((pts) => {
    const g = new THREE.ShapeGeometry(new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, z))))
    g.rotateX(Math.PI / 2) // drawn in x and z facing the viewer; laid flat it faces down
    const pos = g.attributes.position
    for (let i = 0; i < pos.count; i++) pos.setY(i, bottomAt(pos.getZ(i)))
    g.computeVertexNormals()
    return g
  })
}

/** One body: its outer shell, its wells' inner walls and its top deck. `outline` gives its edge moved in by some inset. */
function bodyGeometries(outline: (inset: number) => Pt[], wells: Pt[][][], bottomAt: (z: number) => number): [THREE.BufferGeometry, THREE.BufferGeometry, THREE.BufferGeometry] {

  const loft = (rings: { pts: Pt[]; y: (z: number) => number }[]) => {
    const pos: number[] = []
    const idx: number[] = []
    const M = rings[0].pts.length
    for (const r of rings) for (const [x, z] of r.pts) pos.push(x, r.y(z), z)
    for (let r = 0; r < rings.length - 1; r++)
      for (let j = 0; j < M; j++) {
        const a = r * M + j, b = r * M + ((j + 1) % M), c = (r + 1) * M + ((j + 1) % M), d = (r + 1) * M + j
        idx.push(a, d, b, b, d, c)
      }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.setIndex(idx)
    g.computeVertexNormals()
    return g
  }

  const shell = loft([
    { pts: outline(0.035), y: bottomAt },
    { pts: outline(0), y: (z) => bottomAt(z) + 0.05 },
    { pts: outline(0), y: () => CASE_TOP - BEV },
    { pts: outline(BEV), y: () => CASE_TOP },
  ])

  // well walls: flat-shaded quads from the plate up to the deck, facing into the well
  const wpos: number[] = []
  const y0 = PLATE_TOP - 0.05
  wells.forEach((poly) =>
    poly.forEach((r, ri) => {
      // walked with positive area, a ring's quads face its inside: wanted for a well's outline, not for an island in it
      const pts = area(r) > 0 === (ri === 0) ? r : [...r].reverse()
      pts.forEach(([ax, az], i) => {
        const [bx, bz] = pts[(i + 1) % pts.length]
        wpos.push(ax, y0, az, bx, y0, bz, bx, CASE_TOP, bz, ax, y0, az, bx, CASE_TOP, bz, ax, CASE_TOP, az)
      })
    }),
  )
  const walls = new THREE.BufferGeometry()
  walls.setAttribute('position', new THREE.Float32BufferAttribute(wpos, 3))
  walls.computeVertexNormals()
  walls.setAttribute('recess', new THREE.BufferAttribute(new Float32Array(walls.attributes.position.count).fill(1), 1))

  // deck: everything inside the bevelled outline except the wells, plus any islands. Shape y is -z so it faces up once laid flat.
  const v2 = (r: Pt[]) => r.map(([x, z]) => new THREE.Vector2(x, -z))
  const deckShape = new THREE.Shape(v2(outline(BEV)))
  const shapes = [deckShape]
  for (const [outer, ...islands] of wells) {
    deckShape.holes.push(new THREE.Path(v2(outer)))
    for (const isl of islands) shapes.push(new THREE.Shape(v2(isl)))
  }
  const deck = new THREE.ShapeGeometry(shapes)
  deck.rotateX(-Math.PI / 2)
  deck.translate(0, CASE_TOP, 0)

  return [shell, walls, deck]
}

/** A pill outline centred on the origin, counter-clockwise, in the plane of the back wall. */
function pill(w: number, h: number, n = 12): Pt[] {
  const r = h / 2, c = w / 2 - r
  const pts: Pt[] = []
  for (let i = 0; i <= n; i++) pts.push([c + r * Math.sin((i / n) * Math.PI), -r * Math.cos((i / n) * Math.PI)])
  for (let i = 0; i <= n; i++) pts.push([-c - r * Math.sin((i / n) * Math.PI), r * Math.cos((i / n) * Math.PI)])
  return pts
}

/** The walls of the port's cutout, from the back wall inward, facing into the opening. */
function portWalls(W: number): THREE.BufferGeometry {
  const pts = pill(PORT.w, PORT.h)
  const n = pts.length
  const pos: number[] = []
  const nor: number[] = []
  const idx: number[] = []
  const r = PORT.h / 2, c = PORT.w / 2 - r
  for (const z of [-CASE_M, -CASE_M + PORT.depth])
    for (const [x, y] of pts) {
      pos.push(x + W / 2, y + PORT.y, z)
      // toward the pill's spine: the inside of the opening
      const sx = Math.max(-c, Math.min(c, x))
      const l = Math.hypot(x - sx, y) || 1
      nor.push(-(x - sx) / l, -y / l, 0)
    }
  for (let i = 0; i < n; i++) {
    const a = i, b = (i + 1) % n
    idx.push(a, n + b, b, a, n + a, n + b) // wound to be seen from inside the opening
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  g.setIndex(idx)
  return g
}

/** What sits in the port's cutout: a dark floor, the connector's metal shell and its tongue. They neither cast nor take shadows. */
function portParts(W: number): THREE.Mesh[] {
  const zf = -CASE_M + PORT.depth // the cutout's floor
  const v2 = (w: number, h: number) => pill(w, h).map(([x, y]) => new THREE.Vector2(x, y))
  const floor = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape(v2(PORT.w, PORT.h))), new THREE.MeshStandardMaterial({ color: '#0d0e10', roughness: 0.9, metalness: 0 }))
  floor.rotation.y = Math.PI
  floor.position.set(W / 2, PORT.y, zf)
  const ring = new THREE.Shape(v2(PORT.shellW, PORT.shellH))
  ring.holes.push(new THREE.Path(v2(PORT.shellW - 2 * PORT.wall, PORT.shellH - 2 * PORT.wall)))
  const len = PORT.depth - 0.03 // the shell stops short of the back wall's surface
  const shell = new THREE.Mesh(new THREE.ExtrudeGeometry(ring, { depth: len, bevelEnabled: false, curveSegments: 1 }), new THREE.MeshStandardMaterial({ color: '#c8ccd2', roughness: 0.32, metalness: 1 }))
  shell.position.set(W / 2, PORT.y, zf - len)
  const tongue = new THREE.Mesh(new THREE.BoxGeometry(PORT.shellW - 2 * PORT.wall - 0.1, 0.035, len - 0.02), new THREE.MeshStandardMaterial({ color: '#1a1b1e', roughness: 0.6, metalness: 0 }))
  tongue.position.set(W / 2, PORT.y, zf - (len - 0.02) / 2)
  return [floor, shell, tongue]
}

/** Stands the key light where the lighting's rig puts it for this board, and refits its shadow. */
function aim(c: { light: THREE.DirectionalLight; board?: THREE.Group; rig: Rig; lamps: Lamps; area: AreaLighting; camera: THREE.PerspectiveCamera; scene: THREE.Scene; side: boolean }) {
  if (!c.board) return
  const [W, D] = c.board.userData.size as [number, number]
  const { from, aim: toward } = c.rig.key
  const rig = c.rig.lamps
  if (rig) {
    c.light.shadow.mapSize.set(2560, 2560)
    const k = W / RIG_WIDTH, centre = new THREE.Vector3(W / 2, 0.2, D / 2)
    // Follow the view like the demo's fixed studio. Stop pitching before
    // the grazing key dips below the deck when orbiting directly overhead.
    // For a board on its side, overhead is past its upper end: the angles are taken in the frame it stands in.
    const view = c.camera.quaternion.clone()
    if (c.side) view.premultiply(STOOD)
    const angles = new THREE.Euler().setFromQuaternion(view, 'YXZ')
    angles.x = Math.max(angles.x, -1.03)
    const q = new THREE.Quaternion().setFromEuler(angles)
    if (c.side) q.premultiply(LAID)
    c.scene.environmentRotation.setFromQuaternion(q)
    c.light.shadow.bias = -0.000184
    c.light.shadow.normalBias = k
    for (const name of ['key', 'fill', 'rim', 'amber'] as const) {
      const lamp = c.lamps[name], at = rig[name]
      lamp.position.set(...at.at)
      lamp.quaternion.identity()
      lamp.lookAt(0, 0, 0)
      lamp.rotateZ(at.turn)
      // The lying keyboard presents its tops at a shallower angle than the
      // reference back plate. Lift the key in the image plane to rake across them.
      if (name === 'key') {
        const lift = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), 0.57)
        lamp.position.applyQuaternion(lift)
        lamp.quaternion.premultiply(lift)
      }
      lamp.quaternion.premultiply(q)
      lamp.position.applyQuaternion(q).multiplyScalar(k).add(centre)
      lamp.width = at.size[0] * k
      lamp.height = at.size[1] * k
    }
    c.light.position.copy(c.lamps.key.position)
    c.light.target.position.copy(centre)
    const { width, near, far } = fitShadow(c.light, c.board, true)
    const [fx, fy, fz, fw] = rig.flag
    const x = new THREE.Vector3(1, 0, 0).applyQuaternion(q)
    const y = new THREE.Vector3(0, 1, 0).applyQuaternion(q)
    c.lamps.sky.position.set(0, 1, 0).applyQuaternion(q)
    const n = x.multiplyScalar(fx).addScaledVector(y, fy).divideScalar(k * fw)
    c.area.aim(centre, k, rig.soft, width, far - near, n, -centre.dot(n) - fz / fw)
    return
  }
  // These rooms are fixed to the board. Under one on its side they are turned a quarter with the picture, so the
  // light still comes from its upper left.
  c.scene.environmentRotation.set(0, c.side ? -Math.PI / 2 : 0, 0)
  c.light.shadow.mapSize.set(4096, 4096)
  c.light.shadow.bias = -0.0008
  c.light.shadow.normalBias = 0.015
  if (toward) {
    const a = THREE.MathUtils.degToRad(toward[0]), e = THREE.MathUtils.degToRad(toward[1])
    c.light.position.set(W / 2 + 20 * Math.cos(e) * Math.cos(a), 20 * Math.sin(e), D / 2 + 20 * Math.cos(e) * Math.sin(a))
  } else if (from) c.light.position.set(W / 2 + W * from[0], from[1], D / 2 + from[2])
  c.light.target.position.set(W / 2, 0, D / 2)
  if (c.side) c.light.position.sub(c.light.target.position).applyAxisAngle(UP, -Math.PI / 2).add(c.light.target.position)
  fitShadow(c.light, c.board)
}

/** Fit the light's shadow frustum to the board, so the whole shadow map is spent on it. */
function fitShadow(light: THREE.DirectionalLight, board: THREE.Object3D, square = false) {
  board.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(board)
  box.min.y = Math.max(box.min.y, FLOOR_Y) // nothing under the floor needs a shadow
  box.expandByScalar(0.25)
  const pos = light.position, dir = light.target.position.clone().sub(pos).normalize()
  // the shadow camera's axes: it sits at the light and looks at the target
  const m = new THREE.Matrix4().lookAt(pos, light.target.position, new THREE.Vector3(0, 1, 0))
  const ax = new THREE.Vector3(), ay = new THREE.Vector3(), az = new THREE.Vector3()
  m.extractBasis(ax, ay, az)
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, near = Infinity
  for (const x of [box.min.x, box.max.x])
    for (const y of [box.min.y, box.max.y])
      for (const z of [box.min.z, box.max.z]) {
        const p = new THREE.Vector3(x, y, z).sub(pos)
        x0 = Math.min(x0, p.dot(ax)); x1 = Math.max(x1, p.dot(ax))
        y0 = Math.min(y0, p.dot(ay)); y1 = Math.max(y1, p.dot(ay))
        near = Math.min(near, p.dot(dir))
      }
  // far: where the frustum's corner rays reach the floor, so every shadowed bit of floor is inside it
  let far = 0
  for (const x of [x0, x1])
    for (const y of [y0, y1]) {
      const o = pos.clone().addScaledVector(ax, x).addScaledVector(ay, y)
      far = Math.max(far, (FLOOR_Y - 0.05 - o.y) / dir.y)
    }
  if (square) {
    // one texel then covers as much across as up, which the soft shadow's round disc of samples relies on
    const grow = (x1 - x0 - (y1 - y0)) / 2
    if (grow > 0) { y0 -= grow; y1 += grow } else { x0 += grow; x1 -= grow }
  }
  const cam = light.shadow.camera
  cam.left = x0; cam.right = x1; cam.bottom = y0; cam.top = y1
  cam.near = Math.max(0.1, near - 0.5); cam.far = far + 0.5
  cam.updateProjectionMatrix()
  return { width: x1 - x0, height: y1 - y0, near: cam.near, far: cam.far }
}

const CONTACT_PAD = 0.2 // share of the contact texture left empty around the body, for the falloff

/** The case's footprint, blurred: darkest under the body's edge, gone a little way out. */
function contactTexture(layout?: Layout): THREE.Texture {
  const cv = document.createElement('canvas')
  cv.width = 1024
  cv.height = 512
  const g = cv.getContext('2d')!
  const px = cv.width * CONTACT_PAD, py = cv.height * CONTACT_PAD
  // draw the shape off-canvas and keep only its blurred shadow, which works in every browser
  for (const [blur, alpha] of [[70, 0.55], [26, 0.75]] as const) {
    g.shadowColor = `rgba(0,0,0,${alpha})`
    g.shadowBlur = blur
    g.shadowOffsetX = cv.width * 2
    g.beginPath()
    if (layout?.cases) {
      const kx = (cv.width - 2 * px) / (layout.width + 2 * CASE_M), ky = (cv.height - 2 * py) / (layout.height + 2 * CASE_M)
      for (const c of layout.cases) {
        c.forEach(([x, z], i) => g[i ? 'lineTo' : 'moveTo'](px - cv.width * 2 + (x + CASE_M) * kx, py + (z + CASE_M) * ky))
        g.closePath()
      }
    } else g.roundRect(px - cv.width * 2, py, cv.width - 2 * px, cv.height - 2 * py, 18)
    g.fill()
  }
  const t = new THREE.CanvasTexture(cv)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

const contacts = new Map<string, THREE.Texture>()
/** The contact shadow of a layout: every plain case shares one, a split has its own. */
function contactOf(layoutId: string): THREE.Texture {
  const layout = LAYOUT_BY_ID[layoutId]
  const key = layout?.cases ? layoutId : ''
  let t = contacts.get(key)
  if (!t) contacts.set(key, (t = contactTexture(key ? layout : undefined)))
  return t
}

function disposeBoard(g: THREE.Group) {
  g.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (!mesh.isMesh) return
    const cached = [...geoCache.values()].includes(mesh.geometry)
    if (!cached) mesh.geometry.dispose()
    ;(mesh.material as THREE.Material).dispose()
  })
}

// ---------- focus ----------
// An optional shallow depth of field. A point on the keyboard is in focus and the picture softens away from it, by
// how much nearer or farther things are than that point. Depth is not read from the scene: every pixel is taken to
// lie on the keyboard's own plane, which is all it needs (caps are half a unit tall, the camera thirty away) and keeps
// the scene's antialiasing. The scene is drawn into a buffer, blurred in two passes (a wide ring of taps, then a
// narrow one that fills the gaps between them), and only then tone mapped, so highlights spread like light does.
const FOCUS_Y = 0.5 // the plane of the cap tops, local to the board
const FOCUS_REACH = 4 // how far past the keys the focus point can be dragged
const FOCUS_MAX = 0.035 // the widest blur, as a share of the view's height
const FOCUS_TAPS = 36
// How far from the focus point's distance things stay sharp, as a share of that distance: about a row and a half of keys
// either way from the usual camera. Without it only a hairline is ever in focus and the whole board reads as soft.
const FOCUS_ZONE = 0.025
/** Slider position (0 to 100) to the blur a point infinitely far behind the focus gets, as a share of the view's height. */
const focusPower = (blur: number) => 0.26 * (blur / 100) ** 1.5

function focusMaterial(last: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    defines: { TAPS: FOCUS_TAPS, ...(last ? { LAST: 1 } : {}) },
    uniforms: {
      tMap: { value: null },
      uInv: { value: new THREE.Matrix4() }, // clip space to world
      uCam: { value: new THREE.Vector3() },
      uFwd: { value: new THREE.Vector3() },
      uFocus: { value: new THREE.Vector3() },
      uNormal: { value: new THREE.Vector3() },
      uParallel: { value: false },
      uPower: { value: 0 },
      uAspect: { value: 1 },
      uHeight: { value: 1 }, // of the buffer, in pixels
      uShare: { value: last ? 0.28 : 1 }, // this pass's part of the radius
      uTurn: { value: last ? 1.1 : 0 },
      uBackdrop: { value: new THREE.Color() },
      uSweep: { value: 0 }, // 1: the backdrop is the sweep
      uTint: { value: new THREE.Color() },
    },
    depthTest: false,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D tMap;
      uniform mat4 uInv;
      uniform vec3 uCam, uFwd, uFocus, uNormal, uBackdrop;
      uniform bool uParallel;
      uniform float uPower, uHeight, uShare, uTurn, uSweep;
      varying vec2 vUv;
      ${SWEEP}
      // the blur radius at a point of the picture, as a share of its height
      float radius(vec2 uv) {
        vec4 back = uInv * vec4(uv * 2.0 - 1.0, 1.0, 1.0); // where this pixel's ray leaves the view
        vec3 dir = uParallel ? uFwd : normalize(back.xyz / back.w - uCam);
        vec3 origin = back.xyz / back.w - uCam;
        origin = uParallel ? origin - dot(origin,uFwd)*uFwd : vec3(0.);
        float down = dot(dir, uNormal);
        float t = dot(uFocus - uCam - origin, uNormal) / down;
        // a ray that never meets the keyboard's plane is looking at the far distance
        float z = (down < -1e-4 && (uParallel || t > 0.0)) ? t * dot(dir, uFwd) : 1e6;
        float zf = dot(uFocus - uCam, uFwd);
        return min(${FOCUS_MAX.toFixed(4)}, uPower * max(0.0, abs(1.0 - zf / max(z, 1e-3)) - ${FOCUS_ZONE.toFixed(4)})) * uShare;
      }
      void main() {
        float r = radius(vUv);
        vec4 sum = texture2D(tMap, vUv);
        float n = 1.0;
        if (r * uHeight > 0.5) {
          for (int i = 0; i < TAPS; i++) {
            float a = float(i) * 2.39996323 + uTurn; // the golden angle: an even spiral over the disc
            vec2 off = vec2(cos(a), sin(a)) * r * sqrt((float(i) + 0.5) / float(TAPS));
            sum += texture2D(tMap, vUv + vec2(off.x / uAspect, off.y));
            n += 1.0;
          }
        }
        vec4 c = sum / n;
        #ifdef LAST
          // The buffer holds the scene over nothing (alpha 0 where only the backdrop shows). The scene is tone mapped,
          // the backdrop is not, exactly as when the scene is drawn straight to the screen.
          vec3 lit = c.a > 1e-4 ? c.rgb / c.a : vec3(0.0);
          #if defined( TONE_MAPPING )
            lit = toneMapping(lit);
          #endif
          vec3 back = uSweep > 0.5 ? sRGBTransferEOTF( vec4( sweep( vUv ), 1.0 ) ).rgb : uBackdrop;
          gl_FragColor = vec4(lit * c.a + back * (1.0 - c.a), 1.0);
          #include <colorspace_fragment>
        #else
          gl_FragColor = c;
        #endif
      }`,
  })
}

// ---------- the sweep ----------
// Behind a board that hangs in the air there is no flat colour but a studio sweep in the backdrop's colour: a pool of
// light low on the left that falls away to the upper right, and a little more light where the paper curves forward at
// the bottom. It belongs to the picture, not the scene: it stays put while the board is turned.
const SWEEP = /* glsl */ `
  uniform vec3 uTint; // the backdrop colour, as shown
  uniform float uAspect;
  vec3 sweep( vec2 uv ) {
    vec2 p = vec2(-.3327,-.27334) + (uv-.5)*2.06606*vec2(uAspect,1.);
    float bend = smoothstep( 0.22, 1.98, - p.y );
    vec2 d = ( p + vec2( 1.65, 1.25 - 0.23 * bend ) ) * vec2( 0.21, 0.24 );
    float r = 1.0 + dot( d, d );
    float wash = 1.0 / ( r * r );
    vec3 paper = vec3(.246,.25,.264) + vec3(.285,.286,.293)*(.23225+.69*wash+.12*bend)
               + vec3(.0045,.0015,.0003)*wash;
    vec3 col = paper * uTint;
    // a grain of one step keeps so slow a slope from showing as stripes
    float dither = fract( 52.982 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ) - 0.5;
    return clamp( col + dither / 255.0, 0.0, 1.0 );
  }`
function sweepMesh(): THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      uniforms: { uTint: { value: new THREE.Color() }, uAspect: { value: 1 } },
      vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 1.0, 1.0 ); }`,
      fragmentShader: /* glsl */ `varying vec2 vUv; ${SWEEP} void main() { gl_FragColor = vec4( sweep( vUv ), 1.0 ); }`,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    }),
  )
  m.frustumCulled = false
  m.renderOrder = -1000 // before everything, which then draws over it
  m.visible = false
  return m
}

/** The long edge of a saved 3D shot, in pixels. The view on screen is drawn at a fraction of this. */
const SHOT_EDGE = 4800
export type Shoot = () => Promise<Blob | null>

const UP = new THREE.Vector3(0, 1, 0)
// A board on its side stands on its left edge. Nothing in the scene moves for that: the picture's up is the board's
// right. STOOD turns the scene to how it would be if the board had been stood up instead, LAID turns it back.
const STOOD = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2)
const LAID = STOOD.clone().invert()

/**
 * Holds the picture as it is now over the view, so that what is drawn next can come in under it: the held picture then
 * fades away and the two are seen through each other on the way. Nothing fades to empty. If one is still fading, what
 * is left of it is kept in the new one.
 */
function hold(canvas: HTMLCanvasElement): HTMLCanvasElement | null {
  const el = canvas.parentElement
  if (!el || !canvas.width || !canvas.height) return null
  const held = document.createElement('canvas')
  held.className = 'board3d-held'
  held.width = canvas.width
  held.height = canvas.height
  const g = held.getContext('2d')
  if (!g) return null
  g.drawImage(canvas, 0, 0)
  for (const old of el.querySelectorAll<HTMLCanvasElement>('.board3d-held')) {
    g.globalAlpha = +getComputedStyle(old).opacity
    g.drawImage(old, 0, 0, held.width, held.height)
    old.remove()
  }
  el.appendChild(held)
  void getComputedStyle(held).opacity // it starts whole
  const done = () => held.remove()
  held.addEventListener('transitionend', done)
  setTimeout(done, 700) // in case the fade never runs, as in a window that is not being shown
  return held
}

/** What a board was last framed by: its middle, its size, and how far away the whole of it fits the picture. */
type Fit = { target: THREE.Vector3; dist: number; side: boolean; W: number; D: number }

/**
 * How far from the target, looking from the given side, a camera has to be for all of the board that is drawn to be
 * inside its picture. It holds for the parallel lens too, whose picture is as wide as the camera's is at the target.
 */
function fitDistance(board: THREE.Group, camera: THREE.PerspectiveCamera, target: THREE.Vector3, from: THREE.Vector3): number {
  const box = new THREE.Box3()
  board.updateMatrixWorld(true)
  board.traverse((o) => {
    const m = o as THREE.Mesh
    // what only casts a shadow is not in the picture
    if (m.isMesh && (m.material as THREE.Material).colorWrite !== false) box.expandByObject(m)
  })
  if (box.isEmpty()) return 0
  const fwd = from.clone().negate()
  const right = new THREE.Vector3().crossVectors(fwd, camera.up).normalize()
  const up = new THREE.Vector3().crossVectors(right, fwd)
  const tanV = Math.tan((camera.fov * Math.PI) / 360), tanH = tanV * camera.aspect
  const p = new THREE.Vector3()
  let far = 0
  for (let i = 0; i < 8; i++) {
    p.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(target)
    // a corner nearer than the target needs the camera that much further back
    far = Math.max(far, Math.max(Math.abs(p.dot(right)) / tanH, Math.abs(p.dot(up)) / tanV) + Math.max(0, -p.dot(fwd)))
  }
  return far
}

function frame(c: { board?: THREE.Group; camera: THREE.PerspectiveCamera; controls: OrbitControls; framed?: string; fit?: Fit; side: boolean; focus: { x: number; z: number } }, layoutId: string, side: boolean) {
  const key = `${layoutId}|${side}`
  if (!c.board || c.framed === key) return
  c.framed = key
  c.side = side
  c.camera.up.set(side ? 1 : 0, side ? 0 : 1, 0)
  // OrbitControls reads the camera's up once, when it is made
  const turn = c.controls as unknown as { _quat: THREE.Quaternion; _quatInverse: THREE.Quaternion }
  turn._quat.setFromUnitVectors(c.camera.up, UP)
  turn._quatInverse.copy(turn._quat).invert()
  // never from underneath: lying, that is below the horizon; on its side, behind the board
  c.controls.maxPolarAngle = side ? Math.PI : Math.PI / 2 - 0.05
  c.controls.minAzimuthAngle = side ? -Math.PI + 0.05 : -Infinity
  c.controls.maxAzimuthAngle = side ? -0.05 : Infinity
  const [W, D] = c.board.userData.size as [number, number]
  const focus = c.focus // where the last board was in focus
  c.focus = { x: W / 2, z: D / 2 }
  const target = new THREE.Vector3(W / 2, 0.2, D / 2)
  // on its side it is the board's length that has to fit the picture's height, and it is seen nearly face on, from
  // a little to the left and above
  const from = (side ? new THREE.Vector3(0.25, 0.87, -0.42) : new THREE.Vector3(-0.42, 0.78, 0.82)).normalize()
  // far enough for the whole board to be in the picture, whatever the picture's shape: a tall or square stage is
  // narrower than the board seen from this angle, and would cut its corners off
  const dist = Math.max(side ? Math.max(W * 2.5, D * 3.2) + 6 : Math.max(W * 1.55, D * 3.2) + 6, fitDistance(c.board, c.camera, target, from) * 1.06)
  c.controls.minDistance = 4
  c.controls.maxDistance = dist * 2.2
  const was = c.fit
  c.fit = { target, dist, side, W, D }
  if (was && was.side === side) {
    // Another layout in the same pose: the view stays where it is, measured against the board. It keeps its angle;
    // how near it is and how far it was moved off the board's middle follow the new board's size.
    const k = dist / was.dist
    const off = c.controls.target.clone().sub(was.target).multiplyScalar(k)
    const arm = c.camera.position.clone().sub(c.controls.target).multiplyScalar(k)
    c.controls.target.copy(target).add(off)
    c.camera.position.copy(c.controls.target).add(arm)
    c.focus = { x: (focus.x / was.W) * W, z: (focus.z / was.D) * D }
  } else {
    c.controls.target.copy(target)
    c.camera.position.copy(target).add(from.multiplyScalar(dist))
  }
  c.controls.update()
}

export function Board3D({ kit, layoutId, legends, backdrop, light = 50, blur = 0, lighting = 'area', pose = 'back', surface: surfaceId = null, shoot, onReady }: { kit: KitState; layoutId: string; legends: boolean; backdrop: string; light?: number; blur?: number; lighting?: LightingId; pose?: 'back' | 'side'; surface?: SurfaceId | null; shoot?: React.RefObject<Shoot | null>; onReady?: () => void }) {
  const hung = !surfaceId // with no surface under it, it hangs in front of the sweep
  const side = pose === 'side' && hung // only a board with nothing under it can be stood on its side
  const blurNow = useRef(blur) // 0 is off
  const ready = useRef(onReady)
  ready.current = onReady
  const host = useRef<HTMLDivElement>(null)
  // rebuild only when a key changes colour slot or its legend comes or goes, not on name edits or autosaves. What the
  // colours are is apart: they are repainted in place, so trying one on is instant
  const sig = JSON.stringify([kit.colors.map((c) => [c.id, c.showLegend]), kit.base, kit.assign, kit.addons.map((a) => [a.enabled, a.overrides]), kit.legendStyle])
  const hues = JSON.stringify([kit.colors.map((c) => [c.id, c.hex, c.legend]), kit.caseColor])
  // a legend font that is still loading would leave the canvas legends in the fallback: the board is built again once it is in
  const [fonts, setFonts] = useState(0)
  useEffect(() => {
    let live = true
    if (legends && kit.legendStyle && kit.legendStyle !== 'plain') legendFontsReady().then((fresh) => live && fresh && setFonts((n) => n + 1))
    return () => {
      live = false
    }
  }, [legends, kit.legendStyle])
  // the models of a split's parts are fetched once, the first time a split is shown
  const [fitted, setFitted] = useState(() => !!partSet())
  const needsParts = !!(LAYOUT_BY_ID[layoutId] ?? LAYOUT_BY_ID.tkl).cases
  useEffect(() => {
    let live = true
    if (needsParts && !partSet()) loadParts().then(() => live && setFitted(true), (e) => console.warn(e))
    return () => {
      live = false
    }
  }, [needsParts])
  const built = useRef<string | null>(null) // the layout of the board on show
  const ctx = useRef<{ renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera; controls: OrbitControls; board?: THREE.Group; light: THREE.DirectionalLight; lamps: Lamps; ground: THREE.Mesh; contact: THREE.Mesh; sweep: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>; area: AreaLighting; side: boolean; hung: boolean; framed?: string; fit?: Fit; focus: { x: number; z: number }; invalidate: () => void; rig: Rig; envs: Map<string, THREE.Texture>; tile: { id: SurfaceId; maps: THREE.Texture[] } | null } | null>(null)

  useEffect(() => {
    const el = host.current!
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
    renderer.shadowMap.enabled = true
    renderer.shadowMap.autoUpdate = false
    renderer.shadowMap.type = THREE.PCFShadowMap
    // Custom maps Area through the highlight shoulder and other rigs through Neutral.
    renderer.toneMapping = THREE.CustomToneMapping
    el.appendChild(renderer.domElement)
    const scene = new THREE.Scene()
    // environment maps are baked when first asked for and kept for as long as this view lives
    const envs = new Map<string, THREE.Texture>()
    const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 400)
    const parallel = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400)
    let lens: THREE.PerspectiveCamera | THREE.OrthographicCamera = camera
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.maxPolarAngle = Math.PI / 2 - 0.05
    // Only the key casts shadows. Area shares its visibility with the rectangular key.
    const light = new THREE.DirectionalLight(0xffffff, 1.4)
    light.castShadow = true
    // a large map fitted tightly to the board (see fitShadow) keeps the edge fine; the filter takes only five
    // samples, so a wide radius turns the penumbra into visible grain
    light.shadow.mapSize.set(4096, 4096)
    light.shadow.bias = -0.0008
    light.shadow.normalBias = 0.015
    light.shadow.radius = 2
    scene.add(light, light.target)
    // the lamps of a rig that has them (see RIGS): dark until one is chosen. The key comes first: it is the one shadowed
    const lamps: Lamps = { key: new THREE.RectAreaLight(), fill: new THREE.RectAreaLight(), rim: new THREE.RectAreaLight(), amber: new THREE.RectAreaLight(), sky: new THREE.HemisphereLight() }
    for (const l of [lamps.key, lamps.fill, lamps.rim, lamps.amber, lamps.sky]) {
      l.visible = false
      scene.add(l)
    }
    const ground = new THREE.Mesh(new THREE.CircleGeometry(FLOOR_R, 48), new THREE.MeshStandardMaterial({ color: '#d3d8df', roughness: 0.92, metalness: 0 }))
    ground.rotation.x = -Math.PI / 2
    ground.position.y = FLOOR_Y
    ground.receiveShadow = true
    const area = new AreaLighting()
    area.bind(ground)
    scene.add(ground)
    const sweep = sweepMesh()
    scene.add(sweep)
    // the soft darkening where the body sits on the surface, which the single key light cannot give
    const contact = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: contactOf(''), transparent: true, opacity: 0.34, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }))
    contact.rotation.x = -Math.PI / 2
    contact.position.y = FLOOR_Y + 0.002
    contact.renderOrder = 1
    scene.add(contact)
    // Schedule one frame per change. Damping generates its own change events
    // until the camera settles, then the viewer has no active animation loop.
    let raf = 0
    const invalidate = () => {
      if (!raf) raf = requestAnimationFrame(loop)
    }
    ctx.current = { renderer, scene, camera, controls, light, lamps, ground, contact, sweep, area, side: false, hung: false, focus: { x: 0, z: 0 }, invalidate, rig: RIGS.studio, envs, tile: null }
    const touch = window.matchMedia('(any-pointer: coarse)').matches
    const resize = () => {
      const w = el.clientWidth, h = el.clientHeight
      if (!w || !h) return
      // Cap only the interactive drawing buffer. PNG export sets its own ratio.
      renderer.setPixelRatio(Math.min(2, Math.max(1.55, window.devicePixelRatio), Math.sqrt((touch ? 1.3e6 : 3.25e6) / (w * h)), (touch ? 1728 : 2600) / Math.max(w, h)))
      renderer.setSize(w, h)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      sweep.material.uniforms.uAspect.value = w / h
      ctx.current?.invalidate()
    }
    const ro = new ResizeObserver(resize)
    ro.observe(el)
    resize()
    // ---- focus: its buffers, its two passes, and the ring that marks and moves the focus point ----
    let sharp: THREE.WebGLRenderTarget | null = null // the scene as drawn
    let soft: THREE.WebGLRenderTarget | null = null // after the wide pass
    const wide = new FullScreenQuad(focusMaterial(false))
    const fine = new FullScreenQuad(focusMaterial(true))
    const size = new THREE.Vector2(), clear = new THREE.Color(), up = new THREE.Vector3(), at = new THREE.Vector3(), pv = new THREE.Matrix4()
    const ball = new THREE.Sphere(), fwd = new THREE.Vector3()
    const focusPoint = () => ctx.current!.board!.localToWorld(at.set(ctx.current!.focus.x, FOCUS_Y, ctx.current!.focus.z))
    /** Draws a frame to the canvas at whatever size its drawing buffer has: the scene as it is, or through the focus passes. */
    const draw = () => {
      const c = ctx.current
      if (!c?.board) return
      renderer.getDrawingBufferSize(size)
      lens = camera
      if (c.hung) {
        // A board that hangs in the air is seen through a parallel lens, under every lighting.
        // Match the framing at OrbitControls' target, including wheel zoom and pan.
        const half = camera.position.distanceTo(controls.target) * Math.tan(camera.fov * Math.PI / 360)
        parallel.position.copy(camera.position)
        parallel.quaternion.copy(camera.quaternion)
        // A parallel lens has a direction and a frame, but no place of its own: the picture is the same from any
        // distance. Left where the camera is, the near edge of its picture is a flat sheet through that spot, and
        // whatever of the board lies on this side of the sheet is cut open. So it stands back along its own line of
        // sight until the whole board is in front of it.
        ;(c.board.userData.room as THREE.Box3).getBoundingSphere(ball)
        fwd.set(0, 0, -1).applyQuaternion(camera.quaternion)
        const ahead = ball.center.sub(camera.position).dot(fwd) // how far in front of the camera the board's middle is
        const back = Math.max(0, ball.radius + 1 - ahead)
        parallel.position.addScaledVector(fwd, -back)
        parallel.far = 400 + back
        parallel.top = half
        parallel.bottom = -half
        parallel.right = half * camera.aspect
        parallel.left = -parallel.right
        parallel.updateProjectionMatrix()
        lens = parallel
      }
      renderer.shadowMap.needsUpdate = true
      if (c.rig.lamps) {
        aim(c)
        area.prepare(renderer, scene, lens, size)
      }
      if (!blurNow.current) {
        renderer.setRenderTarget(null)
        renderer.render(scene, lens)
        return
      }
      const last = fine.material as THREE.ShaderMaterial
      if (!!last.defines.AREA_FOCUS !== !!c.rig.lamps) {
        if (c.rig.lamps) last.defines.AREA_FOCUS = 1
        else delete last.defines.AREA_FOCUS
        last.needsUpdate = true
      }
      // a saved shot is several times the screen's size: fewer samples there keep the buffers within reach
      const samples = size.x * size.y > 9e6 ? 2 : 4
      if (!sharp || sharp.width !== size.x || sharp.height !== size.y || sharp.samples !== samples) {
        sharp?.dispose()
        soft?.dispose()
        sharp = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples })
        soft = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, depthBuffer: false })
      }
      lens.updateMatrixWorld()
      c.board.updateMatrixWorld()
      pv.multiplyMatrices(lens.projectionMatrix, lens.matrixWorldInverse).invert()
      for (const q of [wide, fine]) {
        const u = (q.material as THREE.ShaderMaterial).uniforms
        u.uInv.value.copy(pv)
        camera.getWorldPosition(u.uCam.value) // distances are from the camera, wherever the parallel lens stands
        lens.getWorldDirection(u.uFwd.value)
        u.uFocus.value.copy(focusPoint())
        u.uNormal.value.copy(up.set(0, 1, 0).transformDirection(c.board.matrixWorld))
        u.uParallel.value = lens === parallel
        u.uPower.value = focusPower(blurNow.current)
        u.uAspect.value = size.x / size.y
        u.uHeight.value = size.y
        if (scene.background instanceof THREE.Color) u.uBackdrop.value.copy(scene.background)
        u.uSweep.value = c.hung ? 1 : 0
        u.uTint.value.copy(sweep.material.uniforms.uTint.value)
      }
      // the scene over nothing, so the last pass can tell it from the backdrop
      const backdrop = scene.background
      const alpha = renderer.getClearAlpha()
      renderer.getClearColor(clear)
      scene.background = null
      sweep.visible = false // the last pass lays it, sharp, behind the blurred scene
      renderer.setClearColor(0x000000, 0)
      renderer.setRenderTarget(sharp)
      renderer.render(scene, lens)
      sweep.visible = c.hung
      scene.background = backdrop
      renderer.setClearColor(clear, alpha)
      ;(wide.material as THREE.ShaderMaterial).uniforms.tMap.value = sharp.texture
      renderer.setRenderTarget(soft)
      wide.render(renderer)
      ;(fine.material as THREE.ShaderMaterial).uniforms.tMap.value = soft!.texture
      renderer.setRenderTarget(null)
      fine.render(renderer)
    }
    // The ring sits on the page over the canvas, so it is never in a saved shot. Dragging it slides the focus point
    // over the keyboard's plane, and it stays where it was put on the keyboard as the camera moves.
    const dot = document.createElement('div')
    dot.className = 'focus-dot'
    dot.title = 'Drag to move the focus'
    dot.hidden = true
    el.appendChild(dot)
    const ray = new THREE.Raycaster(), plane = new THREE.Plane(), hit = new THREE.Vector3(), ndc = new THREE.Vector2()
    const drag = (e: PointerEvent) => {
      const c = ctx.current
      if (!c?.board || !dot.hasPointerCapture(e.pointerId)) return
      const r = renderer.domElement.getBoundingClientRect()
      ray.setFromCamera(ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), lens)
      plane.setFromNormalAndCoplanarPoint(up.set(0, 1, 0).transformDirection(c.board.matrixWorld), focusPoint())
      if (!ray.ray.intersectPlane(plane, hit)) return
      c.board.worldToLocal(hit)
      const [W, D] = c.board.userData.size as [number, number]
      c.focus = { x: THREE.MathUtils.clamp(hit.x, -FOCUS_REACH, W + FOCUS_REACH), z: THREE.MathUtils.clamp(hit.z, -FOCUS_REACH, D + FOCUS_REACH) }
      c.invalidate()
    }
    dot.addEventListener('pointerdown', (e) => {
      e.preventDefault()
      dot.setPointerCapture(e.pointerId)
    })
    dot.addEventListener('pointermove', drag)
    const placeDot = () => {
      const c = ctx.current
      const on = !!blurNow.current && !!c?.board
      if (on) {
        at.copy(focusPoint()).project(lens)
        dot.style.transform = `translate(${((at.x + 1) / 2) * el.clientWidth}px, ${((1 - at.y) / 2) * el.clientHeight}px)`
      }
      dot.hidden = !on || at.z > 1
    }

    // The view never goes inside the board. Panning moves what the camera circles, so zooming in could otherwise carry
    // it in among the keys, where the near edge of the picture cuts them open. A hung board is seen through the
    // parallel lens, which stands clear of the board by itself (see draw), so there the camera is left alone.
    controls.addEventListener('change', () => {
      const c = ctx.current
      const room = c?.board?.userData.room as THREE.Box3 | undefined
      if (!c || c.hung || !room || !room.containsPoint(camera.position)) return
      const out = new THREE.Ray(camera.position.clone(), camera.position.clone().sub(controls.target).normalize()).intersectBox(room, new THREE.Vector3())
      if (out) camera.position.copy(out)
    })
    controls.addEventListener('change', invalidate)
    renderer.domElement.addEventListener('webglcontextrestored', invalidate)
    let drawn = false
    function loop() {
      raf = 0
      controls.update()
      draw()
      placeDot()
      // The first frame with the board in it is the slow one (shaders, the shadow map). Only now is there a picture
      // to show, so the editor is told and can fade the scene in.
      if (!drawn && ctx.current?.board) {
        drawn = true
        ready.current?.()
      }
    }
    invalidate()
    // A saved shot is the framing on screen drawn again at SHOT_EDGE, not a copy of the canvas: for one frame the
    // drawing buffer grows (its size on the page does not), the picture is taken, and it goes back.
    if (shoot) {
      shoot.current = () => {
        const w = el.clientWidth, h = el.clientHeight
        if (!w || !h) return Promise.resolve(null)
        const gl = renderer.getContext()
        const live = renderer.getPixelRatio()
        const most = Math.min(SHOT_EDGE, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), gl.getParameter(gl.MAX_TEXTURE_SIZE))
        let ratio = Math.max(live, most / Math.max(w, h))
        renderer.setPixelRatio(ratio)
        // a browser short of memory hands back a smaller buffer than asked for: take the shot at the size it gave
        if (gl.drawingBufferWidth < renderer.domElement.width) {
          ratio = Math.max(live, gl.drawingBufferWidth / w)
          renderer.setPixelRatio(ratio)
        }
        draw()
        const shot = new Promise<Blob | null>((done) => renderer.domElement.toBlob(done, 'image/png')) // the pixels are copied here, encoded later
        renderer.setPixelRatio(live)
        draw()
        return shot
      }
    }
    return () => {
      if (shoot) shoot.current = null
      cancelAnimationFrame(raf)
      ro.disconnect()
      controls.removeEventListener('change', invalidate)
      renderer.domElement.removeEventListener('webglcontextrestored', invalidate)
      controls.dispose()
      sharp?.dispose()
      soft?.dispose()
      for (const q of [wide, fine]) {
        q.material.dispose()
        q.dispose()
      }
      dot.remove()
      if (ctx.current?.board) disposeBoard(ctx.current.board)
      for (const e of envs.values()) e.dispose()
      for (const t of ctx.current?.tile?.maps ?? []) t.dispose()
      area.dispose()
      light.shadow.dispose()
      sweep.geometry.dispose()
      sweep.material.dispose()
      ground.geometry.dispose()
      ground.material.dispose()
      contact.geometry.dispose()
      contact.material.dispose()
      renderer.dispose()
      el.removeChild(renderer.domElement)
      ctx.current = null
    }
  }, [])

  useEffect(() => {
    const c = ctx.current
    if (!c) return
    // another layout does not replace the one on show at a stroke: the one that was there dissolves into it
    const held = c.board && built.current && built.current !== layoutId && !window.matchMedia('(prefers-reduced-motion: reduce)').matches ? hold(c.renderer.domElement) : null
    built.current = layoutId
    if (c.board) {
      c.scene.remove(c.board)
      disposeBoard(c.board)
    }
    c.board = buildBoard(c.area, kit, layoutId, legends)
    c.scene.add(c.board)
    // the space the camera keeps out of: the board, and enough around it that nothing comes nearer than the picture's near edge
    c.board.userData.room = new THREE.Box3().setFromObject(c.board).expandByScalar(0.35)
    const [W, D] = c.board.userData.size as [number, number]
    frame(c, layoutId, side)
    aim(c)
    ;(c.contact.material as THREE.MeshBasicMaterial).map = contactOf(layoutId)
    // the body's footprint on the floor, with room for the falloff (CONTACT_PAD of the texture on every side)
    const fw = W + 2 * CASE_M, fd = (D + 2 * CASE_M) * Math.cos(c.board.rotation.x)
    c.contact.scale.set(fw / (1 - 2 * CONTACT_PAD), fd / (1 - 2 * CONTACT_PAD), 1)
    c.contact.position.x = W / 2
    c.contact.position.z = new THREE.Box3().setFromObject(c.board).getCenter(new THREE.Vector3()).z
    c.invalidate()
    // the fade starts once the new board has been drawn under it
    if (held) requestAnimationFrame(() => held.classList.add('out'))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, layoutId, legends, fonts, fitted])

  useEffect(() => {
    const c = ctx.current
    if (!c) return
    c.hung = hung
    c.sweep.visible = hung
    c.invalidate()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hung])

  useEffect(() => {
    const c = ctx.current
    if (!c?.board) return
    frame(c, layoutId, side)
    aim(c)
    c.invalidate()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [side])

  useEffect(() => {
    const c = ctx.current
    if (!c?.board) return
    c.board.userData.recolour(kit)
    c.invalidate()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hues])

  // the lighting: its environment map (baked or fetched on first use, then kept), and the key light that goes with it
  useEffect(() => {
    const c = ctx.current
    if (!c) return
    const id = lighting in RIGS ? lighting : 'area' // an older proposal may name a lighting that is gone
    const rig = RIGS[id]
    const use = (env: THREE.Texture) => {
      c.rig = rig
      c.controls.dampingFactor = rig.lamps ? 0.28 : 0.05
      c.scene.environment = env
      const gain = rig.lamps?.gain ?? 1
      c.scene.environmentIntensity = rig.env * gain
      c.light.color.set(rig.key.color)
      c.light.intensity = rig.key.power * gain
      // lamps this large need the soft shadow, which reads the shadow map plain (see STUDIO_PARS)
      c.renderer.shadowMap.type = rig.lamps ? THREE.BasicShadowMap : THREE.PCFShadowMap
      for (const name of ['key', 'fill', 'rim', 'amber'] as const) {
        const lamp = c.lamps[name], as = rig.lamps?.[name]
        lamp.visible = !!as
        if (as) {
          lamp.color.set(as.color)
          lamp.intensity = as.power * gain
        }
      }
      const sky = rig.lamps?.sky
      c.lamps.sky.visible = !!sky
      if (sky) {
        c.lamps.sky.color.set(sky.color)
        c.lamps.sky.groundColor.set(sky.ground)
        c.lamps.sky.intensity = sky.power * gain
      }
      aim(c)
      c.invalidate()
    }
    const draw = (which: LightingId) => {
      const r = RIGS[which]
      let env = c.envs.get(which)
      if (!env) c.envs.set(which, (env = environment(c.renderer, r)))
      return env
    }
    const drawn = () => draw('studio')
    const have = rig.hdr ? c.envs.get(id) : undefined
    if (have) return use(have)
    if (!rig.hdr) return use(draw(id))
    // nothing is lit without an environment: until the photograph arrives a scene that has none borrows the drawn one
    if (!c.scene.environment) {
      c.scene.environment = drawn()
      c.scene.environmentIntensity = 1
    }
    let live = true
    new HDRLoader().loadAsync(`/lighting/${rig.hdr}.hdr`).then(
      (pano) => {
        if (ctx.current !== c) return pano.dispose()
        pano.mapping = THREE.EquirectangularReflectionMapping
        const pmrem = new THREE.PMREMGenerator(c.renderer)
        const env = pmrem.fromEquirectangular(pano).texture
        pmrem.dispose()
        pano.dispose()
        c.envs.set(id, env)
        if (live) use(env)
      },
      (e) => console.error('lighting', id, e),
    )
    return () => {
      live = false
    }
  }, [lighting])

  // What the board stands on. Nothing, unless a surface is chosen: it hangs in the backdrop colour, with no floor
  // under it and so no shadow on one. With a surface: its scanned maps repeat across the floor at their real size, and
  // it fades into its own tone toward the horizon. The maps are fetched when the surface is chosen; until they arrive
  // the scene stays as it was.
  useEffect(() => {
    const c = ctx.current
    if (!c) return
    const floor = c.ground.material as THREE.MeshStandardMaterial
    const lay = (maps: THREE.Texture[] | null) => {
      const s = maps && surfaceId ? SURFACE[surfaceId] : null
      if (c.tile && c.tile.maps !== maps) for (const t of c.tile.maps) t.dispose() // only the surface in use is kept
      c.tile = maps && surfaceId ? { id: surfaceId, maps } : null
      const far = s ? s.fade : backdrop
      c.scene.background = new THREE.Color(far)
      const tint = c.sweep.material.uniforms.uTint.value as THREE.Color
      // The measured sweep is #78787d at its centre. Tint it around that point.
      tint.set(backdrop).convertLinearToSRGB().multiply(new THREE.Color(255 / 120, 255 / 120, 255 / 125))
      c.scene.fog = s ? new THREE.Fog(far, 90, 260) : null // only the floor reaches far enough to need it
      c.ground.visible = c.contact.visible = !!s
      floor.color.set(s ? '#ffffff' : backdrop)
      floor.map = maps?.[0] ?? null
      floor.normalMap = maps?.[1] ?? null
      floor.roughnessMap = maps?.[2] ?? null
      floor.normalScale.setScalar(s?.relief ?? 1)
      floor.roughness = s?.roughness ?? 0.92
      floor.metalness = s?.metalness ?? 0
      floor.needsUpdate = true
      c.invalidate()
    }
    if (!surfaceId) return lay(null)
    if (c.tile?.id === surfaceId) return lay(c.tile.maps) // the backdrop changed under a surface already laid
    const s = SURFACE[surfaceId]
    let live = true
    const loader = new THREE.TextureLoader()
    Promise.all(
      (['color', 'normal', 'rough'] as const).map(async (name) => {
        const t = await loader.loadAsync(surfaceUrl(surfaceId, name))
        t.wrapS = t.wrapT = THREE.RepeatWrapping
        t.repeat.set((2 * FLOOR_R) / s.size[0], (2 * FLOOR_R) / s.size[1])
        t.rotation = s.turn ? Math.PI / 2 : 0
        t.colorSpace = name === 'color' ? THREE.SRGBColorSpace : THREE.NoColorSpace
        t.anisotropy = c.renderer.capabilities.getMaxAnisotropy() // the floor is mostly seen at a slant
        return t
      }),
    ).then(
      (maps) => {
        // chosen again, or the view closed, while these were on their way
        if (live && ctx.current === c) lay(maps)
        else for (const t of maps) t.dispose()
      },
      (e) => console.error('surface', surfaceId, e),
    )
    return () => {
      live = false
    }
  }, [backdrop, surfaceId])

  useEffect(() => {
    if (!ctx.current) return
    ctx.current.renderer.toneMappingExposure = lightUniform(light)
    ctx.current.invalidate()
  }, [light])

  useEffect(() => {
    blurNow.current = blur
    ctx.current?.invalidate()
  }, [blur])

  return <div className="board3d" ref={host} />
}
