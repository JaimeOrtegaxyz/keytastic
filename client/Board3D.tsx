import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { KEYS } from '../shared/keys.ts'
import { LAYOUT_BY_ID, rotatePoint } from '../shared/layouts.ts'
import { colorOf, type KitState } from '../shared/model.ts'
import { HOMING, shade } from '../shared/svg.ts'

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
const CASE_M = 0.42 // case margin around the keys
const CASE_TOP = 0.27 // top deck height, local to the board
const CASE_FRONT = 0.8 // case thickness at its front edge
const WELL = 0.06 // clearance between the keys and the well walls
const PLATE_TOP = CAP_Y - 0.015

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
  const perim = 2 * (bw + bd)
  const pos: number[] = []
  const uv: number[] = []
  const col: number[] = []
  const idx: number[] = []
  const rings: number[] = [] // start index of each ring
  const addRing = (wid: number, dep: number, rad: number, zoff: number, yOf: (x: number, z: number) => number, shade: number, onTop: boolean) => {
    rings.push(pos.length / 3)
    ring(wid, dep, rad, N, EX).forEach(([x, z], j) => {
      const y = yOf(x, z)
      pos.push(x, y, z + zoff)
      col.push(shade, shade, shade)
      if (onTop) uv.push(x * UVS, z * UVS)
      else uv.push((j / M) * perim * UVS, y * UVS)
    })
  }
  // side walls; vertex colour darkens them toward the plate, standing in for occlusion between neighbours
  for (const t of [0, 0.3, 0.62, 0.9]) {
    addRing(bw + (top.tw - bw) * t, bd + (top.td - bd) * t, 0.05 + (TOP_R - 0.05) * t, -TOP_BACK * t, (x, z) => t * top.y(x, z), 0.5 + 0.5 * t ** 0.75, false)
  }
  // top edge, then inward by even insets so wide keys get an even bevel
  addRing(top.tw, top.td, TOP_R, -TOP_BACK, top.y, 1, true)
  const firstTop = pos.length / 3
  const m = Math.min(top.tw, top.td) / 2
  for (const f of [0.09, 0.32, 0.62, 0.9]) addRing(top.tw - 2 * f * m, top.td - 2 * f * m, TOP_R - f * m, -TOP_BACK, top.y, 1, true)
  // close along a spine, not to a point: every edge then runs front-to-back, where the dish is flat
  rings.push(pos.length / 3)
  for (const [x] of ring(top.tw - 1.8 * m, top.td - 1.8 * m, TOP_R - 0.9 * m, N, EX)) {
    pos.push(x, top.y(x, 0), -TOP_BACK)
    col.push(1, 1, 1)
    uv.push(x * UVS, 0)
  }
  for (let r = 0; r < rings.length - 1; r++) {
    const a0 = rings[r]
    const b0 = rings[r + 1]
    for (let j = 0; j < M; j++) {
      const a = a0 + j, b = a0 + ((j + 1) % M), c = b0 + ((j + 1) % M), d = b0 + j
      idx.push(a, d, b, b, d, c)
    }
  }
  const end = pos.length / 3
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  g.setIndex(idx)
  g.computeVertexNormals()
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

/** A photo-studio surround baked into an environment map: big overhead softbox, strip lights, dark room. */
function studioEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const s = new THREE.Scene()
  s.add(new THREE.Mesh(new THREE.SphereGeometry(60, 32, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.14, 0.14, 0.15), side: THREE.BackSide })))
  const panel = (w: number, h: number, at: [number, number, number], radiance: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(radiance, radiance, radiance), side: THREE.DoubleSide }))
    m.position.set(...at)
    m.lookAt(0, 0, 0)
    s.add(m)
  }
  panel(10, 7, [0, 9, -3], 1.6) // overhead softbox, a little behind the board
  panel(16, 3, [0, 3, 11], 2.4) // low front strip: catches the front faces of the caps
  panel(2.5, 9, [-12, 4, 2], 1.8) // left edge light
  panel(2.5, 9, [12, 5, -2], 0.8) // right fill
  const pmrem = new THREE.PMREMGenerator(renderer)
  const tex = pmrem.fromScene(s, 0.03).texture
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

