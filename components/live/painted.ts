import { NavGrid, type Rect } from './nav'
import type { PaintedScene } from './scenes/rooftop'
import type { CharMood, Daypart, World, Anchor } from './world'
import type { Animal, TeamDef, TeamId, Weather } from '@/lib/live/teams'

// Kero Office, painted: the room is an illustration (docs/art/scenes) and the
// animals are hand-painted sprites in the same style (public/live/sprites).
// A calibrated projection (floor homography + vertical scale, see
// scenes/rooftop.ts) puts their feet on the painted floor and sizes them with
// the picture's perspective; invisible depth-only boxes stand in for desks and
// sofas so an animal behind a desk is hidden by it. The view is fixed: the
// whole room fits the screen (phones get a centred crop), nothing scrolls.

type Any = any

/** public/live/sprites/<animal>.json: frames in the atlas (px) and the foot point of each */
type Pose = 'stand' | 'walk' | 'sit' | 'wave'
type SpriteMeta = {
  w: number
  h: number
  /** pixel height of the standing pose, which is drawn STAND_M metres tall */
  standPx: number
  frames: Record<Pose, { x: number; y: number; w: number; h: number; fx: number; fy: number }>
}
// chibi proportions: drawn bigger than "real", like the animals in the concept art
const STAND_M = 1.35

const POSE_FOR: Record<CharMood, Pose> = { working: 'sit', idle: 'stand', sleeping: 'stand', planned: 'stand', alert: 'wave' }

const VERT = `
uniform vec4 feet;      // clip-space position of the feet
uniform vec2 size;      // quad size in NDC
uniform vec2 anchor;    // foot point inside the frame (0..1, from left / bottom)
uniform float flip;
uniform vec4 uvRect;    // u0, v0, u1, v1
varying vec2 vUv;
void main() {
  vec2 c = position.xy; // x in -0.5..0.5, y in 0..1
  float fx = c.x + 0.5;
  vec2 off = vec2((fx - anchor.x) * size.x * (flip > 0.5 ? -1.0 : 1.0), (c.y - anchor.y) * size.y);
  gl_Position = feet + vec4(off * feet.w, 0.0, 0.0);
  vUv = vec2(mix(uvRect.x, uvRect.z, fx), mix(uvRect.y, uvRect.w, c.y));
}`
const FRAG = `
uniform sampler2D map;
uniform vec3 tint;
varying vec2 vUv;
void main() {
  vec4 c = texture2D(map, vUv);
  if (c.a < 0.03) discard;
  gl_FragColor = vec4(c.rgb * tint, c.a);
  #include <colorspace_fragment>
}`
const SHADOW_FRAG = `
uniform vec3 tint;
varying vec2 vUv;
void main() {
  vec2 d = (vUv - 0.5) * 2.0;
  float r = dot(d, d);
  if (r > 1.0) discard;
  gl_FragColor = vec4(0.12, 0.07, 0.05, 0.32 * (1.0 - r));
}`

async function loadThree() {
  return { THREE: (await import('three')) as Any }
}

type Spot = { x: number; z: number; face: number; kind: 'desk' | 'lounge' | 'wave' | 'meet'; taken?: TeamId }

// picture tint and light per time of day (the painting itself is dusk)
const TINT: Record<Daypart, { bg: [number, number, number]; hemi: number; key: number; keyColor: number }> = {
  dawn: { bg: [1.04, 0.97, 0.95], hemi: 1.5, key: 1.6, keyColor: 0xffc9a8 },
  day: { bg: [1.12, 1.1, 1.08], hemi: 1.9, key: 2.0, keyColor: 0xfff1dc },
  dusk: { bg: [1, 1, 1], hemi: 1.5, key: 1.7, keyColor: 0xffc08a },
  night: { bg: [0.62, 0.66, 0.88], hemi: 1.0, key: 1.0, keyColor: 0xffb878 },
}

/** Which desk each team gets (index into scene.desks); the rest stay free for future agents. */
const TEAM_DESK = [0, 1, 2, 3, 4, 6]

