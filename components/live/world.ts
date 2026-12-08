import { NavGrid, type Rect } from './nav'
import { charUrl } from '@/lib/live/assets'
// Kero Office Live: the Kero OS studio (Three.js). One open-plan cozy office on a
// grass island: six team desk pods around a shared lounge (sofa corner,
// coffee bar, meeting table). Each team's animal works at its own desk,
// wanders the lounge when idle, naps there when its agents are off, and
// walks to the front of its pod to wave when something waits on Jason.
//
// Furniture: KayKit Furniture Bits (CC0, public/live/furniture).
// Animals: Tripo GLBs in public/live/characters/<animal>.glb with clips
// idle / play_mobile_game / greet_01 / standing_relax / walk.
//
// Three.js is bundled (npm `three`) but code-split: it only downloads on /live.

import type { AgentState, Animal, TeamDef, TeamId, Weather } from '@/lib/live/teams'

type Any = any

async function loadThree() {
  const [THREE, rounded, orbit, gltf, skel] = await Promise.all([
    import('three'),
    import('three/examples/jsm/geometries/RoundedBoxGeometry.js'),
    import('three/examples/jsm/controls/OrbitControls.js'),
    import('three/examples/jsm/loaders/GLTFLoader.js'),
    import('three/examples/jsm/utils/SkeletonUtils.js'),
  ])
  return {
    THREE: THREE as Any,
    RoundedBoxGeometry: rounded.RoundedBoxGeometry as Any,
    OrbitControls: orbit.OrbitControls as Any,
    GLTFLoader: gltf.GLTFLoader as Any,
    SkeletonUtils: skel as Any,
  }
}

export type CharMood = AgentState | 'alert'
export type Anchor = { x: number; y: number; visible: boolean }
export type Daypart = 'dawn' | 'day' | 'dusk' | 'night'

export type World = {
  setMoods(m: Partial<Record<TeamId, CharMood>>): void
  /** everyone gathers around the meeting table */
  setMeeting(on: boolean): void
  setWeather(w: Weather): void
  setDaypart(d: Daypart): void
  /** stop drawing while the scene is kept aside (Live.tsx keeps it while the mail page is open) */
  pause?(on: boolean): void
  focus(id: TeamId | null): void
  home(): void
  onPick(fn: (id: TeamId | null) => void): void
  onFrame(fn: (anchors: Record<TeamId, Anchor>) => void): void
  dispose(): void
}

export function daypartOf(date = new Date()): Daypart {
  const h = date.getHours() + date.getMinutes() / 60
  if (h >= 5.5 && h < 8) return 'dawn'
  if (h >= 8 && h < 17.5) return 'day'
  if (h >= 17.5 && h < 19.5) return 'dusk'
  return 'night'
}

// ── Layout ─────────────────────────────────────────────
// Theme: city rooftop loft (docs/art/scenes/rooftop-loft.jpg). The floor spans
// x -22..22, z -11..11. Left of x = 4 is the brick loft: two rows of five
// workbench desks at the back, a sofa lounge + coffee bar front-left and a
// glass meeting room front-middle. Right of x = 4 is the roof terrace.
// Teams take the middle desks; the outer columns wait for agents assigned later.
const FLOOR_W = 44
const FLOOR_D = 22
const WALL_H = 3
const LOFT_X1 = 4 // glass partition between the loft and the terrace
const DESK_X = [-18.5, -14, -9.5, -5, -0.5]
const DESK_Z = [-7.6, -3.4]
const AISLE = 0.5 // only used by the fallback router
const PODS: Array<[number, number]> = DESK_Z.flatMap((z) => DESK_X.map((x) => [x, z] as [number, number]))
/** Which desk each team sits at (index into PODS); the rest are free desks. */
const TEAM_POD = [1, 2, 3, 6, 7, 8]
// meeting room (glass box) and its table
const MEET = { x0: -10.5, x1: 1.5, z0: 2.4, z1: 10.4, tx: -4.5, tz: 6.4, door: [-1.6, 0.2] as [number, number] }

type Spot = { x: number; z: number; face: number; kind: 'desk' | 'lounge' | 'wave' | 'meet'; taken?: TeamId }

// Shared spots for idle animals: sofa corner, coffee bar, and the roof terrace.
const LOUNGE: Array<[number, number, number]> = [
  [-18.3, 5.3, 0], [-16.7, 5.3, 0], [-19.7, 6.6, Math.PI / 2], [-15.3, 6.8, -Math.PI / 2],
  [-15.6, 8.8, 0], [-13.9, 8.8, 0],
  [12, -0.3, 0], [14, -0.3, 0], [12, 2.4, Math.PI], [14, 2.4, Math.PI],
  [10.6, 7.1, 0.3], [13.6, 7.1, -0.3],
  [17.6, -4.4, Math.PI], [17.2, 1.6, 2.2], [7.2, -6.2, -0.6],
]

const LIGHTS: Record<Daypart, [number, number, number, number, number, number]> = {
  dawn: [0xffd9c2, 0x8a6f5a, 1.7, 0xffc29a, 1.7, 0.6],
  day: [0xe6f4ff, 0x9a8466, 2.0, 0xfff3dc, 2.5, 0.15],
  dusk: [0xffb59a, 0x6d5a6e, 1.5, 0xff9c6b, 1.5, 0.9],
  night: [0x6f7fb8, 0x2c2a40, 1.0, 0x9fb2ff, 0.6, 1.6],
}

/** Clip names in the Tripo GLBs, first match wins (some come as "idle.001"). */
const CLIP_FOR: Record<CharMood | 'walk', string[]> = {
  working: ['play_mobile_game', 'play_video_game', 'typing'],
  idle: ['idle'],
  sleeping: ['standing_relax', 'idle'],
  planned: ['standing_relax', 'idle'],
  alert: ['greet_01', 'greet_02', 'wave', 'idle'],
  walk: ['walk', 'idle'],
}

