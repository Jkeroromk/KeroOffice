// Frame-rate budget for the 3D office. In a browser it draws at the screen's rate as before.
// As the desktop app's hub (Kero Office full screen on a second monitor all day, see
// desktop/src-tauri/src/hub.rs) it draws at 30 fps, 15 fps once nobody has touched it for a
// while, and not at all while Windows has the screens off. The app tells the page through
// localStorage kero_hub + a "kero-hub" event, and a "kero-display" event (off / on / dim).

const HUB_FPS = 30
const IDLE_FPS = 15
const IDLE_MS = 5 * 60_000

const isBrowser = typeof window !== 'undefined'
const readHub = () => {
  try {
    return isBrowser && localStorage.getItem('kero_hub') === '1'
  } catch {
    return false
  }
}

let hub = readHub()
let displayOff = false
let lastInput = isBrowser ? performance.now() : 0

if (isBrowser) {
  window.addEventListener('kero-hub', () => {
    hub = readHub()
    lastInput = performance.now()
  })
  window.addEventListener('kero-display', (e) => {
    displayOff = (e as CustomEvent<string>).detail === 'off'
    lastInput = performance.now()
  })
  const touched = () => {
    lastInput = performance.now()
  }
  for (const type of ['pointerdown', 'pointermove', 'wheel', 'keydown', 'touchstart'] as const) {
    window.addEventListener(type, touched, { passive: true, capture: true })
  }
}

/** Frames per second the office should draw now: Infinity = every frame, 0 = not at all. */
export function frameBudget(now = performance.now()): number {
  if (!hub) return Infinity
  if (displayOff) return 0
  return now - lastInput > IDLE_MS ? IDLE_FPS : HUB_FPS
}