export async function createPaintedWorld(container: HTMLElement, teams: TeamDef[], sc: PaintedScene): Promise<World> {
  // start downloading the sprites right away, in parallel with three.js
  const sprites = new Map<Animal, Promise<SpriteMeta>>()
  for (const t of teams)
    if (!sprites.has(t.animal))
      sprites.set(
        t.animal,
        fetch(`/live/sprites/${t.animal}.json`).then((r) => {
          if (!r.ok) throw new Error(`${t.animal}.json: ${r.status}`)
          return r.json() as Promise<SpriteMeta>
        }),
      )
  sprites.forEach((p) => p.catch(() => {}))
  const { THREE } = await loadThree()

  const mobile = matchMedia('(max-width: 820px)').matches
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.autoClear = false
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.0
  renderer.outputColorSpace = THREE.SRGBColorSpace
  container.appendChild(renderer.domElement)
  renderer.domElement.style.display = 'block'
  // above the blurred backdrop (which is absolutely positioned)
  renderer.domElement.style.position = 'relative'
  renderer.domElement.style.touchAction = 'none'

  const IW = sc.image.w
  const IH = sc.image.h
  const [H0, H1, H2] = sc.H

  // ── the painting (pixel space) ──
  const bgScene = new THREE.Scene()
  const bgCam = new THREE.OrthographicCamera(0, IW, 0, -IH, -10, 10)
  const bgMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false })
  const bg = new THREE.Mesh(new THREE.PlaneGeometry(IW, IH), bgMat)
  bg.position.set(IW / 2, -IH / 2, 0)
  bgScene.add(bg)
  const texLoader = new THREE.TextureLoader()
  const loadTex = (url: string) =>
    texLoader.loadAsync(url).then((t: Any) => {
      t.colorSpace = THREE.SRGBColorSpace
      t.anisotropy = 4
      return t
    })
  // the small picture first (fast), then the full-resolution one
  let bgReady = false
  loadTex(sc.image.small)
    .then((t: Any) => {
      if (!bgMat.map) {
        bgMat.map = t
        bgMat.needsUpdate = true
      }
      bgReady = true
      return mobile ? null : loadTex(sc.image.src)
    })
    .then((t: Any) => {
      if (!t) return
      bgMat.map?.dispose()
      bgMat.map = t
      bgMat.needsUpdate = true
    })
    .catch((err: unknown) => console.warn('[live] painting', err))

  // ── the animals (world space, metres) ──
  const scene = new THREE.Scene()
  const camera = new THREE.Camera()
  camera.matrixAutoUpdate = false
  camera.matrixWorldAutoUpdate = false
  // depth-only stand-ins for the painted desks, table, sofa and walls
  const occMat = new THREE.MeshBasicMaterial({ colorWrite: false })
  for (const [x0, y0, z0, x1, y1, z1] of sc.occluders) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0), occMat)
    m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)
    m.renderOrder = -1
    scene.add(m)
  }

  // ── view: fixed. Centre (image px) + zoom (screen px per image px) ──
  let vw = 1
  let vh = 1
  let zoom = 1
  const view = { u: IW / 2, v: IH / 2 }
  // a blurred copy of the painting fills the bands beside it on wide screens
  const backdrop = document.createElement('div')
  Object.assign(backdrop.style, {
    position: 'absolute',
    inset: '-40px',
    backgroundImage: `url(${sc.image.small})`,
    backgroundSize: 'cover',
    backgroundPosition: 'center',
    filter: 'blur(28px) brightness(0.8) saturate(1.1)',
    pointerEvents: 'none',
  })
  container.prepend(backdrop)
  const M = new THREE.Matrix4()
  function updateCameras() {
    const hw = vw / (2 * zoom)
    const hh = vh / (2 * zoom)
    bgCam.left = view.u - hw
    bgCam.right = view.u + hw
    bgCam.top = -(view.v - hh)
    bgCam.bottom = -(view.v + hh)
    bgCam.updateProjectionMatrix()
    // world (x, y, z, 1) -> clip. Pixel homography rows (u, v, w):
    //   u = H0·(x,z,1)   v = H1·(x,z,1) - S·y   w = H2·(x,z,1)
    const kx = (2 * zoom) / vw
    const ky = (2 * zoom) / vh
    const uRow = [H0[0], 0, H0[1], H0[2]]
    const vRow = [H1[0], -sc.S, H1[1], H1[2]]
    const wRow = [H2[0], 0, H2[1], H2[2]]
    const r0 = uRow.map((a, i) => kx * (a - view.u * wRow[i]))
    const r1 = vRow.map((a, i) => -ky * (a - view.v * wRow[i]))
    // depth: nearer the front corner (big x + z) and higher up = closer to the viewer
    const r2 = [-0.5 / 14, -0.9 / 14, -0.5 / 14, 5 / 14]
    M.set(...r0, ...r1, ...r2, ...wRow)
    camera.projectionMatrix.copy(M)
    camera.projectionMatrixInverse.copy(M).invert()
  }
  const wOf = (x: number, z: number) => H2[0] * x + H2[1] * z + H2[2]
  /** world point -> screen px (container coordinates) */
  const toScreen = (x: number, y: number, z: number): [number, number] => {
    const w = wOf(x, z)
    const u = (H0[0] * x + H0[1] * z + H0[2]) / w
    const v = (H1[0] * x + H1[1] * z + H1[2] - sc.S * y) / w
    return [(u - view.u) * zoom + vw / 2, (v - view.v) * zoom + vh / 2]
  }

  function resize() {
    vw = container.clientWidth || 1
    vh = container.clientHeight || 1
    renderer.setSize(vw, vh, false)
    renderer.domElement.style.width = `${vw}px`
    renderer.domElement.style.height = `${vh}px`
    const contain = Math.min(vw / IW, vh / IH)
    const cover = Math.max(vw / IW, vh / IH)
    if (vw / vh >= 1.1) {
      // landscape: the whole picture
      zoom = contain
      view.u = IW / 2
      view.v = IH / 2
    } else {
      // portrait phones: a fixed crop around the desks, the picture's height filled
      zoom = Math.min(cover, contain * 2.1)
      view.u = Math.min(Math.max(IW * 0.42, vw / (2 * zoom)), IW - vw / (2 * zoom))
      view.v = Math.min(Math.max(IH * 0.5, vh / (2 * zoom)), IH - vh / (2 * zoom))
    }
    updateCameras()
  }
  const ro = new ResizeObserver(resize)
  ro.observe(container)
  resize()

  // ── navigation ──
  const [bx0, bz0, bx1, bz1] = sc.bounds
  const nav = new NavGrid(bx1 - bx0, bz1 - bz0, bx0, bz0, 0.15)
  nav.freeRadius = 0.45
  const obstacles: Rect[] = sc.obstacles.map(([x0, z0, x1, z1]) => ({ x0, z0, x1, z1 }))
  nav.rebuild(obstacles, 0.16, sc.walkable)

  // ── spots ──
  const spots: Spot[] = sc.lounge.map(([x, z, face]) => ({ x, z, face, kind: 'lounge' as const }))
  const meetSpots: Spot[] = sc.meetSeats.map(([x, z, face]) => ({ x, z, face, kind: 'meet' as const }))
  const desks = new Map<TeamId, Spot>()
  const waves = new Map<TeamId, Spot>()
  const deskCentre = new Map<TeamId, [number, number]>()
  teams.forEach((t, i) => {
    const [x, z] = sc.desks[TEAM_DESK[i] ?? i]
    // the animal sits on the chair behind the desk (the far side), facing it
    desks.set(t.id, { x: x - 0.85, z, face: Math.PI / 2, kind: 'desk' })
    // stepping out beside the desk to wave (kept clear of the meeting room's glass)
    waves.set(t.id, { x: x + 0.8, z: z - 0.45, face: 0.6, kind: 'wave' })
    deskCentre.set(t.id, [x, z])
  })

  // ── characters: a sprite quad + a soft shadow, drawn at the depth of the feet ──
  const quad = new THREE.PlaneGeometry(1, 1)
  quad.translate(0, 0.5, 0)
  const tint = new THREE.Color(1, 1, 1)
  type Char = {
    id: TeamId
    pos: Any
    path: Any[]
    spot: Spot
    mood: CharMood
    wanderAt: number
    walking: boolean
    run: boolean
    meta: SpriteMeta | null
    mat: Any | null
    mesh: Any | null
    shadow: Any
    flip: boolean
    phase: number
  }
  const chars: Char[] = []
  const texLoader2 = new THREE.TextureLoader()
  teams.forEach((t, i) => {
    const desk = desks.get(t.id)!
    desk.taken = t.id
    const shadowMat = new THREE.ShaderMaterial({
      uniforms: { feet: { value: new THREE.Vector4() }, size: { value: new THREE.Vector2() }, anchor: { value: new THREE.Vector2(0.5, 0.5) }, flip: { value: 0 }, uvRect: { value: new THREE.Vector4(0, 0, 1, 1) }, tint: { value: tint } },
      vertexShader: VERT,
      fragmentShader: SHADOW_FRAG,
      transparent: true,
      depthWrite: false,
    })
    const shadow = new THREE.Mesh(quad, shadowMat)
    shadow.frustumCulled = false
    shadow.renderOrder = 1
    shadow.visible = false
    scene.add(shadow)
    const c: Char = {
      id: t.id,
      pos: new THREE.Vector3(desk.x, 0, desk.z),
      path: [],
      spot: desk,
      mood: 'working',
      wanderAt: 0,
      walking: false,
      run: false,
      meta: null,
      mat: null,
      mesh: null,
      shadow,
      flip: false,
      phase: i * 1.7,
    }
    chars.push(c)
    sprites
      .get(t.animal)!
      .then(async (meta) => {
        const tex = await texLoader2.loadAsync(`/live/sprites/${t.animal}.webp`)
        tex.colorSpace = THREE.SRGBColorSpace
        tex.anisotropy = 4
        const mat = new THREE.ShaderMaterial({
          uniforms: { map: { value: tex }, feet: { value: new THREE.Vector4() }, size: { value: new THREE.Vector2() }, anchor: { value: new THREE.Vector2() }, flip: { value: 0 }, uvRect: { value: new THREE.Vector4() }, tint: { value: tint } },
          vertexShader: VERT,
          fragmentShader: FRAG,
          transparent: true,
          depthWrite: false,
        })
        const mesh = new THREE.Mesh(quad, mat)
        mesh.frustumCulled = false
        scene.add(mesh)
        c.meta = meta
        c.mat = mat
        c.mesh = mesh
        shadow.visible = true
      })
      .catch((err: unknown) => console.warn('[live] sprite', t.animal, err))
  })

  function routeTo(c: Char, s: Spot) {
    const p = c.pos
    const others = chars.filter((o) => o !== c && !o.path.length).map((o) => ({ x: o.pos.x, z: o.pos.z, r: 0.38 }))
    const found = nav.find(p.x, p.z, s.x, s.z, others) ?? nav.find(p.x, p.z, s.x, s.z)
    c.path = (found ?? [[s.x, s.z]]).map(([x, z]) => new THREE.Vector3(x, 0, z))
  }
  function moveTo(c: Char, s: Spot, run = false) {
    if (c.spot === s && !c.path.length) return
    c.run = run
    if (c.spot.taken === c.id) c.spot.taken = undefined
    s.taken = c.id
    c.spot = s
    routeTo(c, s)
  }
  const freeLounge = (exclude?: Spot): Spot => {
    const free = spots.filter((s) => !s.taken && s !== exclude)
    return free[Math.floor(Math.random() * free.length)] ?? spots[0]
  }
  let meeting = false
  function placeFor(c: Char): Spot {
    if (meeting) return meetSpots.find((s) => s.taken === c.id) ?? meetSpots.find((s) => !s.taken) ?? freeLounge()
    if (c.mood === 'working') return desks.get(c.id)!
    if (c.mood === 'alert') return waves.get(c.id)!
    return c.spot.kind === 'lounge' ? c.spot : freeLounge()
  }

  // ── input: tap an animal or a desk (the view itself never moves) ──
  let pickFn: (id: TeamId | null) => void = () => {}
  const el = renderer.domElement
  let downAt: [number, number] | null = null
  const local = (e: PointerEvent): [number, number] => {
    const r = el.getBoundingClientRect()
    return [e.clientX - r.left, e.clientY - r.top]
  }
  const onDown = (e: PointerEvent) => {
    downAt = local(e)
  }
  const onUp = (e: PointerEvent) => {
    const p = local(e)
    if (downAt && Math.hypot(p[0] - downAt[0], p[1] - downAt[1]) < 8) pick(p[0], p[1])
    downAt = null
  }
  el.addEventListener('pointerdown', onDown)
  el.addEventListener('pointerup', onUp)
  el.style.cursor = 'default'

  function pick(sx: number, sy: number) {
    const scale = Math.max(1, (zoom * IW) / 1600)
    let best: TeamId | null = null
    let bestD = 46 * scale
    for (const c of chars) {
      const [x, y] = toScreen(c.pos.x, STAND_M * 0.5, c.pos.z)
      const d = Math.hypot(x - sx, y - sy)
      if (d < bestD) {
        bestD = d
        best = c.id
      }
    }
    if (!best) {
      bestD = 60 * scale
      deskCentre.forEach(([x, z], id) => {
        const [dx, dy] = toScreen(x, 0.75, z)
        const d = Math.hypot(dx - sx, dy - sy)
        if (d < bestD) {
          bestD = d
          best = id
        }
      })
    }
    pickFn(best)
  }

  // ── time of day: tint the painting and the sprites alike ──
  let daypart: Daypart = 'dusk'
  function applyLight() {
    const [r, g, b] = TINT[daypart].bg
    bgMat.color.setRGB(r, g, b)
    // sprites are lighter than the dusk painting; keep them a touch warmer and dimmer
    tint.setRGB(r * 0.96, g * 0.93, b * 0.9)
  }
  applyLight()

  // ── loop ──
  let frameFn: (a: Record<TeamId, Anchor>) => void = () => {}
  const clock = new THREE.Clock()
  const tmp = new THREE.Vector3()
  const v4 = new THREE.Vector4()
  const SPEED = 0.95
  let raf = 0
  let running = true
  let lastW = 0
  let lastH = 0

  function drawChar(c: Char, t: number) {
    // feet in clip space
    v4.set(c.pos.x, 0, c.pos.z, 1).applyMatrix4(M)
    const w = wOf(c.pos.x, c.pos.z)
    const pxPerM = (sc.S * zoom) / w
    // shadow
    const su = c.shadow.material.uniforms
    su.feet.value.copy(v4)
    su.size.value.set((2 * pxPerM * 0.62) / vw, (2 * pxPerM * 0.26) / vh)
    if (!c.meta || !c.mat) return
    const pose: Pose = c.walking ? (Math.sin(t * (c.run ? 20 : 12) + c.phase) > 0 ? 'walk' : 'stand') : c.spot.kind === 'meet' ? 'sit' : POSE_FOR[c.mood]
    const f = c.meta.frames[pose]
    const hM = (f.h / c.meta.standPx) * STAND_M
    // sitting on a chair: the sitting pose is drawn on the seat, not the floor
    let bob = pose === 'sit' && !c.walking && (c.spot.kind === 'desk' || c.spot.kind === 'meet') ? 0.35 : 0
    let squash = 1
    if (c.walking) bob = Math.abs(Math.sin(t * (c.run ? 20 : 12) + c.phase)) * 0.05
    else if (c.mood === 'alert') bob += Math.max(0, Math.sin(t * 6 + c.phase)) * 0.06
    else if (c.mood === 'working') squash = 1 + Math.sin(t * 9 + c.phase) * 0.012
    else squash = 1 + Math.sin(t * 2 + c.phase) * 0.015 // breathing
    const u = c.mat.uniforms
    // lift by the bob: move the feet up in clip space
    u.feet.value.copy(v4)
    u.feet.value.y += ((2 * bob * pxPerM) / vh) * v4.w
    u.size.value.set((2 * pxPerM * hM * (f.w / f.h)) / vw, (2 * pxPerM * hM * squash) / vh)
    u.anchor.value.set(f.fx / f.w, 1 - f.fy / f.h)
    u.flip.value = c.flip ? 1 : 0
    u.uvRect.value.set(f.x / c.meta.w, 1 - (f.y + f.h) / c.meta.h, (f.x + f.w) / c.meta.w, 1 - f.y / c.meta.h)
  }

  function tick() {
    raf = requestAnimationFrame(tick)
    if (!running) return
    const cw = container.clientWidth
    const ch = container.clientHeight
    if (cw && ch && (cw !== lastW || ch !== lastH)) {
      lastW = cw
      lastH = ch
      resize()
    }
    const dt = Math.min(clock.getDelta(), 0.05)
    const t = clock.elapsedTime

    for (const c of chars) {
      if (c.path.length) {
        const next = c.path[0]
        tmp.subVectors(next, c.pos)
        tmp.y = 0
        const d = tmp.length()
        if (d < 0.04) c.path.shift()
        else {
          c.pos.addScaledVector(tmp.normalize(), Math.min(d, (c.run ? SPEED * 2.1 : SPEED) * dt))
          // face the way we walk on screen (the walk frame faces lower right)
          const [ax] = toScreen(c.pos.x, 0, c.pos.z)
          const [bx] = toScreen(next.x, 0, next.z)
          if (Math.abs(bx - ax) > 0.5) c.flip = bx < ax
        }
        c.walking = true
      } else {
        if (c.walking) {
          c.walking = false
          c.run = false
        }
        // at rest: face the way the spot faces (towards +x on screen right, else left)
        const [ax] = toScreen(c.pos.x, 0, c.pos.z)
        const [bx] = toScreen(c.pos.x + Math.sin(c.spot.face), 0, c.pos.z + Math.cos(c.spot.face))
        c.flip = bx < ax - 0.5
        if (!meeting && (c.mood === 'idle' || c.mood === 'sleeping' || c.mood === 'planned') && t > c.wanderAt) {
          c.wanderAt = t + 18 + Math.random() * 30
          if (Math.random() < (c.mood === 'idle' ? 0.8 : 0.35)) moveTo(c, freeLounge(c.spot))
        }
      }
    }
    // personal space: walkers slide past each other
    for (let a = 0; a < chars.length; a++)
      for (let b = a + 1; b < chars.length; b++) {
        const A = chars[a]
        const B = chars[b]
        const aw = A.path.length > 0
        const bw = B.path.length > 0
        if (!aw && !bw) continue
        const dx = B.pos.x - A.pos.x
        const dz = B.pos.z - A.pos.z
        const d = Math.hypot(dx, dz)
        const R = 0.5
        if (d >= R || d < 1e-4) continue
        const k = (R - d) * Math.min(1, dt * 8)
        const ux = dx / d
        const uz = dz / d
        const rx = ux * 0.82 - uz * 0.57
        const rz = uz * 0.82 + ux * 0.57
        const sa = aw && bw ? 0.5 : aw ? 1 : 0
        const sb = 1 - sa
        if (sa && nav.walkable(A.pos.x - rx * k * sa, A.pos.z - rz * k * sa)) A.pos.set(A.pos.x - rx * k * sa, 0, A.pos.z - rz * k * sa)
        if (sb && nav.walkable(B.pos.x + rx * k * sb, B.pos.z + rz * k * sb)) B.pos.set(B.pos.x + rx * k * sb, 0, B.pos.z + rz * k * sb)
      }

    // draw order: back to front
    const order = chars.slice().sort((p, q) => p.pos.x + p.pos.z - (q.pos.x + q.pos.z))
    order.forEach((c, i) => {
      drawChar(c, t)
      if (c.mesh) c.mesh.renderOrder = 10 + i
    })

    renderer.clear()
    if (bgReady) renderer.render(bgScene, bgCam)
    renderer.clearDepth()
    renderer.render(scene, camera)

    const anchors = {} as Record<TeamId, Anchor>
    for (const c of chars) {
      const top = c.meta ? (c.meta.frames[c.walking ? 'stand' : POSE_FOR[c.mood]].h / c.meta.standPx) * STAND_M : STAND_M
      const [x, y] = toScreen(c.pos.x, top + 0.1, c.pos.z)
      anchors[c.id] = { x, y, visible: bgReady && !!c.meta && x > -40 && x < vw + 40 && y > -40 && y < vh + 80 }
    }
    frameFn(anchors)
  }
  tick()

  const onVis = () => {
    running = document.visibilityState === 'visible'
    if (running) clock.getDelta()
  }
  document.addEventListener('visibilitychange', onVis)

  return {
    setMoods(m) {
      for (const c of chars) {
        const next = m[c.id]
        if (!next || next === c.mood) continue
        const gotTask = next === 'working' || next === 'alert'
        c.mood = next
        moveTo(c, placeFor(c), gotTask && !meeting)
      }
    },
    setMeeting(on) {
      if (on === meeting) return
      meeting = on
      if (!on) for (const s of meetSpots) s.taken = undefined
      for (const c of chars) moveTo(c, placeFor(c), on)
    },
    setWeather(_w: Weather) {
      // the painting has its own sky; weather is shown in the top bar only
    },
    setDaypart(d) {
      daypart = d
      applyLight()
    },
    // the view is fixed: focusing only selects (the panel opens), nothing scrolls
    focus() {},
    home() {},
    onPick(fn) {
      pickFn = fn
    },
    onFrame(fn) {
      frameFn = fn
    },
    dispose() {
      cancelAnimationFrame(raf)
      ro.disconnect()
      document.removeEventListener('visibilitychange', onVis)
      el.removeEventListener('pointerdown', onDown)
      el.removeEventListener('pointerup', onUp)
      renderer.dispose()
      el.remove()
      backdrop.remove()
    },
  }
}