export async function createWorld(container: HTMLElement, teams: TeamDef[]): Promise<World> {
  // start downloading the animals right away, in parallel with the three.js chunk
  const glbs = new Map<Animal, Promise<ArrayBuffer>>()
  for (const t of teams) {
    if (!glbs.has(t.animal)) glbs.set(t.animal, fetch(charUrl(t.animal)).then((r) => {
      if (!r.ok) throw new Error(`${t.animal}.glb: ${r.status}`)
      return r.arrayBuffer()
    }))
  }
  glbs.forEach((p) => p.catch(() => {}))
  const { THREE, RoundedBoxGeometry, OrbitControls, GLTFLoader, SkeletonUtils } = await loadThree()

  const mobile = matchMedia('(max-width: 820px)').matches
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.05
  renderer.outputColorSpace = THREE.SRGBColorSpace
  container.appendChild(renderer.domElement)
  renderer.domElement.style.display = 'block'
  renderer.domElement.style.touchAction = 'none'

  const scene = new THREE.Scene()
  const camera = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 300)
  const HOME_TARGET = new THREE.Vector3(-2.2, 0.6, -2.2)
  const HOME_OFFSET = new THREE.Vector3(34, 30, 34).sub(HOME_TARGET)
  camera.position.copy(HOME_TARGET).add(HOME_OFFSET)
  camera.lookAt(HOME_TARGET)

  const controls = new OrbitControls(camera, renderer.domElement)
  controls.target.copy(HOME_TARGET)
  controls.enableDamping = true
  controls.dampingFactor = 0.08
  controls.screenSpacePanning = true
  controls.minZoom = 0.8
  controls.maxZoom = 4
  controls.minPolarAngle = 0.7
  controls.maxPolarAngle = 1.1
  controls.minAzimuthAngle = Math.PI / 4 - 0.8
  controls.maxAzimuthAngle = Math.PI / 4 + 0.8
  controls.update()

  // ── helpers ──
  const mats = new Map<string, Any>()
  const mat = (color: string | number, opts: Record<string, unknown> = {}) => {
    const key = `${color}|${JSON.stringify(opts)}`
    let m = mats.get(key)
    if (!m) {
      m = new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0, ...opts })
      mats.set(key, m)
    }
    return m
  }
  const shadowy = (o: Any, cast = true) => {
    o.castShadow = cast
    o.receiveShadow = true
    return o
  }
  const rb = (w: number, h: number, d: number, color: string | number, r = 0.08, opts?: Record<string, unknown>) =>
    shadowy(new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2, h / 2, d / 2)), mat(color, opts)))
  const sph = (r: number, color: string | number) => shadowy(new THREE.Mesh(new THREE.SphereGeometry(r, 24, 16), mat(color)))
  const cyl = (rt: number, rb2: number, h: number, color: string | number, seg = 24) =>
    shadowy(new THREE.Mesh(new THREE.CylinderGeometry(rt, rb2, h, seg), mat(color)))
  const at = (o: Any, x: number, y: number, z: number, ry = 0) => {
    o.position.set(x, y, z)
    o.rotation.y = ry
    return o
  }

  // ── lights ──
  const hemi = new THREE.HemisphereLight(0xe6f4ff, 0x9a8466, 2)
  scene.add(hemi)
  const sun = new THREE.DirectionalLight(0xfff3dc, 2.5)
  sun.position.set(16, 30, 10)
  sun.castShadow = true
  sun.shadow.mapSize.set(mobile ? 1024 : 2048, mobile ? 1024 : 2048)
  Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, near: 1, far: 110 })
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.bias = -0.0004
  sun.shadow.normalBias = 0.03
  sun.shadow.radius = 4
  scene.add(sun)

  // ── procedural textures (brick, loft floor, deck) ──
  const canvasTex = (w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, rx = 1, ry = 1) => {
    const cv = document.createElement('canvas')
    cv.width = w
    cv.height = h
    draw(cv.getContext('2d')!)
    const t = new THREE.CanvasTexture(cv)
    t.colorSpace = THREE.SRGBColorSpace
    t.wrapS = t.wrapT = THREE.RepeatWrapping
    t.repeat.set(rx, ry)
    t.anisotropy = 4
    return t
  }
  let seed = 11
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const brickDraw = (g: CanvasRenderingContext2D) => {
    g.fillStyle = '#d8c2ae'
    g.fillRect(0, 0, 256, 256)
    const tones = ['#b0583f', '#a34f39', '#ba6448', '#9a4a36', '#c06d50']
    for (let r = 0; r < 8; r++) {
      const off = r % 2 ? 32 : 0
      for (let c = -1; c < 5; c++) {
        g.fillStyle = tones[Math.floor(rnd() * tones.length)]
        g.fillRect(c * 64 + off + 3, r * 32 + 3, 58, 26)
      }
    }
  }
  const brickMat = (rx: number, ry: number) =>
    new THREE.MeshStandardMaterial({ map: canvasTex(256, 256, brickDraw, rx, ry), roughness: 0.95 })
  const plankDraw = (tones: string[], seam: string) => (g: CanvasRenderingContext2D) => {
    for (let r = 0; r < 8; r++) {
      let x = -Math.floor(rnd() * 120)
      while (x < 256) {
        const len = 90 + Math.floor(rnd() * 90)
        g.fillStyle = tones[Math.floor(rnd() * tones.length)]
        g.fillRect(x, r * 32, len, 32)
        g.fillStyle = seam
        g.fillRect(x, r * 32, 2, 32)
        x += len
      }
      g.fillStyle = seam
      g.fillRect(0, r * 32 + 30, 256, 2)
    }
  }
  const nightGlow: Array<[Any, number, number]> = [] // [material, day emissive, night emissive]

  // ── the building under the rooftop ──
  const islandW = FLOOR_W + 4
  const islandD = FLOOR_D + 4
  const BH = 16
  const bldg = new THREE.Mesh(new THREE.BoxGeometry(FLOOR_W + 0.6, BH, FLOOR_D + 0.6), brickMat(14, 5))
  bldg.position.set(0, 0.3 - BH / 2 - 0.15, 0)
  bldg.receiveShadow = true
  scene.add(bldg)
  scene.add(at(rb(FLOOR_W + 1, 0.3, FLOOR_D + 1, '#8d8378', 0.06), 0, 0.02, 0)) // cornice
  const loftW = LOFT_X1 + FLOOR_W / 2
  const loftFloor = new THREE.Mesh(
    new THREE.BoxGeometry(loftW, 0.3, FLOOR_D),
    new THREE.MeshStandardMaterial({ map: canvasTex(256, 256, plankDraw(['#c8925f', '#bd8655', '#d29e6c', '#c38c5a'], '#9c6c43'), loftW / 4, FLOOR_D / 4), roughness: 0.8 }),
  )
  loftFloor.position.set(-FLOOR_W / 2 + loftW / 2, 0.15, 0)
  loftFloor.receiveShadow = true
  scene.add(loftFloor)
  const deckW = FLOOR_W / 2 - LOFT_X1
  const deck = new THREE.Mesh(
    new THREE.BoxGeometry(deckW, 0.3, FLOOR_D),
    new THREE.MeshStandardMaterial({ map: canvasTex(256, 256, plankDraw(['#b98c63', '#a97d56', '#c49a70'], '#6f5038'), deckW / 3, FLOOR_D / 3), roughness: 0.9 }),
  )
  deck.position.set(LOFT_X1 + deckW / 2, 0.15, 0)
  deck.receiveShadow = true
  scene.add(deck)

  // ── the city around (instanced windows, lit at night) ──
  const winGeo = new THREE.PlaneGeometry(0.55, 0.75)
  const winLit = new THREE.MeshStandardMaterial({ color: '#ffe2a8', emissive: '#ffc766', emissiveIntensity: 0.1, roughness: 0.6 })
  const winDark = new THREE.MeshStandardMaterial({ color: '#56617a', emissive: '#7aa0d8', emissiveIntensity: 0.05, roughness: 0.4 })
  nightGlow.push([winLit, 0.1, 1.3], [winDark, 0.05, 0.25])
  const litT: Any[] = []
  const darkT: Any[] = []
  const m4 = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const one = new THREE.Vector3(1, 1, 1)
  const facade = (cx: number, cz: number, w: number, d: number, yTop: number, yBot: number) => {
    for (let y = yTop - 1; y > yBot + 0.6; y -= 1.4) {
      for (let u = -w / 2 + 0.8; u < w / 2 - 0.5; u += 1.2) {
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0)
        m4.compose(new THREE.Vector3(cx + u, y, cz + d / 2 + 0.02), q, one)
        ;(rnd() < 0.45 ? litT : darkT).push(m4.clone())
      }
      for (let u = -d / 2 + 0.8; u < d / 2 - 0.5; u += 1.2) {
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2)
        m4.compose(new THREE.Vector3(cx + w / 2 + 0.02, y, cz + u), q, one)
        ;(rnd() < 0.45 ? litT : darkT).push(m4.clone())
      }
    }
  }
  facade(0, 0, FLOOR_W + 0.6, FLOOR_D + 0.6, -0.4, 0.3 - BH)
  const cityTones = ['#c9b8a6', '#a7b4c4', '#b98d78', '#d6cbbd', '#8f9fb3', '#c2a58c']
  const blocks: Array<[number, number, number, number, number]> = []
  for (let gx = -54; gx <= 54; gx += 11) {
    for (let gz = -44; gz <= 44; gz += 11) {
      if (Math.abs(gx) < 30 && Math.abs(gz) < 19) continue
      const behind = gx < -25 || gz < -14 // far side from the camera: may rise above the roof
      const w = 6 + rnd() * 3.5
      const d = 6 + rnd() * 3.5
      const top = behind ? -6 + rnd() * 16 : -18 + rnd() * 12
      blocks.push([gx + (rnd() - 0.5) * 2, gz + (rnd() - 0.5) * 2, w, d, top])
    }
  }
  for (const [x, z, w, d, top] of blocks) {
    const bot = -34
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, top - bot, d), mat(cityTones[Math.floor(rnd() * cityTones.length)], { roughness: 0.95 }))
    m.position.set(x, (top + bot) / 2, z)
    scene.add(m)
    scene.add(at(rb(w + 0.3, 0.3, d + 0.3, '#7d7a76', 0.05), x, top, z))
    facade(x, z, w, d, top, bot)
  }
  const instanced = (list: Any[], material: Any) => {
    const im = new THREE.InstancedMesh(winGeo, material, list.length)
    list.forEach((mx, i) => im.setMatrixAt(i, mx))
    im.instanceMatrix.needsUpdate = true
    scene.add(im)
  }
  instanced(litT, winLit)
  instanced(darkT, winDark)

  // ── loft walls: brick, arched steel windows, neon ──
  const panes: Any[] = []
  const glows: Any[] = []
  const lamps: Any[] = []
  const steel = '#2c2c30'
  const wallZ = new THREE.Mesh(new THREE.BoxGeometry(loftW, WALL_H, 0.4), brickMat(loftW / 4, 1.2))
  wallZ.position.set(-FLOOR_W / 2 + loftW / 2, 0.3 + WALL_H / 2, -FLOOR_D / 2 + 0.2)
  const wallX = new THREE.Mesh(new THREE.BoxGeometry(0.4, WALL_H, FLOOR_D), brickMat(FLOOR_D / 4, 1.2))
  wallX.position.set(-FLOOR_W / 2 + 0.2, 0.3 + WALL_H / 2, 0)
  for (const w of [wallZ, wallX]) {
    w.castShadow = true
    w.receiveShadow = true
    scene.add(w)
  }
  scene.add(at(rb(loftW, 0.16, 0.5, '#8d8378', 0.04), -FLOOR_W / 2 + loftW / 2, 0.3 + WALL_H, -FLOOR_D / 2 + 0.2))
  scene.add(at(rb(0.5, 0.16, FLOOR_D, '#8d8378', 0.04), -FLOOR_W / 2 + 0.2, 0.3 + WALL_H, 0))
  const archWindow = (x: number, z: number, side: 'x' | 'z') => {
    const g = new THREE.Group()
    const W = 1.7
    const H = 1.5
    const glass = mat('#bfe6ff', { emissive: '#ffd98a', emissiveIntensity: 0 })
    const rect = new THREE.Mesh(new THREE.PlaneGeometry(W, H), glass)
    rect.position.y = H / 2
    const arch = new THREE.Mesh(new THREE.CircleGeometry(W / 2, 24, 0, Math.PI), glass)
    arch.position.y = H
    panes.push(rect, arch)
    g.add(rect, arch)
    const bar = (w: number, h: number, x2: number, y2: number) => g.add(at(new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.06), mat(steel)), x2, y2, 0.02))
    bar(0.07, H + W / 2, 0, (H + W / 2) / 2)
    for (const yy of [0, H * 0.5, H]) bar(W, 0.07, 0, yy)
    bar(0.07, H, -W / 2, H / 2)
    bar(0.07, H, W / 2, H / 2)
    for (let i = 0; i <= 8; i++) {
      const a = (i / 8) * Math.PI
      const seg = at(new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.07, 0.06), mat(steel)), Math.cos(a) * W / 2, H + Math.sin(a) * W / 2, 0.02)
      seg.rotation.z = a + Math.PI / 2
      g.add(seg)
    }
    g.position.set(x, 0.75, z)
    if (side === 'x') g.rotation.y = Math.PI / 2
    scene.add(g)
  }
  for (const x of [-19.5, -12.5, -7, -1]) archWindow(x, -FLOOR_D / 2 + 0.42, 'z')
  for (const z of [-6, 0.4, 7]) archWindow(-FLOOR_W / 2 + 0.42, z, 'x')
  const neon = (points: Array<[number, number]>, color: string, x: number, y: number, z: number, closed = false) => {
    const curve = new THREE.CatmullRomCurve3(points.map(([u, v]) => new THREE.Vector3(u, v, 0)), closed)
    const m = new THREE.Mesh(new THREE.TubeGeometry(curve, 64, 0.045, 8, closed), new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.5, toneMapped: false }))
    glows.push(m)
    scene.add(at(m, x, y, z))
  }
  // a little cloud and a wave, no letters
  const cloudPts: Array<[number, number]> = []
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * Math.PI * 2
    const bump = 0.18 * Math.max(0, Math.sin(a * 3))
    cloudPts.push([Math.cos(a) * (0.75 + bump), Math.sin(a) * 0.38 + (Math.sin(a) > 0 ? bump : 0)])
  }
  neon(cloudPts, '#ff7eb6', -16, 2.55, -FLOOR_D / 2 + 0.45, true)
  for (const dy of [0, -0.28]) neon(Array.from({ length: 14 }, (_, i) => [i * 0.12 - 0.8, Math.sin(i * 0.9) * 0.1 + dy] as [number, number]), '#59e3d0', -4, 2.6, -FLOOR_D / 2 + 0.45)

  // ── KayKit furniture ──
  const loader = new GLTFLoader()
  const furnCache = new Map<string, Promise<Any>>()
  const furn = (name: string) => {
    const hit = furnCache.get(name)
    if (hit) return hit
    const p: Promise<Any> = loader.loadAsync(`/live/furniture/${name}.gltf`).then((g: Any) => {
      g.scene.traverse((o: Any) => {
        if (o.isMesh) {
          o.castShadow = true
          o.receiveShadow = true
        }
      })
      return g.scene
    })
    furnCache.set(name, p)
    return p
  }
  // ── navigation: every piece of furniture that stands on the floor blocks the way ──
  const nav = new NavGrid(FLOOR_W - 0.8, FLOOR_D - 0.8)
  const obstacles: Rect[] = []
  let navDirty = true
  let navAt = -1
  const block = (x0: number, z0: number, x1: number, z1: number) => {
    obstacles.push({ x0: Math.min(x0, x1), z0: Math.min(z0, z1), x1: Math.max(x0, x1), z1: Math.max(z0, z1) })
    navDirty = true
  }
  const place = (name: string, x: number, z: number, ry = 0, s = 1, y = 0.3) => {
    furn(name)
      .then((src: Any) => {
        const o = at(src.clone(), x, y, z, ry)
        o.scale.setScalar(s)
        scene.add(o)
        const b = new THREE.Box3().setFromObject(o)
        // flat things (rugs) don't block; things hanging on the wall are out of reach
        if (b.max.y - 0.3 > 0.15 && b.min.y < 1.2) block(b.min.x, b.min.z, b.max.x, b.max.z)
      })
      .catch((err: unknown) => console.warn('[live] furniture', name, err))
  }
  // solid custom pieces register themselves as obstacles
  const solid = (o: Any) => {
    scene.add(o)
    o.updateMatrixWorld(true)
    const b = new THREE.Box3().setFromObject(o)
    block(b.min.x, b.min.z, b.max.x, b.max.z)
    return o
  }

  // glass partition between loft and terrace, with a door in the middle
  const glassMat = new THREE.MeshStandardMaterial({ color: '#cfe8ff', transparent: true, opacity: 0.18, roughness: 0.05, metalness: 0.1, depthWrite: false })
  const glassWall = (x0: number, z0: number, x1: number, z1: number, h = 2.6) => {
    const len = Math.hypot(x1 - x0, z1 - z0)
    const alongX = Math.abs(x1 - x0) > Math.abs(z1 - z0)
    const g = new THREE.Group()
    const pane = new THREE.Mesh(new THREE.BoxGeometry(alongX ? len : 0.05, h, alongX ? 0.05 : len), glassMat)
    pane.position.y = h / 2
    g.add(pane)
    g.add(at(rb(alongX ? len : 0.1, 0.1, alongX ? 0.1 : len, steel, 0.02), 0, h, 0))
    g.add(at(rb(alongX ? len : 0.1, 0.08, alongX ? 0.1 : len, steel, 0.02), 0, 0.04, 0))
    const n = Math.max(1, Math.round(len / 1.6))
    for (let i = 0; i <= n; i++) {
      const t = -len / 2 + (i * len) / n
      g.add(at(rb(0.09, h, 0.09, steel, 0.02), alongX ? t : 0, h / 2, alongX ? 0 : t))
    }
    g.position.set((x0 + x1) / 2, 0.3, (z0 + z1) / 2)
    scene.add(g)
    block(x0 - 0.06, z0 - 0.06, x1 + 0.06, z1 + 0.06)
  }
  glassWall(LOFT_X1, -FLOOR_D / 2 + 0.4, LOFT_X1, -1.2)
  glassWall(LOFT_X1, 2.0, LOFT_X1, FLOOR_D / 2 - 0.1)

  // ── desks ──
  const spots: Spot[] = LOUNGE.map(([x, z, face]) => ({ x, z, face, kind: 'lounge' as const }))
  const desks = new Map<TeamId, Spot>()
  const waves = new Map<TeamId, Spot>()
  const pickables: Any[] = []

  const pod = (cx: number, cz: number, colors: { floor: string; wall: string; accent: string } | null, i: number) => {
    const free = !colors
    const c = colors ?? { floor: '#e7dccd', wall: '#efe6da', accent: '#c9bfb4' }
    // a team-coloured rug marks each desk
    scene.add(at(rb(3.4, 0.04, 3.0, c.floor, 0.3), cx, 0.32, cz + 0.1))
    // the desk faces the camera; the animal sits behind it
    place('table_medium_long', cx, cz + 0.55, 0, 0.62)
    place(i % 2 ? 'chair_B' : 'chair_A', cx, cz - 0.9, 0, 0.9)
    if (free) {
      // an empty desk waiting for its agent: a "free seat" card on the desk
      scene.add(at(rb(0.7, 0.42, 0.06, '#ffffff', 0.04), cx, 0.3 + 0.62 + 0.21, cz + 0.6))
      scene.add(at(rb(0.36, 0.08, 0.07, '#c9bfb4', 0.02), cx, 0.3 + 0.62 + 0.27, cz + 0.6))
      scene.add(at(rb(0.36, 0.08, 0.07, '#c9bfb4', 0.02), cx, 0.3 + 0.62 + 0.15, cz + 0.6))
      return
    }
    place('lamp_table', cx - 0.75, cz + 0.4, 0, 0.45, 0.3 + 0.62)
    place(i % 2 ? 'cactus_small_A' : 'cactus_small_B', cx + 0.8, cz + 0.75, 0, 0.8, 0.3 + 0.62)
    // monitor with a glowing screen in the team colour, screen towards the animal
    const mon = new THREE.Group()
    mon.add(at(rb(0.16, 0.3, 0.1, steel, 0.03), 0, 0.15, 0))
    mon.add(at(rb(0.36, 0.03, 0.24, steel, 0.02), 0, 0.015, 0))
    mon.add(at(rb(0.86, 0.52, 0.05, steel, 0.03), 0, 0.5, 0.02))
    const scr = at(rb(0.78, 0.44, 0.02, c.accent, 0.02, { emissive: c.accent, emissiveIntensity: 0.5 }), 0, 0.5, -0.015)
    glows.push(scr)
    mon.add(scr)
    scene.add(at(mon, cx + 0.05, 0.3 + 0.62, cz + 0.75))
    const lamp = new THREE.PointLight(0xffc98a, 0.5, 5, 1.6)
    lamp.position.set(cx, 2.2, cz)
    scene.add(lamp)
    lamps.push(lamp)
  }

  PODS.forEach(([cx, cz], p) => {
    const ti = TEAM_POD.indexOf(p)
    const t = ti >= 0 ? teams[ti] : undefined
    pod(cx, cz, t ? t.colors : null, p)
    if (!t) return
    const hit = new THREE.Mesh(new THREE.BoxGeometry(3.6, 2.6, 3.4), new THREE.MeshBasicMaterial({ visible: false }))
    hit.position.set(cx, 1.3, cz)
    hit.userData.team = t.id
    scene.add(hit)
    pickables.push(hit)
    desks.set(t.id, { x: cx, z: cz - 0.35, face: 0, kind: 'desk' })
    waves.set(t.id, { x: cx + 1.5, z: cz + 2.2, face: Math.PI / 4, kind: 'wave' })
  })
  // shelves along the back walls
  for (const x of [-16.2, -11.7, -7.2, -2.7]) place('shelf_B_small_decorated', x, -FLOOR_D / 2 + 0.6, 0, 0.8, 0.3 + 1.2)
  place('cabinet_medium_decorated', -FLOOR_W / 2 + 0.7, -9.6, Math.PI / 2, 0.85)
  place('cactus_medium_A', -FLOOR_W / 2 + 0.8, -2.4, 0, 1)
  place('cactus_medium_B', 2.6, -10.2, 0, 1)

  // ── lounge: sofa corner + coffee bar ──
  place('rug_oval_A', -17.5, 6.4, 0, 1.4)
  place('couch_pillows', -17.5, 4.1, 0, 1)
  place('table_low', -17.5, 6.3, 0, 0.85)
  place('armchair_pillows', -20.4, 6.4, Math.PI / 2, 0.9)
  place('armchair', -14.6, 6.6, -Math.PI / 2, 0.9)
  place('lamp_standing', -20.6, 3.6, 0, 0.9)
  place('shelf_A_big', -FLOOR_W / 2 + 0.6, 9.2, Math.PI / 2, 0.9)
  place('book_set', -17.3, 6.3, 0.3, 0.6, 0.3 + 0.42)
  place('cactus_medium_B', -12.2, 3.2, 0, 1)
  // coffee bar: counter, espresso machine, cups
  solid(at(rb(3.6, 0.95, 0.8, '#3b3a3e', 0.05), -14.8, 0.3 + 0.475, 10.1))
  scene.add(at(rb(3.8, 0.08, 0.95, '#d7c3a5', 0.03), -14.8, 0.3 + 0.99, 10.05))
  scene.add(at(rb(0.6, 0.55, 0.45, '#c9ccd1', 0.08), -15.9, 0.3 + 1.31, 10.15))
  scene.add(at(rb(0.2, 0.08, 0.2, '#2c2c30', 0.03), -15.9, 0.3 + 1.1, 9.85))
  scene.add(at(cyl(0.13, 0.1, 0.22, '#ffffff'), -14.6, 0.3 + 1.14, 10), at(cyl(0.13, 0.1, 0.22, '#f2b63d'), -14.1, 0.3 + 1.14, 10.1))
  for (const x of [-15.6, -13.9]) place('chair_stool_wood', x, 9.2, 0, 0.9)

  // ── glass meeting room ──
  place('rug_rectangle_A', MEET.tx, MEET.tz, 0, 1.6)
  const tableTop = at(rb(6, 0.1, 1.7, '#a87a52', 0.04), MEET.tx, 0.3 + 0.78, MEET.tz)
  scene.add(tableTop)
  for (const dx of [-2.6, 2.6]) scene.add(at(rb(0.2, 0.74, 1.3, steel, 0.03), MEET.tx + dx, 0.3 + 0.37, MEET.tz))
  block(MEET.tx - 3.05, MEET.tz - 0.9, MEET.tx + 3.05, MEET.tz + 0.9)
  for (const dx of [-2, 0, 2]) {
    place('chair_A', MEET.tx + dx, MEET.tz - 1.25, 0, 0.85)
    place('chair_A', MEET.tx + dx, MEET.tz + 1.25, Math.PI, 0.85)
  }
  place('chair_A', MEET.tx - 3.6, MEET.tz, Math.PI / 2, 0.85)
  place('chair_A', MEET.tx + 3.6, MEET.tz, -Math.PI / 2, 0.85)
  glassWall(MEET.x0, MEET.z0, MEET.door[0], MEET.z0)
  glassWall(MEET.door[1], MEET.z0, MEET.x1, MEET.z0)
  glassWall(MEET.x0, MEET.z0, MEET.x0, MEET.z1)
  glassWall(MEET.x1, MEET.z0, MEET.x1, MEET.z1, 1.2)
  glassWall(MEET.x0, MEET.z1, MEET.x1, MEET.z1, 1.2)
  // big screen on the back glass, facing the table
  const screenTex = canvasTex(256, 128, (g) => {
    const gr = g.createLinearGradient(0, 0, 256, 128)
    gr.addColorStop(0, '#ff9ec7')
    gr.addColorStop(0.55, '#9b8cff')
    gr.addColorStop(1, '#5fd3ff')
    g.fillStyle = gr
    g.fillRect(0, 0, 256, 128)
    g.fillStyle = 'rgba(255,255,255,0.35)'
    g.beginPath()
    g.moveTo(0, 90)
    for (let x = 0; x <= 256; x += 8) g.lineTo(x, 80 + Math.sin(x / 30) * 14)
    g.lineTo(256, 128)
    g.lineTo(0, 128)
    g.fill()
  })
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(2.8, 1.5), new THREE.MeshStandardMaterial({ map: screenTex, emissive: '#ffffff', emissiveMap: screenTex, emissiveIntensity: 0.6, toneMapped: false }))
  screen.rotation.y = Math.PI / 2
  scene.add(at(rb(0.08, 1.7, 3.0, steel, 0.03), MEET.x0 + 0.12, 0.3 + 1.6, MEET.tz))
  scene.add(at(screen, MEET.x0 + 0.18, 0.3 + 1.6, MEET.tz))
  glows.push(screen)
  place('cactus_medium_A', MEET.x1 - 0.6, MEET.z1 - 0.6, 0, 0.9)

  // ── roof terrace ──
  // railing along the open edges
  const railing = (x0: number, z0: number, x1: number, z1: number) => {
    const len = Math.hypot(x1 - x0, z1 - z0)
    const alongX = Math.abs(x1 - x0) > Math.abs(z1 - z0)
    const g = new THREE.Group()
    g.add(at(rb(alongX ? len : 0.08, 0.07, alongX ? 0.08 : len, steel, 0.02), 0, 1.0, 0))
    g.add(at(rb(alongX ? len : 0.05, 0.04, alongX ? 0.05 : len, steel, 0.01), 0, 0.55, 0))
    for (let t = -len / 2; t <= len / 2 + 0.01; t += 1.1) g.add(at(rb(0.06, 1.0, 0.06, steel, 0.01), alongX ? t : 0, 0.5, alongX ? 0 : t))
    g.position.set((x0 + x1) / 2, 0.3, (z0 + z1) / 2)
    scene.add(g)
  }
  railing(LOFT_X1, -FLOOR_D / 2 + 0.15, FLOOR_W / 2 - 0.15, -FLOOR_D / 2 + 0.15)
  railing(FLOOR_W / 2 - 0.15, -FLOOR_D / 2 + 0.15, FLOOR_W / 2 - 0.15, FLOOR_D / 2 - 0.15)
  railing(LOFT_X1, FLOOR_D / 2 - 0.15, FLOOR_W / 2 - 0.15, FLOOR_D / 2 - 0.15)

  // potted trees and planter boxes
  const tree = (x: number, z: number, s = 1) => {
    const g = new THREE.Group()
    g.add(at(cyl(0.5 * s, 0.38 * s, 0.6 * s, '#5a5f66'), 0, 0.3 * s, 0))
    g.add(at(cyl(0.1 * s, 0.14 * s, 1.0 * s, '#9a6b45'), 0, 1.0 * s, 0))
    g.add(at(sph(0.7 * s, '#6fbf5e'), 0, 1.75 * s, 0), at(sph(0.5 * s, '#7fcd6a'), 0.3 * s, 2.1 * s, 0.12 * s), at(sph(0.45 * s, '#64b257'), -0.28 * s, 2.0 * s, -0.18 * s))
    g.position.set(x, 0.3, z)
    return solid(g)
  }
  const flowers = ['#ff9eb5', '#ffd75e', '#ffffff', '#b7a4ff', '#ff8a65']
  const planter = (x: number, z: number, len: number, alongX: boolean) => {
    const g = new THREE.Group()
    g.add(at(rb(alongX ? len : 0.7, 0.55, alongX ? 0.7 : len, '#7a5a40', 0.05), 0, 0.275, 0))
    for (let t = -len / 2 + 0.4; t < len / 2 - 0.2; t += 0.55) {
      g.add(at(sph(0.3 + rnd() * 0.08, rnd() < 0.5 ? '#79c768' : '#5fae57'), alongX ? t : 0, 0.65, alongX ? 0 : t))
      if (rnd() < 0.6) g.add(at(sph(0.08, flowers[Math.floor(rnd() * flowers.length)]), (alongX ? t : 0) + 0.12, 0.88, (alongX ? 0 : t) + 0.1))
    }
    g.position.set(x, 0.3, z)
    return solid(g)
  }
  planter(12, -10.4, 5, true)
  planter(21.3, -1.5, 5, false)
  planter(21.3, 6.5, 5, false)
  planter(8.5, 10.4, 3.5, true)
  tree(5.4, -10, 0.9)
  tree(21, 2.6, 0.85)
  tree(5.4, 10, 0.8)
  tree(16.5, 10.1, 0.8)

  // greenhouse (back right)
  const gh = new THREE.Group()
  const ghW = 6
  const ghD = 4.6
  const ghH = 2.0
  const ghGlass = new THREE.MeshStandardMaterial({ color: '#e8fff0', transparent: true, opacity: 0.28, roughness: 0.05, depthWrite: false })
  gh.add(at(new THREE.Mesh(new THREE.BoxGeometry(ghW, ghH, ghD), ghGlass), 0, ghH / 2, 0))
  const roofL = new THREE.Mesh(new THREE.BoxGeometry(ghW, 0.04, ghD / 2 / Math.cos(0.55)), ghGlass)
  roofL.position.set(0, ghH + Math.tan(0.55) * ghD / 4, -ghD / 4)
  roofL.rotation.x = 0.55
  const roofR = roofL.clone()
  roofR.position.z = ghD / 4
  roofR.rotation.x = -0.55
  gh.add(roofL, roofR)
  const white = '#f4f1ea'
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) gh.add(at(rb(0.08, ghH, 0.08, white, 0.02), (sx * ghW) / 2, ghH / 2, (sz * ghD) / 2))
  for (let x = -ghW / 2; x <= ghW / 2 + 0.01; x += 1.5) {
    gh.add(at(rb(0.06, ghH, 0.06, white, 0.01), x, ghH / 2, ghD / 2), at(rb(0.06, ghH, 0.06, white, 0.01), x, ghH / 2, -ghD / 2))
  }
  gh.add(at(rb(ghW + 0.1, 0.07, 0.07, white, 0.01), 0, ghH + Math.tan(0.55) * ghD / 2, 0))
  for (const z of [-ghD / 2, ghD / 2]) gh.add(at(rb(ghW + 0.1, 0.07, 0.07, white, 0.01), 0, ghH, z))
  // plants inside, on two benches
  for (const z of [-1.2, 1.2]) {
    gh.add(at(rb(ghW - 0.8, 0.5, 0.9, '#8a6a4d', 0.04), 0, 0.25, z))
    for (let x = -2.3; x <= 2.3; x += 0.55) {
      gh.add(at(sph(0.24 + rnd() * 0.08, rnd() < 0.5 ? '#6fbf5e' : '#8ad36f'), x, 0.72, z))
      if (rnd() < 0.5) gh.add(at(sph(0.08, flowers[Math.floor(rnd() * flowers.length)]), x + 0.1, 0.95, z + 0.1))
    }
  }
  const ghLight = new THREE.PointLight(0xfff0c8, 0.4, 7, 1.6)
  ghLight.position.set(0, 1.8, 0)
  gh.add(ghLight)
  lamps.push(ghLight)
  gh.position.set(17.8, 0.3, -7.6)
  solid(gh)

  // water tower (back, next to the partition)
  const wt = new THREE.Group()
  for (const [lx, lz] of [[-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]]) wt.add(at(rb(0.14, 2.2, 0.14, '#3a3836', 0.02), lx, 1.1, lz))
  wt.add(at(cyl(1.25, 1.25, 1.9, '#8b6142', 20), 0, 3.15, 0))
  for (const y of [2.55, 3.15, 3.75]) wt.add(at(cyl(1.28, 1.28, 0.06, '#3a3836', 20), 0, y, 0))
  wt.add(at(new THREE.Mesh(new THREE.ConeGeometry(1.4, 0.8, 20), mat('#6e4d36')), 0, 4.5, 0))
  wt.traverse((o: Any) => o.isMesh && shadowy(o))
  wt.position.set(7.4, 0.3, -8.9)
  solid(wt)

  // picnic table + benches
  const picnic = new THREE.Group()
  picnic.add(at(rb(3.0, 0.1, 1.1, '#b07b4f', 0.03), 0, 0.78, 0))
  for (const dz of [-1.05, 1.05]) picnic.add(at(rb(3.0, 0.08, 0.38, '#b07b4f', 0.03), 0, 0.45, dz))
  for (const dx of [-1.2, 1.2]) picnic.add(at(rb(0.12, 0.78, 2.4, '#8a5f3d', 0.02), dx, 0.39, 0))
  picnic.position.set(13, 0.3, 1.05)
  scene.add(picnic)
  block(11.5, 0.5, 14.5, 1.6)
  scene.add(at(cyl(0.16, 0.12, 0.26, '#ffffff'), 12.6, 0.3 + 0.96, 1.0), at(cyl(0.16, 0.12, 0.26, '#ff9eb5'), 13.5, 0.3 + 0.96, 1.15))

  // barbecue grill
  const grill = new THREE.Group()
  const bowl = new THREE.Mesh(new THREE.SphereGeometry(0.45, 20, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), mat('#2b2b2d', { roughness: 0.5 }))
  bowl.position.y = 0.95
  grill.add(shadowy(bowl))
  const lid = new THREE.Mesh(new THREE.SphereGeometry(0.45, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2.6), mat('#2b2b2d', { roughness: 0.5 }))
  lid.position.set(0.18, 1.0, 0)
  lid.rotation.z = -0.9
  grill.add(shadowy(lid))
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2
    const leg = at(rb(0.05, 0.9, 0.05, '#2b2b2d', 0.01), Math.cos(a) * 0.3, 0.45, Math.sin(a) * 0.3)
    leg.rotation.z = Math.cos(a) * 0.15
    grill.add(leg)
  }
  const coals = new THREE.Mesh(new THREE.CircleGeometry(0.38, 20), new THREE.MeshStandardMaterial({ color: '#ff7a3d', emissive: '#ff5a1f', emissiveIntensity: 0.6, toneMapped: false }))
  coals.rotation.x = -Math.PI / 2
  coals.position.y = 0.97
  glows.push(coals)
  grill.add(coals)
  grill.position.set(18.6, 0.3, 1.0)
  solid(grill)

  // deck chairs under a parasol
  const lounger = (x: number, z: number, color: string) => {
    const g = new THREE.Group()
    g.add(at(rb(0.75, 0.1, 1.7, '#c9a27a', 0.03), 0, 0.32, 0))
    g.add(at(rb(0.7, 0.06, 1.2, color, 0.03), 0, 0.4, 0.2))
    const back = at(rb(0.7, 0.06, 0.8, color, 0.03), 0, 0.62, -0.75)
    back.rotation.x = -0.9
    g.add(back)
    for (const sx of [-0.32, 0.32]) for (const sz of [-0.7, 0.7]) g.add(at(rb(0.05, 0.3, 0.05, '#8a6a4d', 0.01), sx, 0.15, sz))
    g.position.set(x, 0.3, z)
    return solid(g)
  }
  lounger(10.6, 8.6, '#7fb8e6')
  lounger(13.6, 8.6, '#ffffff')
  const parasol = new THREE.Group()
  parasol.add(at(cyl(0.04, 0.04, 2.4, '#d9d2c5'), 0, 1.2, 0))
  parasol.add(at(new THREE.Mesh(new THREE.ConeGeometry(1.5, 0.55, 12), mat('#f6efe2')), 0, 2.45, 0))
  parasol.position.set(12.1, 0.3, 8.9)
  parasol.traverse((o: Any) => o.isMesh && shadowy(o))
  scene.add(parasol)
  block(12.0, 8.8, 12.2, 9.0)
  scene.add(at(cyl(0.28, 0.28, 0.5, '#d9d2c5'), 12.1, 0.55, 7.4))

  // string lights in zig-zags over the terrace
  const bulbMat = new THREE.MeshStandardMaterial({ color: '#fff1c4', emissive: '#ffd27a', emissiveIntensity: 0.3, toneMapped: false })
  nightGlow.push([bulbMat, 0.3, 2.2])
  const bulbGeo = new THREE.SphereGeometry(0.07, 8, 6)
  const poles: Array<[number, number]> = [[LOFT_X1 + 0.4, -10.6], [21.6, -10.6], [21.6, 10.6], [LOFT_X1 + 0.4, 10.6], [LOFT_X1 + 0.4, -1.5], [21.6, -2]]
  for (const [x, z] of poles) scene.add(at(rb(0.08, 3.4, 0.08, steel, 0.02), x, 0.3 + 1.7, z))
  const strand = (a: [number, number], b: [number, number]) => {
    const pts: Any[] = []
    for (let i = 0; i <= 24; i++) {
      const t = i / 24
      pts.push(new THREE.Vector3(a[0] + (b[0] - a[0]) * t, 0.3 + 3.3 - Math.sin(t * Math.PI) * 0.8, a[1] + (b[1] - a[1]) * t))
    }
    const curve = new THREE.CatmullRomCurve3(pts)
    scene.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 48, 0.012, 4, false), mat('#2c2c30')))
    for (let i = 1; i < 16; i++) scene.add(at(new THREE.Mesh(bulbGeo, bulbMat), ...(curve.getPoint(i / 16).toArray() as [number, number, number])))
  }
  strand(poles[0], poles[5])
  strand(poles[5], poles[4])
  strand(poles[4], poles[2])
  strand(poles[2], poles[3])
  strand(poles[1], poles[5])
  for (const [x, z] of [[10, -4], [15, 5]]) {
    const l = new THREE.PointLight(0xffc77a, 0.15, 10, 1.4)
    l.position.set(x, 2.6, z)
    scene.add(l)
    lamps.push(l)
  }
  // ── characters ──
  type Char = {
    id: TeamId
    root: Any
    anchor: Any
    mixer: Any | null
    clips: Record<string, Any>
    current: Any | null
    pos: Any
    path: Any[]
    spot: Spot
    mood: CharMood
    wanderAt: number
    walking: boolean
    /** hurrying to the desk for a fresh task */
    run: boolean
  }
  const chars: Char[] = []
  const charGroup = new THREE.Group()
  scene.add(charGroup)

  teams.forEach((t) => {
    const root = new THREE.Group()
    // placeholder until the GLB arrives: a soft bean in the team colour
    const bean = new THREE.Group()
    bean.add(at(rb(0.7, 1.0, 0.6, t.colors.accent, 0.3), 0, 0.5, 0))
    bean.add(at(sph(0.42, t.colors.accent), 0, 1.15, 0))
    root.add(bean)
    const anchor = new THREE.Object3D()
    anchor.position.set(0, 2.05, 0)
    root.add(anchor)
    const desk = desks.get(t.id)!
    desk.taken = t.id
    root.position.set(desk.x, 0.3, desk.z)
    charGroup.add(root)
    const c: Char = {
      id: t.id,
      root,
      anchor,
      mixer: null,
      clips: {},
      current: null,
      pos: root.position,
      path: [],
      spot: desk,
      mood: 'working',
      wanderAt: 0,
      walking: false,
      run: false,
    }
    chars.push(c)
    loadGlb(t.animal, c, bean)
  })

  async function loadGlb(animal: Animal, c: Char, bean: Any) {
    try {
      const gltf = await loader.parseAsync(await glbs.get(animal)!, '/live/characters/')
      const model = SkeletonUtils.clone ? SkeletonUtils.clone(gltf.scene) : gltf.scene
      model.traverse((o: Any) => {
        if (o.isMesh) {
          o.castShadow = true
          o.receiveShadow = true
          o.frustumCulled = false
        }
      })
      const box = new THREE.Box3().setFromObject(model)
      const size = box.getSize(new THREE.Vector3())
      model.scale.setScalar(1.45 / Math.max(size.y, 0.001))
      box.setFromObject(model)
      model.position.y -= box.min.y
      c.root.remove(bean)
      c.root.add(model)
      c.mixer = new THREE.AnimationMixer(model)
      for (const clip of gltf.animations ?? []) c.clips[clip.name.toLowerCase()] = clip
      play(c, c.walking ? 'walk' : c.mood)
    } catch (err) {
      console.warn('[live] character', animal, err)
    }
  }

  function play(c: Char, what: CharMood | 'walk') {
    if (!c.mixer) return
    const names = Object.keys(c.clips)
    const find = (n: string) => c.clips[n] ?? c.clips[names.find((k) => k.startsWith(n)) ?? '']
    const clip = CLIP_FOR[what].map(find).find(Boolean) ?? Object.values(c.clips)[0]
    if (!clip) return
    const action = c.mixer.clipAction(clip)
    action.timeScale = what === 'walk' && c.run ? 1.8 : 1
    if (c.current === action) return
    action.reset().fadeIn(0.25).play()
    c.current?.fadeOut(0.25)
    c.current = action
  }

  function rebuildNav() {
    nav.rebuild(obstacles, 0.28)
    navDirty = false
  }

  // A* around the furniture (and around animals standing still); the old
  // aisle route is only a fallback if the grid has no way through.
  function routeTo(c: Char, s: Spot) {
    if (navDirty) rebuildNav()
    const p = c.pos
    const others = chars.filter((o) => o !== c && !o.path.length).map((o) => ({ x: o.pos.x, z: o.pos.z, r: 0.55 }))
    const found = nav.find(p.x, p.z, s.x, s.z, others) ?? nav.find(p.x, p.z, s.x, s.z)
    if (found) {
      c.path = found.map(([x, z]) => new THREE.Vector3(x, 0.3, z))
      return
    }
    const lane = (z: number) => (Math.abs(z) > AISLE ? Math.sign(z) * AISLE : z)
    const z0 = lane(p.z)
    const z1 = lane(s.z)
    const pts: Array<[number, number]> = []
    if (Math.abs(z0 - p.z) > 0.05) pts.push([p.x, z0])
    pts.push([s.x, z0])
    if (Math.abs(z1 - z0) > 0.05) pts.push([s.x, z1])
    pts.push([s.x, s.z])
    c.path = pts.map(([x, z]) => new THREE.Vector3(x, 0.3, z))
  }

  function moveTo(c: Char, s: Spot, run = false) {
    if (c.spot === s && !c.path.length) return
    c.run = run
    if (c.walking) play(c, 'walk')
    if (c.spot.taken === c.id) c.spot.taken = undefined
    s.taken = c.id
    c.spot = s
    routeTo(c, s)
  }

  function freeLounge(exclude?: Spot): Spot {
    const free = spots.filter((s) => !s.taken && s !== exclude)
    return free[Math.floor(Math.random() * free.length)] ?? spots[0]
  }

  // meeting seats: behind the six chairs, facing the table
  const meetSpots: Spot[] = [
    ...[-2, 0, 2].flatMap((dx) => [
      { x: MEET.tx + dx, z: MEET.tz - 1.7, face: 0, kind: 'meet' as const },
      { x: MEET.tx + dx, z: MEET.tz + 1.7, face: Math.PI, kind: 'meet' as const },
    ]),
    // the two heads of the table: spares for agents that join later
    { x: MEET.tx - 4.05, z: MEET.tz, face: Math.PI / 2, kind: 'meet' },
    { x: MEET.tx + 4.05, z: MEET.tz, face: -Math.PI / 2, kind: 'meet' },
  ]
  let meeting = false

  function placeFor(c: Char): Spot {
    if (meeting) return meetSpots.find((s) => s.taken === c.id) ?? meetSpots.find((s) => !s.taken) ?? freeLounge()
    if (c.mood === 'working') return desks.get(c.id)!
    if (c.mood === 'alert') return waves.get(c.id)!
    return c.spot.kind === 'lounge' ? c.spot : freeLounge()
  }

  // ── weather ──
  const clouds = new THREE.Group()
  for (let i = 0; i < 6; i++) {
    const c = new THREE.Group()
    for (const [x, y, z, r] of [[0, 0, 0, 1.2], [1.2, -0.15, 0.2, 0.9], [-1.1, -0.2, -0.1, 0.85], [0.4, 0.5, -0.2, 0.75]] as const) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(r, 20, 14), mat('#ffffff', { transparent: true, opacity: 0.92 }))
      m.position.set(x, y, z)
      m.castShadow = true
      c.add(m)
    }
    c.position.set(-26 + i * 10, 17 + (i % 2) * 1.5, -20 + ((i * 7) % 12))
    c.userData.speed = 0.25 + (i % 3) * 0.1
    clouds.add(c)
  }
  scene.add(clouds)
  clouds.visible = false
  const RAIN = mobile ? 600 : 1300
  const rainGeo = new THREE.BufferGeometry()
  const rainPos = new Float32Array(RAIN * 3)
  for (let i = 0; i < RAIN; i++) {
    rainPos[i * 3] = (rnd() - 0.5) * islandW * 1.3
    rainPos[i * 3 + 1] = rnd() * 16
    rainPos[i * 3 + 2] = (rnd() - 0.5) * islandD * 1.3
  }
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3))
  const rain = new THREE.Points(rainGeo, new THREE.PointsMaterial({ color: 0xa9c8ff, size: 0.08, transparent: true, opacity: 0.75 }))
  rain.visible = false
  scene.add(rain)

  let weather: Weather = 'sunny'
  let daypart: Daypart = daypartOf()
  let flash = 0
  function applyLight() {
    const [sky, ground, hi, sunC, si, lamp] = LIGHTS[daypart]
    const dim = weather === 'storm' ? 0.55 : weather === 'rain' ? 0.7 : weather === 'cloudy' ? 0.88 : 1
    hemi.color.set(sky)
    hemi.groundColor.set(ground)
    hemi.intensity = hi * (0.6 + 0.4 * dim)
    sun.color.set(sunC)
    sun.intensity = si * dim
    for (const l of lamps) l.intensity = lamp
    const night = daypart === 'night' || daypart === 'dusk'
    for (const p of panes) p.material = mat('#bfe6ff', { emissive: '#ffd98a', emissiveIntensity: night ? 0.9 : 0 })
    for (const o of glows) o.material.emissiveIntensity = night ? 1.4 : 0.5
    for (const [m, d, n] of nightGlow) m.emissiveIntensity = night ? n : d
    clouds.visible = weather !== 'sunny'
    rain.visible = weather === 'rain' || weather === 'storm'
  }
  applyLight()

  // ── fit ──
  function resize() {
    const w = container.clientWidth || 1
    const h = container.clientHeight || 1
    renderer.setSize(w, h, false)
    renderer.domElement.style.width = `${w}px`
    renderer.domElement.style.height = `${h}px`
    const aspect = w / h
    const span = (islandW + islandD) * 0.66
    const halfH = Math.max(span / 2 / aspect, span * 0.34)
    camera.left = -halfH * aspect
    camera.right = halfH * aspect
    camera.top = halfH
    camera.bottom = -halfH
    camera.updateProjectionMatrix()
  }
  const ro = new ResizeObserver(resize)
  ro.observe(container)
  resize()

  // ── picking: an animal, else a pod ──
  let pickFn: (id: TeamId | null) => void = () => {}
  let down: [number, number] | null = null
  const ray = new THREE.Raycaster()
  const onDown = (e: PointerEvent) => (down = [e.clientX, e.clientY])
  const onUp = (e: PointerEvent) => {
    if (!down) return
    const moved = Math.hypot(e.clientX - down[0], e.clientY - down[1])
    down = null
    if (moved > 6) return
    const rect = renderer.domElement.getBoundingClientRect()
    const p = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1)
    ray.setFromCamera(p, camera)
    const charHit = ray.intersectObjects(charGroup.children, true)[0]
    if (charHit) {
      let o = charHit.object
      while (o && o.parent !== charGroup) o = o.parent
      const c = chars.find((x) => x.root === o)
      if (c) return pickFn(c.id)
    }
    const hit = ray.intersectObjects(pickables, false)[0]
    pickFn(hit ? hit.object.userData.team : null)
  }
  renderer.domElement.addEventListener('pointerdown', onDown)
  renderer.domElement.addEventListener('pointerup', onUp)

  // ── camera glide ──
  let glide: { from: Any; to: Any; o0: Any; o1: Any; z0: number; z1: number; t: number } | null = null
  let follow: Char | null = null
  function focus(id: TeamId | null) {
    const c = chars.find((x) => x.id === id) ?? null
    follow = c
    const to = c ? new THREE.Vector3(c.pos.x, 1, c.pos.z) : HOME_TARGET.clone()
    const o0 = camera.position.clone().sub(controls.target)
    // going home also swings the view back to the classic 45° angle
    const o1 = c ? o0.clone() : HOME_OFFSET.clone()
    glide = { from: controls.target.clone(), to, o0, o1, z0: camera.zoom, z1: c ? (mobile ? 2.4 : 2.6) : 1, t: 0 }
  }

  // ── loop ──
  let frameFn: (a: Record<TeamId, Anchor>) => void = () => {}
  const clock = new THREE.Clock()
  const v = new THREE.Vector3()
  const tmp = new THREE.Vector3()
  let raf = 0
  let running = true
  const ease = (x: number) => 1 - Math.pow(1 - x, 3)
  const SPEED = 1.5
  const turn = (from: number, to: number, k: number) => from + ((((to - from) % (Math.PI * 2)) + Math.PI * 3) % (Math.PI * 2) - Math.PI) * k

  let lastW = 0
  let lastH = 0
  function tick() {
    raf = requestAnimationFrame(tick)
    if (!running) return
    // After a client-side navigation the container can get its real size a
    // few frames after mount; follow it instead of trusting the first read.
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
      c.mixer?.update(dt)
      if (c.path.length) {
        const next = c.path[0]
        tmp.subVectors(next, c.pos)
        tmp.y = 0
        const d = tmp.length()
        if (d < 0.06) {
          c.path.shift()
        } else {
          c.pos.addScaledVector(tmp.normalize(), Math.min(d, (c.run ? SPEED * 2.1 : SPEED) * dt))
          c.root.rotation.y = turn(c.root.rotation.y, Math.atan2(tmp.x, tmp.z), Math.min(1, dt * 10))
        }
        if (!c.walking) {
          c.walking = true
          play(c, 'walk')
        }
        if (!c.mixer) c.pos.y = 0.3 + Math.abs(Math.sin(t * 10)) * 0.08
      } else {
        if (c.walking) {
          c.walking = false
          c.run = false
          c.pos.y = 0.3
          play(c, c.mood)
        }
        c.root.rotation.y = turn(c.root.rotation.y, c.spot.face, Math.min(1, dt * 6))
        if (!c.mixer) c.pos.y = 0.3 + (c.mood === 'alert' ? Math.max(0, Math.sin(t * 5)) * 0.25 : 0)
        // idle animals stroll to another lounge spot now and then
        if (!meeting && (c.mood === 'idle' || c.mood === 'sleeping' || c.mood === 'planned') && t > c.wanderAt) {
          c.wanderAt = t + 18 + Math.random() * 30
          if (Math.random() < (c.mood === 'idle' ? 0.8 : 0.35)) moveTo(c, freeLounge(c.spot))
        }
      }
    }

    // furniture streamed in: refresh the grid and re-plan anyone mid-walk
    if (navDirty && t - navAt > 0.5) {
      navAt = t
      rebuildNav()
      for (const c of chars) if (c.path.length) routeTo(c, c.spot)
    }

    // personal space: walkers slide past each other (and around animals standing still)
    for (let a = 0; a < chars.length; a++) {
      for (let b = a + 1; b < chars.length; b++) {
        const A = chars[a]
        const B = chars[b]
        const aw = A.path.length > 0
        const bw = B.path.length > 0
        if (!aw && !bw) continue
        const dx = B.pos.x - A.pos.x
        const dz = B.pos.z - A.pos.z
        const d = Math.hypot(dx, dz)
        const R = 0.8
        if (d >= R || d < 1e-4) continue
        // push apart, turned 35° so two animals meeting head-on step to the side and pass
        const k = (R - d) * Math.min(1, dt * 8)
        const ux = dx / d
        const uz = dz / d
        const rx = ux * 0.82 - uz * 0.57
        const rz = uz * 0.82 + ux * 0.57
        const sa = aw && bw ? 0.5 : aw ? 1 : 0
        const sb = 1 - sa
        if (sa) {
          const nx = A.pos.x - rx * k * sa
          const nz = A.pos.z - rz * k * sa
          if (nav.walkable(nx, nz)) A.pos.set(nx, A.pos.y, nz)
        }
        if (sb) {
          const nx = B.pos.x + rx * k * sb
          const nz = B.pos.z + rz * k * sb
          if (nav.walkable(nx, nz)) B.pos.set(nx, B.pos.y, nz)
        }
      }
    }

    if (glide) {
      glide.t = Math.min(1, glide.t + dt * 1.6)
      const k = ease(glide.t)
      controls.target.copy(glide.from).lerp(glide.to, k)
      camera.position.copy(controls.target).add(glide.o0.clone().lerp(glide.o1, k))
      camera.zoom = glide.z0 + (glide.z1 - glide.z0) * k
      camera.updateProjectionMatrix()
      if (glide.t >= 1) glide = null
    } else if (follow) {
      // keep the selected animal in view while it walks
      tmp.set(follow.pos.x, 1, follow.pos.z).sub(controls.target).multiplyScalar(Math.min(1, dt * 3))
      controls.target.add(tmp)
      camera.position.add(tmp)
    }
    controls.update()

    clouds.children.forEach((c: Any) => {
      c.position.x += c.userData.speed * dt
      if (c.position.x > 30) c.position.x = -30
    })
    if (rain.visible) {
      const pos = rainGeo.attributes.position
      for (let i = 0; i < RAIN; i++) {
        let y = pos.getY(i) - dt * 14
        if (y < 0) y += 16
        pos.setY(i, y)
      }
      pos.needsUpdate = true
    }
    if (weather === 'storm') {
      if (flash <= 0 && Math.random() < dt * 0.15) flash = 0.25
      if (flash > 0) {
        flash -= dt
        hemi.intensity = flash > 0.12 ? 4 : LIGHTS[daypart][2] * 0.6
      }
    }

    renderer.render(scene, camera)

    const rect = renderer.domElement.getBoundingClientRect()
    const anchors = {} as Record<TeamId, Anchor>
    for (const c of chars) {
      c.anchor.getWorldPosition(v)
      v.project(camera)
      anchors[c.id] = {
        x: ((v.x + 1) / 2) * rect.width,
        y: ((1 - v.y) / 2) * rect.height,
        visible: v.z > -1 && v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1,
      }
    }
    frameFn(anchors)
  }
  tick()

  const onVis = () => {
    running = document.visibilityState === 'visible'
    clock.getDelta()
  }
  document.addEventListener('visibilitychange', onVis)

  return {
    setMoods(m) {
      for (const c of chars) {
        const next = m[c.id]
        if (!next || next === c.mood) continue
        const gotTask = next === 'working' || next === 'alert'
        c.mood = next
        // a new task: hurry back to the desk (unless everyone is in a meeting)
        moveTo(c, placeFor(c), gotTask && !meeting)
        if (!c.path.length) play(c, c.mood)
      }
    },
    setWeather(w) {
      weather = w
      applyLight()
    },
    setDaypart(d) {
      daypart = d
      applyLight()
    },
    focus,
    setMeeting(on) {
      if (on === meeting) return
      meeting = on
      if (!on) for (const s of meetSpots) s.taken = undefined
      for (const c of chars) moveTo(c, placeFor(c), on)
    },
    home() {
      focus(null)
    },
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
      renderer.domElement.removeEventListener('pointerdown', onDown)
      renderer.domElement.removeEventListener('pointerup', onUp)
      controls.dispose()
      scene.traverse((o: Any) => o.geometry?.dispose?.())
      mats.forEach((m) => m.dispose())
      renderer.dispose()
      renderer.domElement.remove()
    },
  }
}
