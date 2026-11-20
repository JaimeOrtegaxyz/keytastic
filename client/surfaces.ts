// What the keyboard stands on in the 3D view, when it is not the plain backdrop colour. Each surface is a scanned
// material (CC0: the wood from Poly Haven, the steel and the concrete from ambientCG), laid at its real size, as three
// maps in client/public/surfaces/<id>/: color, normal (OpenGL convention) and rough. They are only fetched when a
// surface is chosen, and only the one in use is kept.

export type SurfaceId = 'wood' | 'steel' | 'concrete'

export type Surface = {
  id: SurfaceId
  name: string
  /** what one tile covers, across and deep, in scene units (1 = one key, 19.05 mm) */
  size: [number, number]
  /** a quarter turn, for a scan whose grain runs up the picture: on the desk it runs left to right */
  turn: boolean
  /** what the surface dissolves into in the distance: its mean colour */
  fade: string
  metalness: number
  /** multiplies the roughness map */
  roughness: number
  /** strength of the normal map */
  relief: number
}

const MM = 1 / 19.05

export const SURFACES: Surface[] = [
  // white oak veneer, 500 mm square. Scanned raw; the roughness is brought down a little, as if oiled
  { id: 'wood', name: 'Wood', size: [500 * MM, 500 * MM], turn: true, fade: '#907963', metalness: 0, roughness: 0.82, relief: 1 },
  // brushed stainless steel. The scan has no stated size: laid 400 mm wide, its hairlines come out as fine as the real thing
  { id: 'steel', name: 'Steel', size: [400 * MM, 400 * MM], turn: false, fade: '#96989c', metalness: 1, roughness: 1, relief: 1 },
  // smooth cast concrete, 1100 by 550 mm
  { id: 'concrete', name: 'Concrete', size: [1100 * MM, 550 * MM], turn: false, fade: '#b9b9b9', metalness: 0, roughness: 1, relief: 1 },
]

export const SURFACE = Object.fromEntries(SURFACES.map((s) => [s.id, s])) as Record<SurfaceId, Surface>
/** Where a surface's map is served from. */
export const surfaceUrl = (id: SurfaceId, map: 'color' | 'normal' | 'rough') => `/surfaces/${id}/${map}.webp`
