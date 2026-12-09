// Kero Office, baked: the rooftop loft is rendered in Blender (scripts/blender/build_rooftop.py)
// from a fixed orthographic camera, once per time of day. Here the same camera is rebuilt in
// three.js, the render is shown as a backdrop, and the six animals are real 3D models walking
// on the floor plan that Blender wrote next to the picture (public/live/scenes/rooftop-office.json).
// Furniture hides the animals through invisible depth-only boxes ("occluders").
import { NavGrid, type Circle, type Rect } from './nav'
import { charUrl } from '@/lib/live/assets'
import type { Anchor, CharMood, Daypart, World } from './world'
import type { TeamDef, TeamId } from '@/lib/live/teams'

type Any = any
type Spot3 = [number, number, number]
type Office = {
  spots: {
    desks: Array<{ x: number; z: number; seat: Spot3; wave: Spot3; team: boolean }>
    lounge: Spot3[]
    meetSeats: Spot3[]
    meetDoor?: [number, number]
    inbox: Spot3
    deskSitY: number
    meetSitY: number
    /** the bake has stools at the two table ends too (build_rooftop.py, after 2026-12-07) */
    meetEndStools?: boolean
  }
  obstacles: number[][]
  walkable: Array<Array<[number, number]>>
  teamDesks: number[]
  bounds: number[]
  occluders: number[][]
  /** phone: on tall screens, frame this point and keep at least this many metres across (029: the roof grew) */
  camera: { ortho_scale: number; target: number[]; offset: number[]; phone?: { target: number[]; width: number } }
}
/** `via`: seats sit inside furniture, so they are entered and left through a free point next to them */
type Goal = { x: number; z: number; face: number; clip: string; lift: number; key: string; via?: [number, number] }
type Char = {
  id: TeamId
  index: number
  root: Any
  shadow: Any
  mixer: Any
  clips: Record<string, Any>
  action: Any
  clip: string
  x: number
  z: number
  face: number
  lift: number
  path: Array<[number, number]>
  leave: [number, number] | null
  goal: Goal
  arrived: boolean
  mood: CharMood
  /** seconds spent trying to walk without getting anywhere (blocked, queueing, pushed back) */
  stuck: number
  /** where it stood last frame, and its smoothed real speed (m/s): the walk clip plays only while it really moves */
  px: number
  pz: number
  speed: number
  /** a last resort after a long jam: until then, slide past other animals instead of being pushed back */
  ghostUntil: number
  retryAt: number
  fails: number
  replanAt: number
  holdUntil: number
  wanderAt: number
  ready: boolean
}

const CHAR_H = 1.25
const SPEED = 0.95
const WALK_RATE = 2.3 // the walk clip is a slow stroll: play it faster to match SPEED
const BODY_R = 0.3
// personal space between two people (Animal Crossing / Sims style): bodies never overlap, walkers steer
// around each other and queue at doors instead of walking through whoever is in the way
const SEP = 0.62
// a seated animal is tucked into its chair or stool: walkers may pass a little closer (the meeting room walkway
// behind the stools is only just wide enough). Planned routes keep a bit more than this, so nobody is pushed back.
const SEP_SEATED = 0.46
const LOOK = 1.1
/** how far back from the middle of a meeting stool an animal sits (metres) */
const MEET_BACK = 0.12
/** a stool along the table (baked); the two at the ends face along it */
const sideSeat = (s: Spot3) => Math.abs(Math.sin(s[2])) > 0.5
// how far the roof turns either way from the default corner view: 45°, i.e. until one of the two back walls
// (arched windows / neon) faces the camera square on. Past that the walls' unbuilt outer sides would show.
const ORBIT_MAX = Math.PI / 4
const IMAGE: Record<Daypart, string> = { dawn: 'morning', day: 'morning', dusk: 'dusk', night: 'night' }
const LIGHT: Record<Daypart, { hemi: number; sky: number; ground: number; key: number; keyColor: number; edge: number }> = {
  dawn: { hemi: 1.8, sky: 0xfff0d6, ground: 0xd9b488, key: 2.2, keyColor: 0xffdc9c, edge: 0xf6e2bd },
  day: { hemi: 1.8, sky: 0xfff0d6, ground: 0xd9b488, key: 2.2, keyColor: 0xffdc9c, edge: 0xf6e2bd },
  dusk: { hemi: 1.7, sky: 0xe6b4d0, ground: 0xc98a66, key: 1.7, keyColor: 0xffb48a, edge: 0x8f7fb0 },
  night: { hemi: 1.0, sky: 0x5a6ab0, ground: 0xb07850, key: 1.5, keyColor: 0xffb070, edge: 0x141a3c },
}

async function loadThree() {
  const [THREE, gltf] = await Promise.all([import('three'), import('three/examples/jsm/loaders/GLTFLoader.js')])
  return { THREE: THREE as Any, GLTFLoader: gltf.GLTFLoader as Any }
}

/**
 * `real3d`: draw the roof as the real mesh (scripts/blender/bake_export.py: one mesh, Cycles lighting in
 * its vertex colours) instead of a flat picture, so the camera can orbit and zoom. Otherwise the
 * pre-rendered backdrop is used.
 */