function legendTexture(label: string, color: string, tw: number, td: number): THREE.Texture {
  const key = `${label}|${color}|${tw.toFixed(2)}|${td.toFixed(2)}`
  const hit = texCache.get(key)
  if (hit) return hit
  const PX = 220
  const c = document.createElement('canvas')
  c.width = Math.round(tw * PX)
  c.height = Math.round(td * PX)
  const ctx = c.getContext('2d')!
  ctx.fillStyle = color
  ctx.textBaseline = 'alphabetic'
  const font = (size: number, weight: number) => (ctx.font = `${weight} ${Math.round(size * PX)}px "Helvetica Neue", Helvetica, Arial, sans-serif`)
  const x = 0.07 * PX
  const lines = label.split('\n')
  if (lines.length === 2) {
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

function legendMesh(label: string, color: string, top: Top): THREE.Mesh {
  const g = new THREE.PlaneGeometry(top.tw, top.td, 8, 2)
  g.rotateX(-Math.PI / 2)
  const pos = g.attributes.position
  for (let i = 0; i < pos.count; i++) pos.setY(i, top.y(pos.getX(i), pos.getZ(i)) + 0.004)
  g.translate(0, 0, -TOP_BACK)
  g.computeVertexNormals()
  const m = new THREE.MeshStandardMaterial({ map: legendTexture(label, color, top.tw, top.td), transparent: true, roughness: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 })
  return new THREE.Mesh(g, m)
}

function buildBoard(kit: KitState, layoutId: string, legends: boolean): THREE.Group {
  const layout = LAYOUT_BY_ID[layoutId] ?? LAYOUT_BY_ID.tkl
  const group = new THREE.Group()
  const mats = new Map<string, THREE.MeshStandardMaterial>()
  const mat = (hex: string) => {
    let m = mats.get(hex)
    if (!m) mats.set(hex, (m = new THREE.MeshStandardMaterial({ color: hex, roughness: 0.62, roughnessMap: grainTexture(), bumpMap: grainTexture(), bumpScale: 0.0012, metalness: 0, vertexColors: true })))
    return m
  }
  const bars = new Map<string, THREE.MeshStandardMaterial>()
  const barMat = (hex: string) => {
    let m = bars.get(hex)
    if (!m) bars.set(hex, (m = new THREE.MeshStandardMaterial({ color: hex, roughness: 0.62, metalness: 0 })))
    return m
  }
  for (const key of layout.keys) {
    const def = KEYS[key.id]
    const c = colorOf(kit, key.id)
    const [cx, cz] = rotatePoint(key.x + key.w / 2, key.y + key.h / 2, key.r, key.rx, key.ry)
    const holder = new THREE.Group()
    holder.position.set(cx, CAP_Y, cz)
    holder.rotation.y = (-key.r * Math.PI) / 180
    const space = def.kind === 'space'
    const mesh = new THREE.Mesh(def.shape === 'iso' ? isoGeometry() : capGeometry(key.w, key.h, key.p, space), mat(c.hex))
    mesh.castShadow = true
    mesh.receiveShadow = true
    holder.add(mesh)
    if (legends && c.showLegend && def.label) {
      if (def.shape === 'iso') {
        const flat: Top = { tw: 1.1, td: 0.7, y: () => HEIGHT[2], normal: () => [0, 1, 0] }
        const lm = legendMesh(def.label, c.legend, flat)
        lm.position.set(0.05, 0, -0.5)
        holder.add(lm)
      } else holder.add(legendMesh(def.label, c.legend, topOf(key.w, key.h, key.p, space)))
    }
    if (HOMING.has(key.id)) {
      // homing bar: a rounded ridge half sunk into the top face, toward the front
      const top = topOf(key.w, key.h, key.p, space)
      const z = top.td / 2 - 0.1 // on the top face's own axis, which sits TOP_BACK behind the cap's centre
      const bar = new THREE.Mesh(new THREE.CapsuleGeometry(0.02, 0.16, 6, 12), barMat(c.hex))
      bar.rotation.z = Math.PI / 2
      bar.position.set(0, top.y(0, z) + 0.004, z - TOP_BACK)
      bar.castShadow = true
      holder.add(bar)
    }
    group.add(holder)
  }
  // case: a wedge-shaped body that sits flat on the floor, with the keys in a well on its tilted top
  const W = layout.width, D = layout.height
  const caseColor = kit.caseColor || '#d9d5cc'
  const py = FLOOR_Y - (CASE_TOP - CASE_FRONT) * Math.cos(TYPING_ANGLE) + (D + CASE_M) * Math.sin(TYPING_ANGLE)
  // local height at which the tilted body meets the level floor
  const bottomAt = (z: number) => (FLOOR_Y + 0.003 - py + z * Math.sin(TYPING_ANGLE)) / Math.cos(TYPING_ANGLE)
  const caseMat = new THREE.MeshStandardMaterial({ color: caseColor, roughness: 0.36, metalness: 0.45 })
  for (const g of caseGeometries(W, D, bottomAt)) {
    const mesh = new THREE.Mesh(g, caseMat)
    mesh.castShadow = true
    mesh.receiveShadow = true
    group.add(mesh)
  }
  // plate: closes the well just under the caps, so nothing shows through between or beneath them
  const plate = new THREE.Mesh(new THREE.BoxGeometry(W + 2 * WELL + 0.02, 0.2, D + 2 * WELL + 0.02), new THREE.MeshStandardMaterial({ color: shade(caseColor, -0.86), roughness: 0.75 }))
  plate.position.set(W / 2, PLATE_TOP - 0.1, D / 2)
  plate.receiveShadow = true
  group.add(plate)
  group.rotation.x = TYPING_ANGLE
  group.position.y = py
  group.userData.size = [W, D]
  return group
}

/** Outer shell, top deck (with the key well cut out) and the well's inner walls. Local to the board group. */
export function caseGeometries(W: number, D: number, bottomAt: (z: number) => number): THREE.BufferGeometry[] {
  const N = 8
  const BEV = 0.05
  const outline = (inset: number) => ring(W + 2 * CASE_M - 2 * inset, D + 2 * CASE_M - 2 * inset, 0.32 - inset, N, 0).map(([x, z]) => [x + W / 2, z + D / 2] as [number, number])
  const well = ring(W + 2 * WELL, D + 2 * WELL, 0.09, 4, 0).map(([x, z]) => [x + W / 2, z + D / 2] as [number, number])

  const loft = (rings: { pts: [number, number][]; y: (z: number) => number }[], inward: boolean) => {
    const pos: number[] = []
    const idx: number[] = []
    const M = rings[0].pts.length
    for (const r of rings) for (const [x, z] of r.pts) pos.push(x, r.y(z), z)
    for (let r = 0; r < rings.length - 1; r++)
      for (let j = 0; j < M; j++) {
        const a = r * M + j, b = r * M + ((j + 1) % M), c = (r + 1) * M + ((j + 1) % M), d = (r + 1) * M + j
        if (inward) idx.push(a, b, d, b, c, d)
        else idx.push(a, d, b, b, d, c)
      }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.setIndex(idx)
    g.computeVertexNormals()
    return g
  }

  const shell = loft(
    [
      { pts: outline(0.035), y: bottomAt },
      { pts: outline(0), y: (z) => bottomAt(z) + 0.05 },
      { pts: outline(0), y: () => CASE_TOP - BEV },
      { pts: outline(BEV), y: () => CASE_TOP },
    ],
    false,
  )
  const walls = loft(
    [
      { pts: well, y: () => PLATE_TOP - 0.05 },
      { pts: well, y: () => CASE_TOP },
    ],
    true,
  )
  // deck: flat annulus between the bevelled outline and the well. Shape y is -z so that it faces up once laid flat.
  const deckShape = new THREE.Shape(outline(BEV).map(([x, z]) => new THREE.Vector2(x, -z)))
  deckShape.holes.push(new THREE.Path(well.map(([x, z]) => new THREE.Vector2(x, -z))))
  const deck = new THREE.ShapeGeometry(deckShape)
  deck.rotateX(-Math.PI / 2)
  deck.translate(0, CASE_TOP, 0)
  return [shell, walls, deck]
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

export function Board3D({ kit, layoutId, legends, backdrop, exposure = 1 }: { kit: KitState; layoutId: string; legends: boolean; backdrop: string; exposure?: number }) {
  const host = useRef<HTMLDivElement>(null)
  // rebuild only when the kit itself changes, not on name edits or autosaves
  const sig = JSON.stringify([kit.colors, kit.base, kit.assign, kit.addons, kit.caseColor])
  const ctx = useRef<{ renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera; controls: OrbitControls; board?: THREE.Group; light: THREE.DirectionalLight; ground: THREE.Mesh; framed?: string } | null>(null)

  useEffect(() => {
    const el = host.current!
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio))
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFSoftShadowMap
    // neutral tone mapping keeps colourway hues true instead of bleaching them
    renderer.toneMapping = THREE.NeutralToneMapping
    el.appendChild(renderer.domElement)
    const scene = new THREE.Scene()
    const env = studioEnvironment(renderer)
    scene.environment = env
    const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 400)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.maxPolarAngle = Math.PI / 2 - 0.05
    // one key light for cast shadows; everything else comes from the studio environment
    const light = new THREE.DirectionalLight(0xfff6ea, 1.4)
    light.castShadow = true
    light.shadow.mapSize.set(2048, 2048)
    light.shadow.bias = -0.0004
    light.shadow.normalBias = 0.02
    light.shadow.radius = 5
    scene.add(light, light.target)
    const ground = new THREE.Mesh(new THREE.CircleGeometry(300, 48), new THREE.MeshStandardMaterial({ color: '#dddddd', roughness: 0.92, metalness: 0 }))
    ground.rotation.x = -Math.PI / 2
    ground.position.y = FLOOR_Y
    ground.receiveShadow = true
    scene.add(ground)
    ctx.current = { renderer, scene, camera, controls, light, ground }
    const resize = () => {
      const w = el.clientWidth, h = el.clientHeight
      if (!w || !h) return
      renderer.setSize(w, h)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
    }
    const ro = new ResizeObserver(resize)
    ro.observe(el)
    resize()
    let raf = 0
    const loop = () => {
      controls.update()
      renderer.render(scene, camera)
      raf = requestAnimationFrame(loop)
    }
    loop()
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      controls.dispose()
      if (ctx.current?.board) disposeBoard(ctx.current.board)
      env.dispose()
      renderer.dispose()
      el.removeChild(renderer.domElement)
      ctx.current = null
    }
  }, [])

  useEffect(() => {
    const c = ctx.current
    if (!c) return
    if (c.board) {
      c.scene.remove(c.board)
      disposeBoard(c.board)
    }
    c.board = buildBoard(kit, layoutId, legends)
    c.scene.add(c.board)
    const [W, D] = c.board.userData.size as [number, number]
    // re-frame the camera only when the layout changes, so orbiting survives edits
    if (c.framed !== layoutId) {
      c.framed = layoutId
      const target = new THREE.Vector3(W / 2, 0.2, D / 2)
      const dist = Math.max(W * 1.55, D * 3.2) + 6
      c.controls.target.copy(target)
      c.camera.position.copy(target).add(new THREE.Vector3(-0.42, 0.78, 0.82).normalize().multiplyScalar(dist))
      c.controls.minDistance = 4
      c.controls.maxDistance = dist * 2.2
    }
    c.light.position.set(W / 2 - W * 0.35, 16, D / 2 - 7)
    c.light.target.position.set(W / 2, 0, D / 2)
    const s = Math.max(W, D) * 0.75 + 2
    const cam = c.light.shadow.camera
    cam.left = -s; cam.right = s; cam.top = s; cam.bottom = -s; cam.near = 1; cam.far = 60
    cam.updateProjectionMatrix()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, layoutId, legends])

  useEffect(() => {
    const c = ctx.current
    if (!c) return
    // a seamless sweep: the floor is the backdrop colour and fades into it toward the horizon
    c.scene.background = new THREE.Color(backdrop)
    c.scene.fog = new THREE.Fog(backdrop, 90, 260)
    ;(c.ground.material as THREE.MeshStandardMaterial).color.set(backdrop)
  }, [backdrop])

  useEffect(() => {
    if (ctx.current) ctx.current.renderer.toneMappingExposure = exposure
  }, [exposure])

  return <div className="board3d" ref={host} />
}
