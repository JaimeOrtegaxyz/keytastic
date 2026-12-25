import { colorOf, type KitState } from '../shared/model.ts'
import { rotatePoint, type Layout } from '../shared/layouts.ts'
import * as THREE from 'three'
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js'

// The camera demo's Medium quality budget. Resolve visibility once, independently
// of the final pixel density. BasicShadowMap gives us the raw blocker distances.
const SHADOW_PROBES = 12
const SHADOW_TAPS = 28
// The lamps are far too large for a shadow with one fixed edge. Under a rig with lamps the shadow map is read plain
// (three's "basic" kind) and this takes the place of its hard test: first it looks around for what stands between
// the point and the light and how far off that is, then it takes its samples from a disc that grows with that
// distance. So a shadow is crisp where a cap meets the plate and soft where it lands far from what cast it. The
// pattern is turned by a different amount at every pixel, which trades banding for a fine grain.
const STUDIO_PARS = /* glsl */ `
#if defined( USE_SHADOWMAP ) && defined( SHADOWMAP_TYPE_BASIC ) && NUM_DIR_LIGHT_SHADOWS > 0
uniform vec4 studioShadow;
uniform float studioSlope;
float studioShade( sampler2D shadowMap, vec2 shadowMapSize, float shadowBias, vec4 shadowCoord ) {
	shadowCoord.xyz /= shadowCoord.w;
	shadowCoord.z += shadowBias;
	vec2 uv = shadowCoord.xy;
	float z = shadowCoord.z;
	// how the lit surface itself slopes away under the samples, so that it does not shade itself
	vec3 a = dFdx( shadowCoord.xyz ), b = dFdy( shadowCoord.xyz );
	float det = a.x * b.y - a.y * b.x;
	vec2 slope = abs( det ) > 1e-11 ? clamp( vec2( a.z * b.y - a.y * b.z, a.x * b.z - a.z * b.x ) / det, vec2( - studioSlope ), vec2( studioSlope ) ) : vec2( 0.0 );
	if ( uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0 || z > 1.0 ) return 1.0;
	float turn = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ) * 6.2831853;
	vec2 dir = vec2( cos( turn ), sin( turn ) );
	const mat2 spin = mat2( -0.73737, 0.67549, -0.67549, -0.73737 ); // the golden angle
	float blockers = 0.0, gap = 0.0;
	for ( int k = 0; k < ${SHADOW_PROBES}; k ++ ) {
		vec2 off = dir * studioShadow.x * ( float( k ) / ${SHADOW_PROBES}.0 );
		float dz = z + dot( off, slope ) - texture2D( shadowMap, uv + off ).r;
		if ( dz > 0.0 ) { blockers += 1.0; gap += min( dz, studioShadow.y ); }
		dir = spin * dir;
	}
	if ( blockers < 0.5 ) return 1.0;
	float radius = clamp( studioShadow.z * gap / blockers, 1.18 / shadowMapSize.x, studioShadow.w );
	float lit = 0.0;
	for ( int k = 0; k < ${SHADOW_TAPS}; k ++ ) {
		vec2 off = dir * radius * sqrt( ( float( k ) + 0.4 ) / ${SHADOW_TAPS}.0 );
		lit += step( z + dot( off, slope ), texture2D( shadowMap, uv + off ).r );
		dir = spin * dir;
	}
	return lit / ${SHADOW_TAPS}.0;
}
#endif
`

// A neighbour contributes only if it rises above the receiver's tangent plane.
// Read the material colour before tone mapping. One disk gives both the broad
// contact term and a depth-aware average of the much narrower key shadow.
// Twelve samples cannot cover the wide disk: taken at the same places for every pixel they draw each neighbour's
// outline twelve times over, as bands. So every pixel of a 4 by 4 block turns the pattern by its own sixteenth of a
// turn and starts it at its own radius, and `settle` then averages the block: 192 samples for the price of twelve.
const distance = /* glsl */ `
  uniform sampler2D depth;
  uniform vec2 pixel, clipRange;
  uniform float span;
  uniform bool parallel;
  varying vec2 uv0;
  float distanceAt(vec2 p) {
    float d = texture(depth, p).r;
    float a = clipRange.x, b = clipRange.y;
    return parallel ? mix(a,b,d) : a*b / (b - d*(b-a));
  }`