export async function createBakedWorld(container: HTMLElement, teams: TeamDef[], real3d = false, startDaypart: Daypart = 'dusk'): Promise<World> {
  const [{ THREE, GLTFLoader }, office] = await Promise.all([
    loadThree(),
    fetch('/live/scenes/rooftop-office.json').then((r) => r.json() as Promise<Office>),
  ])
  const S = office.spots
  const renderer = new THREE.WebGLRenderer({ antialias: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.outputColorSpace = THREE.SRGBColorSpace
  container.appendChild(renderer.domElement)
  Object.assign(renderer.domElement.style, { width: '100%', height: '100%', display: 'block', touchAction: 'none' })
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(LIGHT[startDaypart].edge)

  // ── the Blender camera ──
  const W = office.camera.ortho_scale
  const HH = (W * 9) / 16
  const target = new THREE.Vector3(office.camera.target[0], office.camera.target[1], office.camera.target[2])
  const offset = new THREE.Vector3(office.camera.offset[0], office.camera.offset[1], office.camera.offset[2])
  const camera = new THREE.OrthographicCamera(-W / 2, W / 2, HH / 2, -HH / 2, 1, 400)
  camera.position.copy(target).add(offset)
  camera.lookAt(target)
  camera.updateMatrixWorld()
  const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0)
  const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1)
  const orbit = { az: 0, taz: 0 } // drag to turn the roof (real3d only)
  const centre = new THREE.Vector3()
  const arm = new THREE.Vector3()
  const YAXIS = new THREE.Vector3(0, 1, 0)
  const view = { cx: 0, cy: 0, zoom: 1, tx: 0, ty: 0, tzoom: 1 } // pan (metres on the picture plane) and zoom

  // ── backdrop: the render, on a plane far behind everything, exactly filling the Blender frame ──
  const loader = new THREE.TextureLoader()
  const bgMat = new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false, depthWrite: false, toneMapped: false })
  const bg = new THREE.Mesh(new THREE.PlaneGeometry(W, HH), bgMat)
  bg.position.copy(target).addScaledVector(offset.clone().normalize(), -120)
  bg.quaternion.copy(camera.quaternion)
  bg.renderOrder = -10
  bg.visible = !real3d
  scene.add(bg)
  // start in the current time of day: starting at dusk and fading over meant a 3.5 s afternoon flash on every visit
  let daypart: Daypart = startDaypart
  let shown = ''
  const mobile = Math.min(window.innerWidth, window.innerHeight) < 520
  function loadImage() {
    const name = IMAGE[daypart]
    if (name === shown || real3d) return
    shown = name
    const use = (src: string, then?: () => void) =>
      loader.load(src, (tex: Any) => {
        if (shown !== name || disposed) return tex.dispose()
        tex.colorSpace = THREE.SRGBColorSpace
        tex.anisotropy = 4
        bgMat.map?.dispose()
        bgMat.map = tex
        bgMat.needsUpdate = true
        then?.()
      })
    use(`/live/scenes/office-${name}-1280.webp`, mobile ? undefined : () => use(`/live/scenes/office-${name}.webp`))
  }

  // ── furniture hides what is behind it ──
  const hide = new THREE.MeshBasicMaterial({ colorWrite: false })
  for (const [x0, z0, x1, z1, h] of real3d ? [] : office.occluders) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, h, z1 - z0), hide)
    m.position.set((x0 + x1) / 2, h / 2, (z0 + z1) / 2)
    m.renderOrder = -5
    scene.add(m)
  }

  const hemi = new THREE.HemisphereLight(0xffffff, 0xffffff, 1)
  const key = new THREE.DirectionalLight(0xffffff, 1)
  key.position.set(8, 14, 12)
  scene.add(hemi, key)
  function applyLight() {
    const L = LIGHT[daypart]
    hemi.color.setHex(L.sky)
    hemi.groundColor.setHex(L.ground)
    hemi.intensity = L.hemi
    key.color.setHex(L.keyColor)
    key.intensity = L.key
    scene.background.setHex(L.edge)
    loadImage()
    if (real3d) void fadeTo(IMAGE[daypart])
  }

  // ── the real roof: one mesh, lighting baked into vertex colours ──
  // time of day: the mesh keeps two colour sets and cross-fades between them; the sky's colours, its sun or
  // moon, stars and clouds fade along
  const SKY: Record<string, { a: number; b: number; c: number; d: number; orb: number[]; orbCol: number; cloud: number; cloudA: number; stars: number }> = {
    morning: { a: 0xf6e2bd, b: 0xffe2a8, c: 0xdfe6ea, d: 0x9cc6ee, orb: [0.8, 0.86, 0.04], orbCol: 0xffe9a0, cloud: 0xfff6e2, cloudA: 0.95, stars: 0 },
    dusk: { a: 0xf0b4ac, b: 0xffd29a, c: 0xdc98b4, d: 0x6a5a9c, orb: [0.27, 0.8, 0.055], orbCol: 0xffe2a6, cloud: 0xffd4c0, cloudA: 0.85, stars: 0 },
    night: { a: 0x3c4276, b: 0x4a4a86, c: 0x2a3266, d: 0x10153a, orb: [0.83, 0.88, 0.04], orbCol: 0xf3efd9, cloud: 0x4a5796, cloudA: 0.55, stars: 1 },
  }
  const sky0 = SKY[IMAGE[daypart]]
  const skyU: Record<string, { value: Any }> = {
    a: { value: new THREE.Color(sky0.a) }, b: { value: new THREE.Color(sky0.b) }, c: { value: new THREE.Color(sky0.c) }, d: { value: new THREE.Color(sky0.d) },
    orb: { value: new THREE.Vector3(sky0.orb[0], sky0.orb[1], sky0.orb[2]) }, orbCol: { value: new THREE.Color(sky0.orbCol) },
    cloudCol: { value: new THREE.Color(sky0.cloud) }, cloudA: { value: sky0.cloudA }, stars: { value: sky0.stars }, time: { value: 0 }, aspect: { value: 1.78 },
  }
  const roofFade = { value: 0 }
  // lightmap (2026-12): the roof top's light as a texture, sharp where the vertex colours blur; one per daypart
  const lmA = { value: null as Any }
  const lmB = { value: null as Any }
  const lmOn = { value: 0 }
  let lmSize = 0
  let lmNext: Any = null
  const texLoader = new THREE.TextureLoader()
  function loadLm(name: string): Promise<Any> {
    return new Promise((ok) =>
      texLoader.load(`/live/scenes/office-${name}-lm${mobile ? '-2k' : ''}.webp`, (t: Any) => {
        t.colorSpace = THREE.NoColorSpace // baked display colours, used as they are (like the vertex colours)
        t.anisotropy = 4
        ok(t)
      }, undefined, () => ok(null)),
    )
  }
  let roofGeo: Any = null
  let colShown = ''
  let fading: { to: string; t: number } | null = null
  const tmpCol = new THREE.Color()
  async function fadeTo(name: string) {
    if (!roofGeo || name === colShown || fading?.to === name) return
    const [buf, lm] = await Promise.all([
      fetch(`/live/scenes/office-${name}.col`).then((r) => r.arrayBuffer()),
      lmSize ? loadLm(name) : Promise.resolve(null),
    ])
    if (disposed || name !== IMAGE[daypart]) return lm?.dispose()
    roofGeo.setAttribute('bcol', new THREE.BufferAttribute(new Uint8Array(buf), 3, true))
    if (lm && lmA.value && lmOn.value) lmB.value = lm
    else {
      lmOn.value = 0 // no lightmap on one side of the fade: fade the vertex colours, switch the lightmap on after
      lmNext = lm
    }
    fading = { to: name, t: 0 }
  }
  function stepFade(dt: number) {
    skyU.time.value += dt
    skyU.aspect.value = vw / vh
    if (!fading) return
    fading.t = Math.min(1, fading.t + dt / 3.5)
    const k = fading.t * fading.t * (3 - 2 * fading.t)
    roofFade.value = k
    const from = SKY[colShown]
    const to = SKY[fading.to]
    for (const key of ['a', 'b', 'c', 'd'] as const) skyU[key].value.setHex(from[key]).lerp(tmpCol.setHex(to[key]), k)
    skyU.orbCol.value.setHex(from.orbCol).lerp(tmpCol.setHex(to.orbCol), k)
    skyU.cloudCol.value.setHex(from.cloud).lerp(tmpCol.setHex(to.cloud), k)
    skyU.cloudA.value = from.cloudA + (to.cloudA - from.cloudA) * k
    skyU.stars.value = from.stars + (to.stars - from.stars) * k
    // the old sun sets while the new one (or the moon) rises
    const down = k < 0.5
    const o = down ? from.orb : to.orb
    const dip = down ? k * 2 : (1 - k) * 2
    skyU.orb.value.set(o[0], o[1] - dip * 0.35, o[2])
    if (fading.t >= 1) {
      roofGeo.setAttribute('acol', roofGeo.getAttribute('bcol'))
      if (lmNext) {
        if (lmA.value !== lmNext) lmA.value?.dispose()
        lmA.value = lmB.value = lmNext
        lmOn.value = 1
        lmNext = null
      } else if (lmB.value && lmB.value !== lmA.value) {
        lmA.value?.dispose()
        lmA.value = lmB.value
      }
      roofFade.value = 0
      colShown = fading.to
      fading = null
    }
  }
  if (real3d) {
    const sky = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        depthTest: false,
        depthWrite: false,
        uniforms: skyU,
        vertexShader: 'varying vec2 v; void main(){ v = uv; gl_Position = vec4(position.xy, 1.0, 1.0); }',
        fragmentShader:
          'uniform vec3 a; uniform vec3 b; uniform vec3 c; uniform vec3 d; uniform vec3 orb; uniform vec3 orbCol; uniform vec3 cloudCol; uniform float cloudA; uniform float stars; uniform float time; uniform float aspect; varying vec2 v;' +
          ' float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }' +
          ' float puff(vec2 p, vec2 o, float w){ vec2 q = (p - o) / w; float m = 0.55 - length(q - vec2(-0.75, 0.0));' +
          ' m = max(m, 0.75 - length(q - vec2(-0.1, 0.22))); m = max(m, 0.6 - length(q - vec2(0.6, 0.05))); m = max(m, 0.4 - length(q - vec2(1.15, -0.08)));' +
          ' return smoothstep(0.0, 0.08, m) * smoothstep(-0.34, -0.27, q.y); }' +
          ' void main(){ float t = v.y; vec3 k = t < 0.6 ? mix(a, b, t / 0.6) : t < 0.8 ? mix(b, c, (t - 0.6) / 0.2) : mix(c, d, (t - 0.8) / 0.2);' +
          ' vec2 p = vec2(v.x * aspect, v.y);' +
          ' if (stars > 0.01) { vec2 g = floor(p * 90.0); float r = h(g); float tw = 0.6 + 0.4 * sin(time * 2.0 + r * 40.0); vec2 f = fract(p * 90.0) - 0.5; k += stars * step(0.985, r) * smoothstep(0.22, 0.0, length(f)) * tw * smoothstep(0.55, 0.8, v.y); }' +
          ' float od = length(p - vec2(orb.x * aspect, orb.y)); k = mix(k, orbCol, smoothstep(orb.z, orb.z - 0.004, od)); k += orbCol * 0.35 * smoothstep(orb.z * 3.5, orb.z, od);' +
          ' float cl = 0.0; float dr = time * 0.004;' +
          ' cl = max(cl, puff(p, vec2(fract(0.12 + dr) * (aspect + 0.6) - 0.3, 0.9), 0.075));' +
          ' cl = max(cl, puff(p, vec2(fract(0.45 + dr * 0.7) * (aspect + 0.6) - 0.3, 0.83), 0.095));' +
          ' cl = max(cl, puff(p, vec2(fract(0.7 + dr * 1.2) * (aspect + 0.6) - 0.3, 0.94), 0.06));' +
          ' cl = max(cl, puff(p, vec2(fract(0.9 + dr * 0.5) * (aspect + 0.6) - 0.3, 0.87), 0.08));' +
          ' k = mix(k, cloudCol, cl * cloudA); gl_FragColor = vec4(k, 1.0); }',
      }),
    )
    sky.frustumCulled = false
    sky.renderOrder = -20
    scene.add(sky)
    const [buf, colBuf] = await Promise.all([
      fetch('/live/scenes/office.kom').then((r) => r.arrayBuffer()),
      fetch(`/live/scenes/office-${IMAGE[daypart]}.col`).then((r) => r.arrayBuffer()),
    ])
    colShown = IMAGE[daypart]
    const dv = new DataView(buf)
    const hl = dv.getUint32(4, true)
    const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, hl)))
    let o = 8 + hl
    const nv = head.verts + head.glassVerts
    const pos = new Uint16Array(buf, o, nv * 3)
    o += nv * 6
    o += (4 - ((nv * 6) % 4)) % 4
    const tile = new Uint8Array(buf, o, head.verts)
    o += head.verts + ((4 - (head.verts % 4)) % 4)
    const idx = new Uint32Array(buf, o, head.tris * 3)
    o += head.tris * 12
    const gidx = new Uint32Array(buf, o, head.glassTris * 3)
    o += head.glassTris * 12
    lmSize = head.lm || 0
    const luv = lmSize ? new Uint16Array(buf, o, head.verts * 2) : new Uint16Array(head.verts * 2).fill(65535)
    const lo = new THREE.Vector3(head.min[0], head.min[1], head.min[2])
    const span = new THREE.Vector3(head.max[0] - head.min[0], head.max[1] - head.min[1], head.max[2] - head.min[2])
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(pos.subarray(0, head.verts * 3), 3, true))
    geo.setAttribute('acol', new THREE.BufferAttribute(new Uint8Array(colBuf), 3, true))
    geo.setAttribute('bcol', new THREE.BufferAttribute(new Uint8Array(colBuf), 3, true))
    roofGeo = geo
    geo.setAttribute('tile', new THREE.BufferAttribute(tile, 1, false))
    geo.setAttribute('luv', new THREE.BufferAttribute(luv, 2, true))
    if (lmSize)
      void loadLm(colShown).then((t) => {
        if (!t || disposed) return t?.dispose()
        if (fading) return t.dispose() // a fade is on: it brings its own lightmap
        lmA.value = lmB.value = t
        lmOn.value = 1
      })
    geo.setIndex(new THREE.BufferAttribute(idx, 1))
    const T = (i: number, k: string) => head.tiles[String(i)]?.[k] ?? (k === 'w' || k === 'h' ? 1 : k === 'm' || k === 'off' ? 0 : [1, 1, 1])
    const v3 = (k: string) => [1, 2, 3].map((i) => new THREE.Vector3(...(T(i, k) as number[])))
    const v4 = [1, 2, 3].map((i) => new THREE.Vector4(T(i, 'w'), T(i, 'h'), T(i, 'm'), T(i, 'off')))
    const roof = new THREE.Mesh(
      geo,
      new THREE.ShaderMaterial({
        uniforms: { lmA, lmB, lmOn, fade: roofFade, lo: { value: lo }, span: { value: span }, dims: { value: v4 }, c1: { value: v3('c1') }, c2: { value: v3('c2') }, seam: { value: v3('seam') }, mean: { value: v3('mean') } },
        vertexShader:
          'attribute vec3 acol; attribute vec3 bcol; attribute float tile; attribute vec2 luv; uniform float fade; uniform vec3 lo; uniform vec3 span; varying vec3 vC; varying vec3 vP; varying float vT; varying vec2 vU; varying float vL;' +
          ' void main(){ vec3 p = lo + position * span; vP = p; vC = mix(acol, bcol, fade); vT = tile; vL = luv.x < 0.99999 ? 1.0 : 0.0; vU = luv * (65535.0 / 65534.0);' +
          ' gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }',
        fragmentShader:
          'uniform vec4 dims[3]; uniform vec3 c1[3]; uniform vec3 c2[3]; uniform vec3 seam[3]; uniform vec3 mean[3]; uniform sampler2D lmA; uniform sampler2D lmB; uniform float lmOn; uniform float fade;' +
          ' varying vec3 vC; varying vec3 vP; varying float vT; varying vec2 vU; varying float vL;' +
          ' void main(){ vec3 col = vC; int t = int(vT + 0.5);' +
          ' if (lmOn > 0.5 && vL > 0.5) col = mix(texture2D(lmA, vU).rgb, texture2D(lmB, vU).rgb, fade);' +
          ' if (t > 0) { vec3 n = normalize(cross(dFdx(vP), dFdy(vP))); vec4 d = dims[t - 1];' +
          ' vec2 p = t == 1 ? vec2(abs(n.x) > 0.5 ? -vP.z : vP.x, vP.y) : vec2(vP.x, -vP.z);' +
          ' float row = floor(p.y / d.y); float x = p.x + mod(row, 2.0) * d.w * d.x; float bx = floor(x / d.x);' +
          ' vec2 f = vec2(x - bx * d.x, p.y - row * d.y); float e = min(min(f.x, d.x - f.x), min(f.y, d.y - f.y));' +
          ' float r = fract(sin(dot(vec2(bx, row), vec2(12.9898, 78.233))) * 43758.5453);' +
          // seams thinner than a pixel fade out instead of breaking up into dotted lines (2026-12)
          ' float aa = max(fwidth(e), 0.003); float seamW = clamp(d.z / (2.0 * aa), 0.0, 1.0);' +
          ' vec3 k = mix(mix(c1[t - 1], c2[t - 1], r), seam[t - 1], seamW * (1.0 - smoothstep(d.z * 0.5 - aa, d.z * 0.5 + aa, e)));' +
          ' col *= k / mean[t - 1]; }' +
          ' gl_FragColor = vec4(col, 1.0); }',
      }),
    )
    roof.frustumCulled = false
    scene.add(roof)
    if (head.glassVerts) {
      const g = new Float32Array(head.glassVerts * 3)
      for (let i = 0; i < head.glassVerts * 3; i++) g[i] = head.min[i % 3] + (pos[head.verts * 3 + i] / 65535) * (head.max[i % 3] - head.min[i % 3])
      const gg = new THREE.BufferGeometry()
      gg.setAttribute('position', new THREE.BufferAttribute(g, 3))
      gg.setIndex(new THREE.BufferAttribute(gidx, 1))
      const glass = new THREE.Mesh(gg, new THREE.MeshBasicMaterial({ color: 0xb9b0ee, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide }))
      glass.renderOrder = 5
      scene.add(glass)
    }
  }

  // ── floor plan ──
  const [bx0, bz0, bx1, bz1] = office.bounds
  const nav = new NavGrid(bx1 - bx0, bz1 - bz0, bx0, bz0, 0.1)
  nav.freeRadius = 0.42 // lounge spots stand close to furniture; seats use their own entry points instead
  const rects: Rect[] = office.obstacles.map(([x0, z0, x1, z1]) => ({ x0, z0, x1, z1 }))
  // the grid rounds every footprint outwards by up to a cell, so pad a little less than the body radius
  nav.rebuild(rects, BODY_R - 0.09, office.walkable)

  // ── animals ──
  const gltf = new GLTFLoader()
  const shadowGeo = new THREE.CircleGeometry(0.36, 24)
  const shadowMat = new THREE.MeshBasicMaterial({ color: 0x1a0f14, transparent: true, opacity: 0.22, depthWrite: false })
  const lounge = S.lounge.map((s, i) => ({ s, i }))
  // meeting stools at the two table ends (not in the bake: those were standing spots), drawn like the baked ones
  for (const s of S.meetEndStools ? [] : S.meetSeats) {
    if (sideSeat(s)) continue
    const legs = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.4, 14), new THREE.MeshLambertMaterial({ color: 0x7a5233 }))
    legs.position.set(s[0], 0.2, s[1])
    const top = new THREE.Mesh(new THREE.SphereGeometry(0.27, 16, 10), new THREE.MeshLambertMaterial({ color: 0xb98a5e }))
    top.scale.set(1, 0.38, 1)
    top.position.set(s[0], 0.46, s[1])
    scene.add(legs, top)
  }

  const taken: Record<string, TeamId> = {}
  let meeting = false
  let disposed = false

  function deskOf(i: number) {
    return S.desks[office.teamDesks[i % office.teamDesks.length]]
  }
  function loungeGoal(c: Char, avoid?: string): Goal {
    // not a taken spot, and not shoulder to shoulder with someone else's (the animals are a metre wide)
    const gap = (s: Spot3) => Math.min(...chars.filter((o) => o !== c).map((o) => Math.hypot(o.goal.x - s[0], o.goal.z - s[1])))
    const open = lounge.filter(({ s, i }) => (!taken[`l${i}`] || taken[`l${i}`] === c.id) && `l${i}` !== avoid)
    const free = open.filter(({ s }) => gap(s) > 1.35)
    // none left with room around it: the one with the most room, never a spot someone already has
    const pick = free[Math.floor(Math.random() * free.length)] ?? open.sort((a, b) => gap(b.s) - gap(a.s))[0] ?? lounge[c.index % lounge.length]
    const clip = c.mood === 'idle' ? ['standing_relax', 'play_mobile_game', 'idle'][Math.floor(Math.random() * 3)] : 'idle'
    return { x: pick.s[0], z: pick.s[1], face: pick.s[2], clip, lift: 0, key: `l${pick.i}` }
  }
  function goalFor(c: Char): Goal {
    if (meeting) {
      // everyone sits (Jason 12-07: two stood on stools and two stood at the table ends). The side stools are
      // in the bake; the two ends get the stools added below. An animal sits on the back half of its stool: the
      // heads are big, and on the middle of it a head hangs over the table.
      const s = S.meetSeats[c.index % S.meetSeats.length]
      const side = sideSeat(s)
      const back = side ? MEET_BACK : MEET_BACK * 0.5
      const via: [number, number] | undefined = side ? [s[0] - Math.sin(s[2]) * 0.62, s[1] - Math.cos(s[2]) * 0.62] : undefined
      return { x: s[0] - Math.sin(s[2]) * back, z: s[1] - Math.cos(s[2]) * back, face: s[2], clip: 'sit_talk', lift: S.meetSitY, key: `m${c.index}`, via }
    }
    const d = deskOf(c.index)
    if (c.mood === 'working') return { x: d.seat[0], z: d.seat[1], face: d.seat[2], clip: 'sit_idle', lift: S.deskSitY, key: `d${c.index}`, via: [d.wave[0], d.wave[1]] }
    // waiting on Jason: still at its own desk, sitting, but talking and gesturing instead of quietly working
    if (c.mood === 'alert') return { x: d.seat[0], z: d.seat[1], face: d.seat[2], clip: 'sit_talk', lift: S.deskSitY, key: `d${c.index}`, via: [d.wave[0], d.wave[1]] }
    return loungeGoal(c)
  }
  /** Animals to plan around: everyone standing or sitting still; with `crowd`, also anyone walking close by. */
  function others(c: Char, crowd = false): Circle[] {
    return chars
      .filter((o) => o !== c && o.ready && (o.arrived || (crowd && Math.hypot(o.x - c.x, o.z - c.z) < 4)))
      .map((o) => ({ x: o.x, z: o.z, r: o.lift > 0.05 ? SEP_SEATED + 0.04 : SEP + 0.02 }))
  }
  function route(c: Char, crowd = false) {
    // out of a seat through its side, across the floor on the nav grid, into the next seat through its side
    const head: Array<[number, number]> = c.leave ? [c.leave] : []
    const from = c.leave ?? [c.x, c.z]
    const to: [number, number] = c.goal.via ?? [c.goal.x, c.goal.z]
    // already out on open floor: the route may not start by cutting through the corner of a table
    const sf = c.leave || !nav.open(from[0], from[1]) ? nav.freeRadius : 0.12
    // around anyone standing still if there is room; otherwise plan as if they were not there and let the
    // give-way rule in step() sort it out, rather than freezing because a doorway is occupied
    let p: Array<[number, number]> | null =
      nav.find(from[0], from[1], to[0], to[1], others(c, crowd), sf) ?? nav.find(from[0], from[1], to[0], to[1], [], sf)
    if (!p && !c.leave) {
      // pushed into a footprint (or it grew round it): step out onto the nearest open floor first
      const out = nav.nearestOpen(c.x, c.z)
      const q = out && nav.find(out[0], out[1], to[0], to[1])
      if (out && q) p = [out, ...q]
    }
    if (!p) {
      // no way through right now: wait and try again, never cut through furniture. A lounge spot nobody can
      // reach: pick another. Only a seat that stays unreachable for many seconds gets the straight line.
      c.fails++
      c.retryAt = t + 1
      c.path = c.fails > 8 ? [...head, to, [c.goal.x, c.goal.z]] : []
      if (c.fails > 2 && c.goal.key.startsWith('l')) {
        c.fails = 0
        send(c, loungeGoal(c, c.goal.key))
      }
      return
    }
    c.fails = 0
    c.path = [...head, ...p]
    if (c.goal.via) c.path.push([c.goal.x, c.goal.z])
  }
  function send(c: Char, g: Goal) {
    if (c.goal.key === g.key && (c.arrived || c.path.length)) {
      c.goal = g
      if (c.arrived) play(c, g.clip)
      return
    }
    delete taken[c.goal.key]
    taken[g.key] = c.id
    c.leave = c.arrived && c.goal.via ? c.goal.via : c.leave
    c.goal = g
    c.arrived = false
    c.stuck = 0
    route(c)
  }
  function play(c: Char, name: string, rate = 1) {
    const clip = c.clips[name] ?? c.clips.idle
    if (!clip || !c.mixer) return
    if (c.clip === name) {
      if (c.action) c.action.timeScale = rate
      return
    }
    const next = c.mixer.clipAction(clip)
    next.reset()
    next.timeScale = rate
    next.play()
    if (c.action) c.action.crossFadeTo(next, 0.25, false)
    c.action = next
    c.clip = name
  }

  const chars: Char[] = teams.map((t, index) => {
    const start = S.lounge[(index * 2 + 1) % S.lounge.length]
    const root = new THREE.Group()
    const shadow = new THREE.Mesh(shadowGeo, shadowMat)
    shadow.rotation.x = -Math.PI / 2
    scene.add(root, shadow)
    const c: Char = {
      id: t.id, index, root, shadow, mixer: null, clips: {}, action: null, clip: '',
      x: start[0], z: start[1], face: start[2], lift: 0, path: [],
      goal: { x: start[0], z: start[1], face: start[2], clip: 'idle', lift: 0, key: `s${index}` },
      leave: null, retryAt: 0, fails: 0,
      stuck: 0, px: start[0], pz: start[1], speed: 0, ghostUntil: 0,
      arrived: true, mood: 'idle', replanAt: 0, holdUntil: 0, wanderAt: 20 + Math.random() * 25, ready: false,
    }
    gltf.load(charUrl(t.animal), (g: Any) => {
      if (disposed) return
      const model = g.scene
      const box = new THREE.Box3().setFromObject(model)
      const k = CHAR_H / (box.max.y - box.min.y)
      model.scale.setScalar(k)
      model.position.y = -box.min.y * k
      model.traverse((o: Any) => {
        if (o.isMesh) o.frustumCulled = false
      })
      root.add(model)
      c.mixer = new THREE.AnimationMixer(model)
      for (const a of g.animations) c.clips[a.name] = a
      c.ready = true
      play(c, 'idle')
      send(c, goalFor(c))
    })
    return c
  })

  // ── view ──
  let vw = 1
  let vh = 1
  function resize() {
    if (!container.isConnected) return // kept aside while the mail page is open (Live.tsx): keep the view as it was
    const nw = Math.max(1, container.clientWidth)
    const nh = Math.max(1, container.clientHeight)
    if (nw === vw && nh === vh) return // back from the mail page at the same size: the camera stays where it was
    vw = nw
    vh = nh
    renderer.setSize(vw, vh, false)
    restPan()
    if (!focusId) {
      view.tx = view.cx = rest.x
      view.ty = view.cy = rest.y
    }
    applyView()
  }
  // tall screens: the roof is too wide to fit, so they frame the desks (office.camera.phone) at a fixed width
  const phone = office.camera.phone
  const minHalf = phone ? phone.width / 2 : (W / 2) * 0.62
  const rest = { x: 0, y: 0 }
  function restPan() {
    rest.x = rest.y = 0
    if (!phone || (HH / 2) * (vw / vh) >= minHalf) return
    v.set(phone.target[0], phone.target[1], phone.target[2]).sub(target)
    rest.x = v.dot(right)
    rest.y = v.dot(up)
  }
  function applyView() {
    const a = vw / vh
    // wide screens: the full width, cropping top and bottom; tall screens: fill the height but never
    // show less than `minHalf` either side (the rest of the canvas takes the sky colour)
    const hw = (a >= 16 / 9 ? W / 2 : Math.max((HH / 2) * a, minHalf)) / view.zoom
    const hh = hw / a
    camera.left = -hw
    camera.right = hw
    camera.top = hh
    camera.bottom = -hh
    centre.copy(target).addScaledVector(right, view.cx).addScaledVector(up, view.cy)
    arm.copy(offset).applyAxisAngle(YAXIS, orbit.az)
    camera.position.copy(centre).add(arm)
    camera.lookAt(centre)
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    if (real3d) {
      right.setFromMatrixColumn(camera.matrixWorld, 0)
      up.setFromMatrixColumn(camera.matrixWorld, 1)
    }
  }
  const ro = new ResizeObserver(resize)
  ro.observe(container)

  const v = new THREE.Vector3()
  function toScreen(x: number, y: number, z: number): [number, number] {
    v.set(x, y, z).project(camera)
    return [(v.x * 0.5 + 0.5) * vw, (-v.y * 0.5 + 0.5) * vh]
  }
  let focusId: TeamId | null = null
  function setFocus(id: TeamId | null) {
    focusId = id
    if (!id) {
      view.tx = rest.x
      view.ty = rest.y
      view.tzoom = 1
      orbit.taz = 0
    } else view.tzoom = 2.4
  }

  let pick: (id: TeamId | null) => void = () => {}
  let frame: (anchors: Record<TeamId, Anchor>) => void = () => {}
  // ── input ──
  // Like a life-sim camera: one finger / left mouse drags the view around, two fingers pinch to zoom around
  // the fingers (and twist to turn the roof, real3d), the wheel / trackpad pinch zooms towards the cursor,
  // right-drag or shift-drag turns the roof. A release keeps a little glide. A tap picks a character.
  const el = renderer.domElement
  const ZOOM_MIN = 0.8
  const ZOOM_MAX = mobile ? 6 : 5
  const pts = new Map<number, { x: number; y: number }>()
  let down: { x: number; y: number; az: number; moved: boolean; turn: boolean } | null = null
  let pinch: { d: number; ang: number; mx: number; my: number } | null = null
  let gestured = false // a second finger joined: this touch sequence never picks
  const fling = { vx: 0, vy: 0, at: 0 } // px / s of the last drag, for the glide after release
  /** Half the view width (picture-plane metres) at zoom 1. */
  function baseHalf() {
    const a = vw / vh
    return a >= 16 / 9 ? W / 2 : Math.max((HH / 2) * a, minHalf)
  }
  function clampPan() {
    view.tx = Math.max(-W / 2, Math.min(W / 2, view.tx))
    view.ty = Math.max(-HH / 2, Math.min(HH / 2, view.ty))
  }
  /** The user moved the camera: stop following a character. */
  function takeOver() {
    if (focusId) {
      focusId = null
      view.tx = view.cx
      view.ty = view.cy
    }
  }
  function local(e: { clientX: number; clientY: number }) {
    const r = el.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  /** Move the view so the picture follows the finger by (dx, dy) CSS pixels; snap = no easing lag. */
  function panBy(dx: number, dy: number, snap: boolean) {
    const mpp = (2 * baseHalf()) / view.tzoom / vw // metres per CSS pixel
    view.tx -= dx * mpp
    view.ty += dy * mpp
    clampPan()
    if (snap) {
      view.cx = view.tx
      view.cy = view.ty
    }
  }
  /** Zoom by `factor`, keeping the point under (px, py) where it is. */
  function zoomAt(px: number, py: number, factor: number, snap: boolean) {
    const z0 = view.tzoom
    const z1 = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z0 * factor))
    if (z1 === z0) return
    const a = vw / vh
    const nx = (px / vw) * 2 - 1
    const ny = 1 - (py / vh) * 2
    const dh = baseHalf() * (1 / z0 - 1 / z1)
    view.tx += nx * dh
    view.ty += (ny * dh) / a
    view.tzoom = z1
    clampPan()
    if (snap) {
      view.zoom = view.tzoom
      view.cx = view.tx
      view.cy = view.ty
    }
  }
  function twoFingers() {
    const [a, b] = [...pts.values()]
    return { d: Math.hypot(a.x - b.x, a.y - b.y), ang: Math.atan2(b.y - a.y, b.x - a.x), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 }
  }
  function onDown(e: PointerEvent) {
    el.setPointerCapture?.(e.pointerId)
    pts.set(e.pointerId, local(e))
    fling.vx = fling.vy = 0
    if (pts.size === 1) {
      gestured = false
      pinch = null
      const turn = e.pointerType === 'mouse' && (e.button === 2 || e.shiftKey)
      down = { x: e.clientX, y: e.clientY, az: orbit.taz, moved: false, turn }
    } else if (pts.size === 2) {
      // second finger: from now on this is a pinch / twist, never a tap
      gestured = true
      down = null
      pinch = twoFingers()
      takeOver()
    }
  }
  function onMove(e: PointerEvent) {
    const prev = pts.get(e.pointerId)
    if (!prev) return
    const p = local(e)
    pts.set(e.pointerId, p)
    if (pinch && pts.size >= 2) {
      const g = twoFingers()
      panBy(g.mx - pinch.mx, g.my - pinch.my, true)
      if (pinch.d > 10 && g.d > 10) zoomAt(g.mx, g.my, g.d / pinch.d, true)
      if (real3d) {
        let da = g.ang - pinch.ang
        if (da > Math.PI) da -= 2 * Math.PI
        if (da < -Math.PI) da += 2 * Math.PI
        orbit.taz = Math.max(-ORBIT_MAX, Math.min(ORBIT_MAX, orbit.taz - da))
      }
      pinch = g
      return
    }
    if (!down || gestured) return
    if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) down.moved = true
    if (!down.moved) return
    if (down.turn) {
      if (real3d) orbit.taz = Math.max(-ORBIT_MAX, Math.min(ORBIT_MAX, down.az - (e.clientX - down.x) * 0.005))
      return
    }
    takeOver()
    const dx = p.x - prev.x
    const dy = p.y - prev.y
    panBy(dx, dy, true)
    const now = performance.now()
    const dt = Math.max(1, now - fling.at) / 1000
    fling.at = now
    fling.vx = fling.vx * 0.6 + (dx / dt) * 0.4
    fling.vy = fling.vy * 0.6 + (dy / dt) * 0.4
  }
  function onWheel(e: WheelEvent) {
    e.preventDefault()
    const p = local(e)
    // trackpad pinch arrives as ctrl+wheel with small deltas; a mouse wheel notch is ~100
    const k = e.ctrlKey ? 0.01 : 0.0015
    const dy = Math.max(-100, Math.min(100, e.deltaY))
    takeOver()
    zoomAt(p.x, p.y, Math.exp(-dy * k), false)
  }
  function onUp(e: PointerEvent) {
    if (!pts.delete(e.pointerId)) return
    if (pts.size < 2) pinch = null
    if (pts.size > 0) return
    const tap = down && !down.moved && !gestured && e.type === 'pointerup'
    // a flick keeps gliding; a drag that stopped before letting go does not
    if (!down?.moved || down.turn || performance.now() - fling.at > 80) fling.vx = fling.vy = 0
    down = null
    if (tap) onPointer(e)
  }
  function stepFling(dt: number) {
    if (Math.abs(fling.vx) + Math.abs(fling.vy) < 20 || pts.size) return
    panBy(fling.vx * dt, fling.vy * dt, true)
    const decay = Math.exp(-dt * 5)
    fling.vx *= decay
    fling.vy *= decay
  }
  // iOS Safari zooms the whole page on a pinch even with maximum-scale=1; the canvas handles it instead
  const noGesture = (e: Event) => e.preventDefault()
  el.addEventListener('pointerdown', onDown)
  el.addEventListener('pointermove', onMove)
  el.addEventListener('pointerup', onUp)
  el.addEventListener('pointercancel', onUp)
  el.addEventListener('wheel', onWheel, { passive: false })
  el.addEventListener('contextmenu', noGesture)
  el.addEventListener('gesturestart', noGesture)
  function onPointer(e: PointerEvent) {
    const px = local(e).x
    const py = local(e).y
    let best: TeamId | null = null
    let bd = 1e9
    const reach = ((CHAR_H * 0.55) / (camera.top - camera.bottom)) * vh
    for (const c of chars) {
      const [sx, sy] = toScreen(c.x, c.lift + CHAR_H * 0.5, c.z)
      const d = Math.hypot(sx - px, sy - py)
      if (d < reach && d < bd) {
        bd = d
        best = c.id
      }
    }
    pick(best)
  }

  // ── frame ──
  const clock = new THREE.Clock()
  let raf = 0
  let t = 0
  function step(c: Char, dt: number) {
    if (!c.ready) return
    if (!c.arrived) {
      // getting up first: settle to the floor before walking off
      if (c.lift > 0.02 && c.path.length) c.lift = Math.max(0, c.lift - dt * 1.6)
      let blocked = false
      if (!c.path.length && t > c.retryAt) route(c)
      const next = t < c.holdUntil ? undefined : c.path[0]
      let blocker: Char | null = null
      if (next) {
        const dx = next[0] - c.x
        const dz = next[1] - c.z
        const dist = Math.hypot(dx, dz)
        const len = dist || 1
        // look ahead: a walker in front going the same way -> fall in behind it (queue); one coming the other
        // way -> both keep right; someone standing or sitting in the way -> plan a way around them
        let slow = 1
        let side = 0
        const fx = dx / len
        const fz = dz / len
        const ghost = t < c.ghostUntil
        for (const o of chars) {
          if (o === c || !o.ready || ghost) continue
          const ox = o.x - c.x
          const oz = o.z - c.z
          const d = Math.hypot(ox, oz)
          const ahead = ox * fx + oz * fz
          if (d > LOOK || ahead < 0.05) continue
          const lateral = Math.abs(-ox * fz + oz * fx)
          if (lateral > SEP + 0.1) continue // passing to one side: no conflict
          if (o.arrived) {
            if (o.lift > 0.05) continue // seated at a desk or stool: the seat's footprint is already off the grid
            if (d < SEP + 0.25) {
              blocked = true
              blocker = o
              if (t > c.replanAt) {
                c.replanAt = t + 1.2
                route(c) // someone stopped in the way: go around
              }
            }
            continue
          }
          const odx = o.path[0] ? o.path[0][0] - o.x : 0
          const odz = o.path[0] ? o.path[0][1] - o.z : 0
          const ol = Math.hypot(odx, odz) || 1
          const along = (odx * fx + odz * fz) / ol
          if (along > 0.3) {
            // same direction: keep a body's length behind it
            slow = Math.min(slow, Math.max(0, (d - SEP) / (LOOK - SEP)))
          } else {
            // head-on or crossing: step to the right; the higher index also gives way if it is too close
            side += 1 - d / LOOK
            if (o.index < c.index && d < SEP + 0.2) {
              blocked = true
              blocker = o
            }
          }
        }
        // blocked or queueing: stand and wait (the clip follows the real speed, see animate()). It never
        // pushes on into someone: unstick() below sorts out a jam that lasts.
        if (!blocked && slow >= 0.15) {
          const stepLen = SPEED * dt * Math.max(slow, 0.35)
          if (dist <= stepLen) {
            c.x = next[0]
            c.z = next[1]
            c.path.shift()
            c.leave = null
          } else {
            c.x += fx * stepLen
            c.z += fz * stepLen
          }
          if (side > 0) {
            // sidestep right of the walking direction, only onto open floor
            const k = Math.min(side, 1) * SPEED * 0.6 * dt
            const sx = c.x + fz * k
            const sz = c.z - fx * k
            if (nav.open(sx, sz)) {
              c.x = sx
              c.z = sz
            }
          }
          turn(c, Math.atan2(dx, dz), dt * 9)
        }
        // trying to walk but getting nowhere (waiting, queueing, or pushed back by separate())
        if (c.speed < 0.15) c.stuck += dt
        else c.stuck = Math.max(0, c.stuck - dt * 2)
        if (c.stuck > 1.5 && t > c.replanAt) {
          c.replanAt = t + 1.5
          route(c, true) // try another way, around the walkers close by too
        }
        if (c.stuck > 4.5) unstick(c, blocker)
      }
      if (!c.path.length && Math.hypot(c.x - c.goal.x, c.z - c.goal.z) < 0.05) {
        c.arrived = true
        play(c, c.goal.clip)
      }
    } else {
      if (focusId !== c.id) turn(c, c.goal.face, dt * 7)
      c.lift += (c.goal.lift - c.lift) * Math.min(1, dt * 6)
      if (!meeting && c.mood !== 'working' && c.mood !== 'alert' && t > c.wanderAt) {
        c.wanderAt = t + 25 + Math.random() * 40
        if (Math.random() < (c.mood === 'idle' ? 0.8 : 0.3)) send(c, loungeGoal(c))
      }
    }
    c.root.position.set(c.x, c.lift, c.z)
    c.root.rotation.y = c.face
    c.shadow.position.set(c.x, 0.03, c.z)
    c.shadow.visible = c.lift < 0.1
    c.mixer.update(dt)
    // picked: it turns to you. The whole body turns (a standing animal all the way, a seated one swivels its
    // chair up to 50 degrees); bending only the neck smears the face on these big-headed models.
    if (focusId === c.id && c.arrived) {
      const camYaw = Math.atan2(camera.position.x - c.x, camera.position.z - c.z)
      if (c.lift < 0.05) turn(c, camYaw, dt * 6)
      else {
        let d = camYaw - c.goal.face
        while (d > Math.PI) d -= 2 * Math.PI
        while (d < -Math.PI) d += 2 * Math.PI
        turn(c, c.goal.face + Math.max(-0.87, Math.min(0.87, d)), dt * 5)
      }
      c.root.rotation.y = c.face
    }
  }
  // a jam that re-planning didn't solve (two animals each waiting for the other, or someone idling in a
  // doorway): someone loafing in the lounge strolls off, a walker headed for the lounge picks another spot,
  // and only as a last resort does the walker slip past the others for a moment
  function unstick(c: Char, blocker: Char | null) {
    c.stuck = 0
    const near = blocker ?? chars.filter((o) => o !== c && o.ready).sort((a, b) => Math.hypot(a.x - c.x, a.z - c.z) - Math.hypot(b.x - c.x, b.z - c.z))[0]
    if (near && near.arrived && near.lift < 0.05 && near.goal.key.startsWith('l') && focusId !== near.id) {
      send(near, loungeGoal(near, near.goal.key))
      return
    }
    if (c.goal.key.startsWith('l') && c.path.length > 1) {
      send(c, loungeGoal(c, c.goal.key))
      return
    }
    // someone walking the other way in a narrow spot: pull over to the side, let it by, then carry on
    if (near && !near.arrived && pullOver(c, near)) return
    c.ghostUntil = t + 2
    route(c)
  }
  function pullOver(c: Char, o: Char): boolean {
    const ahead = o.path[0] ?? [o.x, o.z]
    let best: [number, number] | null = null
    let score = 0.9 // must end up clearly out of its way
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2
      for (const r of [0.7, 1.1, 1.5]) {
        const x = c.x + Math.sin(a) * r
        const z = c.z + Math.cos(a) * r
        if (!nav.open(x, z) || !clearLine(c.x, c.z, x, z)) continue
        // distance from the other's line of travel (its position to its next waypoint)
        const sx = ahead[0] - o.x
        const sz = ahead[1] - o.z
        const L = sx * sx + sz * sz || 1
        const u = Math.max(0, Math.min(1, ((x - o.x) * sx + (z - o.z) * sz) / L))
        const off = Math.hypot(x - (o.x + sx * u), z - (o.z + sz * u)) - r * 0.1
        if (off > score && chars.every((q) => q === c || Math.hypot(q.x - x, q.z - z) > SEP)) {
          score = off
          best = [x, z]
        }
      }
    }
    if (!best) return false
    c.path = [best]
    c.retryAt = t + Math.hypot(best[0] - c.x, best[1] - c.z) / SPEED + 1.5
    c.replanAt = c.retryAt
    return true
  }
  function clearLine(x0: number, z0: number, x1: number, z1: number) {
    const n = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 0.05)
    for (let i = 1; i <= n; i++) if (!nav.open(x0 + ((x1 - x0) * i) / n, z0 + ((z1 - z0) * i) / n)) return false
    return true
  }
  // the walk clip plays only while an animal really moves, at a pace that matches its speed: no running on the spot
  function animate(dt: number) {
    for (const c of chars) {
      if (!c.ready) continue
      const v = dt > 0 ? Math.hypot(c.x - c.px, c.z - c.pz) / dt : 0
      c.px = c.x
      c.pz = c.z
      c.speed += (v - c.speed) * Math.min(1, dt * 10)
      c.root.position.set(c.x, c.lift, c.z)
      c.shadow.position.set(c.x, 0.03, c.z)
      if (c.arrived) continue
      // still in its seat, waiting for its turn to get up: it keeps sitting
      if (c.lift > 0.05 && c.speed < 0.12) continue
      if (c.speed > 0.3 || (c.clip === 'walk' && c.speed > 0.12)) play(c, 'walk', WALK_RATE * Math.min(1.15, Math.max(0.55, c.speed / SPEED)))
      else play(c, 'idle')
    }
  }
  // bodies are solid: push overlapping people apart (a seated or standing one stays put, a walker gives way),
  // never onto furniture or off the floor
  function separate() {
    for (let i = 0; i < chars.length; i++) {
      const a = chars[i]
      if (!a.ready) continue
      for (let j = i + 1; j < chars.length; j++) {
        const b = chars[j]
        if (!b.ready) continue
        if (a.arrived && b.arrived) continue
        if (t < a.ghostUntil || t < b.ghostUntil) continue
        const dx = b.x - a.x
        const dz = b.z - a.z
        const d = Math.hypot(dx, dz)
        const sep = a.lift > 0.05 || b.lift > 0.05 ? SEP_SEATED : SEP
        if (d >= sep) continue
        const nx = d > 1e-4 ? dx / d : Math.cos(i + j)
        const nz = d > 1e-4 ? dz / d : Math.sin(i + j)
        const over = sep - d
        const fixedA = a.arrived || a.lift > 0.05
        const fixedB = b.arrived || b.lift > 0.05
        const wa = fixedA ? 0 : fixedB ? 1 : 0.5
        // if one side is up against a wall or furniture, the other takes the whole push
        const movedA = nudge(a, -nx * over * wa, -nz * over * wa)
        const movedB = nudge(b, nx * over * (1 - wa), nz * over * (1 - wa))
        if (!movedA && wa > 0 && !fixedB) nudge(b, nx * over * wa, nz * over * wa)
        if (!movedB && wa < 1 && !fixedA) nudge(a, -nx * over * (1 - wa), -nz * over * (1 - wa))
      }
    }
  }
  function nudge(c: Char, dx: number, dz: number): boolean {
    if (!dx && !dz) return true
    // only onto open floor, and not while easing into a seat (that last step is inside the furniture's footprint)
    if (c.goal.via && c.path.length <= 1) return false
    if (!nav.open(c.x + dx, c.z + dz)) return false
    c.x += dx
    c.z += dz
    return true
  }
  function turn(c: Char, to: number, k: number) {
    let d = to - c.face
    while (d > Math.PI) d -= 2 * Math.PI
    while (d < -Math.PI) d += 2 * Math.PI
    c.face += d * Math.min(1, k)
  }
  const anchors = {} as Record<TeamId, Anchor>
  let paused = false
  function tick() {
    if (paused) return
    raf = requestAnimationFrame(tick)
    const dt = Math.min(0.05, clock.getDelta())
    t += dt
    for (const c of chars) step(c, dt)
    separate()
    animate(dt)
    if (real3d) stepFade(dt)
    stepFling(dt)
    if (focusId) {
      const c = chars.find((x) => x.id === focusId)
      if (c) {
        v.set(c.x, 0.7, c.z).sub(target)
        view.tx = v.dot(right)
        view.ty = v.dot(up)
      }
    }
    const k = Math.min(1, dt * 5)
    view.cx += (view.tx - view.cx) * k
    view.cy += (view.ty - view.cy) * k
    view.zoom += (view.tzoom - view.zoom) * k
    orbit.az += (orbit.taz - orbit.az) * k
    applyView()
    renderer.render(scene, camera)
    for (const c of chars) {
      const [x, y] = toScreen(c.x, c.lift + CHAR_H + 0.12, c.z)
      anchors[c.id] = { x, y, visible: c.ready }
    }
    frame(anchors)
  }
  applyLight()
  resize()
  tick()

  return {
    setMoods(m) {
      for (const c of chars) {
        const mood = m[c.id]
        if (!mood || mood === c.mood) continue
        c.mood = mood
        if (c.ready && !meeting) send(c, goalFor(c))
      }
    },
    setMeeting(on) {
      if (on === meeting) return
      meeting = on
      // everyone heading the same way at once jams the door. Going in, the seats deepest in the room fill
      // first so nobody squeezes past someone already seated; coming out, the ones nearest the door go first.
      const door = office.spots.meetDoor ?? [S.meetSeats[0][0], S.meetSeats[0][1]]
      const ready = chars.filter((c) => c.ready)
      // how deep a seat is: the walking distance from the door (the stools at the table ends and the far side
      // are reached along the walkway behind the near side's stools, so those must fill first)
      const depth = (c: Char) => {
        const g = on ? goalFor(c) : c.goal
        const to = g.via ?? [g.x, g.z]
        const p = nav.find(door[0], door[1], to[0], to[1])
        if (!p) return Math.hypot(to[0] - door[0], to[1] - door[1]) * 1.5
        let len = 0
        let at: [number, number] = door
        for (const q of p) {
          len += Math.hypot(q[0] - at[0], q[1] - at[1])
          at = q
        }
        return len
      }
      ready.sort((a, b) => (on ? depth(b) - depth(a) : depth(a) - depth(b)))
      let atDoor = -1
      ready.forEach((c, k) => {
        if (on) {
          // reach the door about a second after the one before (walking routes are ~1.3x the straight line)
          const toDoor = (Math.hypot(c.x - door[0], c.z - door[1]) * 1.3) / SPEED
          atDoor = Math.max(atDoor < 0 ? 0 : atDoor + 1.1, t + toDoor)
          c.holdUntil = Math.max(t, atDoor - toDoor)
        } else c.holdUntil = t + k * 0.6
        send(c, goalFor(c))
      })
    },
    setWeather() {},
    pause(on) {
      if (on === paused) return
      paused = on
      if (on) return cancelAnimationFrame(raf)
      clock.getDelta() // drop the time spent away, so nobody jumps across the roof
      resize()
      tick()
    },
    setDaypart(d) {
      if (d === daypart) return
      daypart = d
      applyLight()
    },
    focus: setFocus,
    home() {
      setFocus(null)
    },
    onPick(fn) {
      pick = fn
    },
    onFrame(fn) {
      frame = fn
    },
    dispose() {
      disposed = true
      cancelAnimationFrame(raf)
      ro.disconnect()
      el.removeEventListener('pointerdown', onDown)
      el.removeEventListener('pointermove', onMove)
      el.removeEventListener('pointerup', onUp)
      el.removeEventListener('pointercancel', onUp)
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('contextmenu', noGesture)
      el.removeEventListener('gesturestart', noGesture)
      bgMat.map?.dispose()
      renderer.dispose()
      renderer.domElement.remove()
    },
  }
}