const resolve = /* glsl */ `
  uniform sampler2D source, normals;
  ${distance}
  layout(location=0) out vec4 bounce;
  layout(location=1) out vec4 visibility;
  const int order[16] = int[16](0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5);

  void main() {
    float z = distanceAt(uv0);
    bounce = vec4(0.);
    visibility = vec4(1.);
    if (z >= clipRange.y-.01) return;
    float cell = span * pixel.y * (parallel ? 1. : z);
    // the mesh's own smooth normal: one rebuilt from depth is flat across each triangle, and shows them
    vec3 normal = normalize(texture(normals,uv0).xyz*2.-1.);
    float light = texture(source,uv0).a, weight = 1.;
    vec2 dir = vec2(.766044,.642788);
    ivec2 block = ivec2(gl_FragCoord.xy) & 3;
    float own = (float(order[block.x+4*block.y])+.5)/16.;
    vec2 wide = vec2(cos(6.2831853*own),sin(6.2831853*own));
    const mat2 spin = mat2(-.73737,.67549,-.67549,-.73737);
    for (int i=0; i<12; i++) {
      float t = (float(i)+.5)/12.;
      vec2 stepPx = dir * (1.+2.5*t);
      vec2 q = uv0 + pixel*stepPx;
      float w = exp(-.19*dot(stepPx,stepPx))*(1.-smoothstep(.012,.065,abs(distanceAt(q)-z)));
      light += texture(source,q).a*w;
      weight += w;
      dir = spin*dir;

      t = (float(i)+own)/12.;
      vec2 delta = wide * (.018 + min(.95,cell*80.)*t*t);
      wide = spin*wide;
      q = uv0 + delta*pixel/cell;
      if(any(greaterThan(abs(q-.5),vec2(.5)))) continue;
      vec3 ray = vec3(delta,z-distanceAt(q));
      float d2 = dot(ray,ray);
      float facing = max(0., (dot(normal,ray)-.009)*inversesqrt(d2)-.075);
      float amount = facing*(1.-smoothstep(.045,1.1,d2))/12.;
      vec4 donor = texture(source,q);
      bounce += vec4(donor.rgb*(.20+.80*donor.a),1.)*amount;
    }
    visibility.r = light/weight;
    bounce.a = min(.68,bounce.a*1.78);
  }`

// Averages the returned light over each pixel's 4 by 4 block (five across with the ends at half weight, so the
// block is centred), leaving out whatever does not lie on the pixel's own surface.
const settle = /* glsl */ `
  uniform sampler2D bounce, normals;
  ${distance}
  layout(location=0) out vec4 settled;
  void main() {
    float z = distanceAt(uv0);
    settled = vec4(0.);
    if (z >= clipRange.y-.01) return;
    float cell = span * pixel.y * (parallel ? 1. : z);
    vec3 normal = normalize(texture(normals,uv0).xyz*2.-1.);
    float reach = max(.012,cell), total = 0.;
    for (int j=-2; j<=2; j++) for (int i=-2; i<=2; i++) {
      vec2 o = vec2(i,j);
      vec2 q = uv0 + o*pixel;
      float off = abs(dot(normal,vec3(o*cell,z-distanceAt(q))));
      float w = (abs(i)==2?.5:1.)*(abs(j)==2?.5:1.)*(1.-smoothstep(reach,4.*reach,off));
      settled += w*texture(bounce,q);
      total += w;
    }
    settled /= total;
  }`

// Project reflections onto a finite room so that the same planar surface
// can see different parts of the softboxes along its length.
const environment = THREE.ShaderChunk.envmap_physical_pars_fragment.replace(
  'vec4 envMapColor = textureLod( envMap, envMapRotation * reflectVec,',
  `#if NUM_RECT_AREA_LIGHTS > 0
    vec3 point = (cameraPosition - vViewPosition*mat3(viewMatrix) - room.xyz) / room.w;
    float b = dot(point,reflectVec);
    reflectVec = point + reflectVec*(sqrt(max(.001,1.-dot(point,point)+b*b))-b);
  #endif
  vec4 envMapColor = textureLod( envMap, envMapRotation * reflectVec,`,
)

const lights = THREE.ShaderChunk.lights_fragment_begin
  .replace(
    /directLight\.color \*= \( directLight\.visible && receiveShadow \) \? getShadow\( directionalShadowMap[^;]+;/,
    `#if NUM_RECT_AREA_LIGHTS > 0
      directLight.color *= keyVisibility;
    #else
      $&
    #endif`,
  )
  .replace(
    'rectAreaLight = rectAreaLights[ i ];',
    `$&
    #if ( UNROLLED_LOOP_INDEX == 0 )
      rectAreaLight.color *= keyVisibility;
    #endif`,
  )

const daylight = /* glsl */ `
  #if NUM_RECT_AREA_LIGHTS > 0
    // The two buffers are coarser than the picture. Each of the four texels around this pixel counts by how near
    // it is and by whether it lies on this surface, so a neighbour's shadow does not leak over an edge in steps.
    vec2 screen = gl_FragCoord.xy * viewportInv;
    vec2 grid = screen/lowPixel - .5;
    vec2 part = fract(grid);
    vec2 corner = (floor(grid)+.5)*lowPixel;
    float lowCell = lowSpan * (isOrthographic ? 1. : vViewPosition.z);
    vec4 contact = vec4(0.);
    float keyVisibility = 0., lowTotal = 0.;
    for (int j=0; j<2; j++) for (int i=0; i<2; i++) {
      vec2 o = vec2(i,j);
      vec2 q = corner + o*lowPixel;
      float d = texture2D(lowDepth,q).r;
      float far = isOrthographic ? mix(lowClip.x,lowClip.y,d) : lowClip.x*lowClip.y/(lowClip.y-d*(lowClip.y-lowClip.x));
      float off = abs(dot(normal,vec3((o-part)*lowCell,vViewPosition.z-far))) + .5*lowCell;
      vec2 near = mix(1.-part,part,o);
      float w = (near.x*near.y+.02)/(off*off);
      contact += w*texture2D(returnedLight,q);
      keyVisibility += w*texture2D(visibleKey,q).r;
      lowTotal += w;
    }
    contact /= lowTotal;
    vec3 point = cameraPosition - vViewPosition*mat3(viewMatrix);
    float gate = smoothstep(-1.,1.,dot(point,studioFlag.xyz)+studioFlag.w);
    keyVisibility *= gate/lowTotal;
  #endif
  ${lights}
`

const deckReturn = /* glsl */ `
  #if NUM_RECT_AREA_LIGHTS == 0
    // a rig without lamps has no visibility pass: its caps are taken as lit all over
    float cone = clamp(1.65*material.roughness*material.roughness,.028,.88);
    float keyVisibility = 1.;
  #endif
    // Project the reflected ray from the metal towards the cap shoulders.
    // A rougher reflection covers a wider patch of the plan.
    if (well > .5) {
      float open = smoothstep(.06,.29,grainPoint.y);
      reflectedLight.directSpecular *= .04*open;
      reflectedLight.directDiffuse *= .2*open;
      radiance *= .12*open;
      iblIrradiance *= open;
    } else if (abs(grainPoint.y-.27)<.001 && local.y>.85) {
      vec3 ray = reflect(-geometryViewDir,geometryNormal)*grainBasis;
      float travel = .19/max(.14,ray.y);
      vec2 coord = (grainPoint.xz+ray.xz*travel)/deckSize;
      float lod = log2(1.+48.*cone*travel);
      vec4 key = textureLod(caps,coord,lod);
      float cover = key.a * float(all(lessThan(abs(coord-.5),vec2(.5))));
      radiance = mix(radiance,key.rgb*(.1+.26*keyVisibility),.76*cover);
      reflectedLight.directSpecular *= 1.-.65*cover;
      iblIrradiance += key.rgb*(.21*cover);
    }`

const indirect = /* glsl */ `
  #include <lights_fragment_maps>
  #if NUM_RECT_AREA_LIGHTS > 0
    // Suppress direct highlights in tight creases. The rougher the
    // receiver, the more of the broad return goes into its reflection.
    float cone = clamp(1.65*material.roughness*material.roughness,.028,.88);
    float openSky = 1.-contact.a;
    reflectedLight.directSpecular *= openSky;
    reflectedLight.directDiffuse *= 1.-.54*contact.a;
    iblIrradiance = iblIrradiance*openSky + PI*.38*contact.rgb;
    radiance = radiance*openSky + (.16+.5*cone)*contact.rgb;
  #endif`

function metalField() {
  // Independent channels for slope, roughness and brightness. Mipmapping
  // averages out the individual pits when the board recedes.
  const data = new Uint8Array(256 * 256 * 4)
  let seed = 521
  for (let i = 0; i < data.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    data[i] = seed >>> 24
  }
  const t = new THREE.DataTexture(data, 256, 256)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.generateMipmaps = true
  t.minFilter = THREE.LinearMipmapLinearFilter
  t.magFilter = THREE.LinearFilter
  t.needsUpdate = true
  return t
}

// The body's finish belongs to the metal, not to a lighting: every rig shows it.
const finish = /* glsl */ `
  #include <normal_fragment_maps>
    vec3 local = normalize(normal * grainBasis);
    vec3 weights = pow(abs(local),vec3(4.));
    weights /= dot(weights,vec3(1.));
    vec3 p = grainPoint / (256.*.0032);
    vec4 a = field(p,weights);
    vec4 b = field(mat3(.8,0.,.6,0.,1.,0.,-.6,0.,.8)*p*2.35,weights);
    float footprint = min(length(dFdx(p)),length(dFdy(p)))*256.;
    vec4 pits = a*clamp(footprint,.75,5.2) + .54*b*clamp(2.35*footprint,1.05,9.);
    vec3 slope = pits.xyz*.026;
    normal = normalize(normal + grainBasis*(slope-local*dot(slope,local)));
    float pigment = 1.-smoothstep(.08,.58,max3(diffuseColor.rgb));
    diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.817),.055*pigment)*(1.+.12*pits.a);
    roughnessFactor = clamp(.405+.03*pigment+.046*pits.b,.17,.85);
    metalnessFactor = .84-.09*pigment;
    // The thin cut around the top of the shell exposes brighter metal.
    float edge = smoothstep(.221,.25,grainPoint.y)*(1.-smoothstep(.261,.27,grainPoint.y))*(1.-well);
    roughnessFactor = mix(roughnessFactor,.177,edge);
    metalnessFactor = mix(metalnessFactor,.985,edge);
    diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.88),edge*.84);`

type Shader = THREE.WebGLProgramParametersWithUniforms

export class AreaLighting {
  private field = metalField()
  private caps = new THREE.CanvasTexture(document.createElement('canvas'))
  // what the lens sees, coarser: colour with the key's visibility, then the smooth normal, and the depth
  private source = new THREE.WebGLRenderTarget(1, 1, { count: 2, depthTexture: new THREE.DepthTexture(1, 1) })
  private filtered = new THREE.WebGLRenderTarget(1, 1, { count: 2, depthBuffer: false, type: THREE.HalfFloatType })
  private settled = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false, type: THREE.HalfFloatType })
  private uniforms = {
    studioFlag: { value: new THREE.Vector4() },
    studioShadow: { value: new THREE.Vector4() },
    studioSlope: { value: 1 },
    room: { value: new THREE.Vector4() },
    viewportInv: { value: new THREE.Vector2() },
    visibleKey: { value: this.filtered.textures[1] },
    returnedLight: { value: this.settled.texture },
    lowDepth: { value: this.source.depthTexture },
    lowPixel: { value: new THREE.Vector2(1, 1) },
    lowClip: { value: new THREE.Vector2(0.1, 400) },
    lowSpan: { value: 1 },
    metalField: { value: this.field },
    caps: { value: this.caps },
    deckSize: { value: new THREE.Vector2() },
  }
  // what both passes are told about the coarse picture: one set, shared
  private low = {
    depth: { value: this.source.depthTexture },
    normals: { value: this.source.textures[1] },
    pixel: { value: new THREE.Vector2() },
    clipRange: { value: new THREE.Vector2() },
    span: { value: 1 },
    parallel: { value: false },
  }
  private pass = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>) =>
    new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: { ...this.low, ...uniforms },
      vertexShader: 'varying vec2 uv0; void main(){uv0=uv;gl_Position=vec4(position.xy,0.,1.);}',
      fragmentShader,
      depthWrite: false,
      depthTest: false,
    })
  private filter = this.pass(resolve, { source: { value: this.source.texture } })
  private smooth = this.pass(settle, { bounce: { value: this.filtered.texture } })
  private quad = new FullScreenQuad(this.filter)
  private donors = new Map<THREE.MeshStandardMaterial, THREE.ShadowMaterial>()

  // Orthographic proxy of the keys for reflections in the deck. Store only
  // the plan and colour, so hidden keys still contribute when viewed edge on.
  paint(layout: Layout, kit: KitState) {
    const canvas = this.caps.image as HTMLCanvasElement
    const px = 24
    const w = Math.ceil(layout.width * px), h = Math.ceil(layout.height * px)
    // A texture keeps the size it was first sent at. Another layout is another size, so the old one is let go:
    // otherwise the new plan is written into the old one's room and the last board's keys stay in what is left over.
    if (canvas.width !== w || canvas.height !== h) this.caps.dispose()
    canvas.width = w
    canvas.height = h
    this.uniforms.deckSize.value.set(canvas.width / px, canvas.height / px)
    const ctx = canvas.getContext('2d')!
    ctx.scale(px, px)
    for (const k of layout.keys) {
      const [x, y] = rotatePoint(k.x + k.w / 2, k.y + k.h / 2, k.r, k.rx, k.ry)
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate((k.r * Math.PI) / 180)
      ctx.fillStyle = colorOf(kit, k.id).hex
      ctx.beginPath()
      ctx.roundRect(-k.w / 2 + 0.09, -k.h / 2 + 0.09, k.w - 0.18, k.h - 0.18, 0.11)
      ctx.fill()
      ctx.restore()
    }
    this.caps.flipY = false
    this.caps.colorSpace = THREE.SRGBColorSpace
    this.caps.needsUpdate = true
  }

  aim(centre: THREE.Vector3, scale: number, soft: number, width: number, range: number, normal: THREE.Vector3, offset: number) {
    const u = this.uniforms
    u.room.value.set(centre.x, centre.y, centre.z, 3300 * scale)
    u.studioFlag.value.set(normal.x, normal.y, normal.z, offset)
    u.studioShadow.value.set(
      (soft * 49.9 * scale) / width,
      (354 * scale) / range,
      (0.2022 * soft * range) / width,
      (84 * scale) / width,
    )
    u.studioSlope.value = (2.3 * width) / range
  }

  bind(object: THREE.Object3D, metal?: THREE.MeshStandardMaterial) {
    object.traverse((o) => {
      const m = (o as THREE.Mesh).material
      if (!(m instanceof THREE.MeshStandardMaterial)) return
      m.customProgramCacheKey = () => (m === metal ? 'area-metal' : 'area')
      m.onBeforeCompile = (shader: Shader) => {
        Object.assign(shader.uniforms, this.uniforms)
        shader.fragmentShader =
          `
          uniform vec4 room, studioFlag;
          uniform vec2 viewportInv, lowPixel, lowClip;
          uniform float lowSpan;
          uniform sampler2D visibleKey, returnedLight, lowDepth;
        ` +
          shader.fragmentShader
            .replace('#include <envmap_physical_pars_fragment>', environment)
            .replace('#include <lights_fragment_begin>', daylight)
            .replace('#include <lights_fragment_maps>', indirect)
        if (m !== metal) return
        const varying = 'varying vec3 grainPoint; varying mat3 grainBasis; varying float well;\n'
        shader.vertexShader =
          'attribute float recess; ' +
          varying +
          shader.vertexShader.replace('#include <begin_vertex>', '$&\ngrainPoint=position;grainBasis=normalMatrix;well=recess;')
        shader.fragmentShader =
          varying +
          `
          uniform sampler2D metalField, caps;
          uniform vec2 deckSize;
          vec4 field(vec3 p,vec3 w) {
            return 2.*(w.x*texture2D(metalField,p.yz)+w.y*texture2D(metalField,p.xz)+w.z*texture2D(metalField,p.xy))-1.;
          }
        ` +
          shader.fragmentShader
            .replace('#include <normal_fragment_maps>', finish)
            .replace('#include <lights_fragment_end>', deckReturn + '\n#include <lights_fragment_end>')
      }
    })
  }

  private donor(m: THREE.MeshStandardMaterial) {
    let mask = this.donors.get(m)
    if (!mask) {
      mask = new THREE.ShadowMaterial({ transparent: false, toneMapped: false, blending: THREE.NoBlending })
      mask.color = m.color
      mask.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, this.uniforms)
        shader.vertexShader = 'varying vec3 keyNormal;\n' + shader.vertexShader.replace('#include <defaultnormal_vertex>', '$&\nkeyNormal = transformedNormal;')
        shader.fragmentShader =
          'varying vec3 keyNormal;\nlayout(location = 1) out highp vec4 keySlope;\n' +
          shader.fragmentShader.replace('#include <shadowmask_pars_fragment>', STUDIO_PARS).replace(
            /gl_FragColor = vec4\( color,[^;]+;/,
            `
            DirectionalLightShadow s = directionalLightShadows[0];
            float vis = studioShade(directionalShadowMap[0],s.shadowMapSize,s.shadowBias,vDirectionalShadowCoord[0]);
            gl_FragColor = vec4(color,vis);
            keySlope = vec4(normalize(keyNormal)*(gl_FrontFacing ? .5 : -.5)+.5,1.);`,
          )
      }
      this.donors.set(m, mask)
      m.addEventListener('dispose', () => {
        this.donors.get(m)?.dispose()
        this.donors.delete(m)
      })
    }
    return mask
  }

  prepare(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera | THREE.OrthographicCamera,
    size: THREE.Vector2,
  ) {
    const limit = size.x * size.y > 9e6 ? 1700 : 1220
    const ratio = Math.min(1, limit / Math.max(size.x, size.y))
    const w = Math.round(size.x * ratio),
      h = Math.round(size.y * ratio)
    this.source.setSize(w, h)
    this.filtered.setSize(w, h)
    this.settled.setSize(w, h)
    this.uniforms.viewportInv.value.set(1 / size.x, 1 / size.y)
    const u = this.low
    u.pixel.value.set(1 / w, 1 / h)
    u.clipRange.value.set(camera.near, camera.far)
    u.parallel.value = camera instanceof THREE.OrthographicCamera
    u.span.value = camera instanceof THREE.OrthographicCamera ? camera.top - camera.bottom : 2 * Math.tan((camera.fov * Math.PI) / 360)
    this.uniforms.lowPixel.value.copy(u.pixel.value)
    this.uniforms.lowClip.value.copy(u.clipRange.value)
    this.uniforms.lowSpan.value = u.span.value / h

    const hidden: THREE.Mesh[] = [],
      painted: [THREE.Mesh, THREE.MeshStandardMaterial][] = []
    const background = scene.background
    try {
      scene.background = null
      scene.traverseVisible((o) => {
        if (!(o instanceof THREE.Mesh)) return
        const m = o.material
        if (m instanceof THREE.MeshStandardMaterial && !m.transparent) {
          painted.push([o, m])
          o.material = this.donor(m)
        } else if (!o.castShadow) {
          hidden.push(o)
          o.visible = false
        }
      })
      renderer.setRenderTarget(this.source)
      renderer.render(scene, camera)
    } finally {
      for (const [mesh, m] of painted) mesh.material = m
      for (const mesh of hidden) mesh.visible = true
      scene.background = background
    }
    renderer.setRenderTarget(this.filtered)
    this.quad.material = this.filter
    this.quad.render(renderer)
    renderer.setRenderTarget(this.settled)
    this.quad.material = this.smooth
    this.quad.render(renderer)
  }

  dispose() {
    this.source.dispose()
    this.filtered.dispose()
    this.settled.dispose()
    this.filter.dispose()
    this.smooth.dispose()
    this.quad.dispose()
    this.field.dispose()
    this.caps.dispose()
    for (const m of this.donors.values()) m.dispose()
    this.donors.clear()
  }
}
