/**
 * Tiny navigation grid for the office floor: furniture footprints are rasterised
 * into blocked cells, A* finds a route, then the route is string-pulled so the
 * animals walk in straight lines instead of zig-zagging cell by cell.
 * Pure math, no three.js.
 */
export type Rect = { x0: number; z0: number; x1: number; z1: number }
export type Circle = { x: number; z: number; r: number }
type Pt = [number, number]

export type Poly = Array<[number, number]>

function inPoly(x: number, z: number, poly: Poly) {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i]
    const [xj, zj] = poly[j]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside
  }
  return inside
}

export class NavGrid {
  readonly cell: number
  /** start and goal are always walkable within this radius (they often sit inside a chair) */
  freeRadius = 0.7
  readonly nx: number
  readonly nz: number
  private readonly ox: number
  private readonly oz: number
  private blocked: Uint8Array
  // per-search overrides
  private free: Circle[] = []
  private extra: Circle[] = []

  /** A width × depth grid centred on the origin, or starting at (ox, oz) when given. */
  constructor(width: number, depth: number, ox?: number, oz?: number, cell = 0.25) {
    this.cell = cell
    this.ox = ox ?? -width / 2
    this.oz = oz ?? -depth / 2
    this.nx = Math.ceil(width / this.cell)
    this.nz = Math.ceil(depth / this.cell)
    this.blocked = new Uint8Array(this.nx * this.nz)
  }

  /**
   * Re-rasterise all obstacles, each grown by `pad` (the animals' radius).
   * With `areas`, every cell outside all of those polygons is blocked too.
   */
  rebuild(rects: Rect[], pad: number, areas?: Poly[]) {
    this.blocked.fill(0)
    if (areas?.length) {
      for (let j = 0; j < this.nz; j++)
        for (let i = 0; i < this.nx; i++) {
          const x = this.cx(i)
          const z = this.cz(j)
          if (!areas.some((a) => inPoly(x, z, a))) this.blocked[j * this.nx + i] = 1
        }
    }
    for (const r of rects) {
      const i0 = Math.max(0, Math.floor((r.x0 - pad - this.ox) / this.cell))
      const i1 = Math.min(this.nx - 1, Math.floor((r.x1 + pad - this.ox) / this.cell))
      const j0 = Math.max(0, Math.floor((r.z0 - pad - this.oz) / this.cell))
      const j1 = Math.min(this.nz - 1, Math.floor((r.z1 + pad - this.oz) / this.cell))
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) this.blocked[j * this.nx + i] = 1
    }
  }

  private cx(i: number) {
    return this.ox + (i + 0.5) * this.cell
  }
  private cz(j: number) {
    return this.oz + (j + 0.5) * this.cell
  }

  /** Can an animal stand at world (x, z)? Honours the current search's free / extra circles. */
  walkable(x: number, z: number): boolean {
    const i = Math.floor((x - this.ox) / this.cell)
    const j = Math.floor((z - this.oz) / this.cell)
    if (i < 0 || j < 0 || i >= this.nx || j >= this.nz) return false
    for (const f of this.free) if ((x - f.x) ** 2 + (z - f.z) ** 2 <= f.r * f.r) return true
    if (this.blocked[j * this.nx + i]) return false
    for (const e of this.extra) if ((x - e.x) ** 2 + (z - e.z) ** 2 <= e.r * e.r) return false
    return true
  }

  /** open floor: like walkable(), but the clearings around seats and lounge spots don't count */
  open(x: number, z: number): boolean {
    const i = Math.floor((x - this.ox) / this.cell)
    const j = Math.floor((z - this.oz) / this.cell)
    if (i < 0 || j < 0 || i >= this.nx || j >= this.nz) return false
    return !this.blocked[j * this.nx + i]
  }

  /** The nearest open-floor point to (x, z) within `maxR` metres (rings of cells outwards), or null. */
  nearestOpen(x: number, z: number, maxR = 1.5): Pt | null {
    if (this.open(x, z)) return [x, z]
    const steps = Math.ceil(maxR / this.cell)
    for (let r = 1; r <= steps; r++) {
      let best: Pt | null = null
      let bd = Infinity
      for (let dj = -r; dj <= r; dj++)
        for (let di = -r; di <= r; di++) {
          if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue
          const px = x + di * this.cell
          const pz = z + dj * this.cell
          if (!this.open(px, pz)) continue
          const d = di * di + dj * dj
          if (d < bd) {
            bd = d
            best = [px, pz]
          }
        }
      if (best) return best
    }
    return null
  }

  private ok(i: number, j: number) {
    return i >= 0 && j >= 0 && i < this.nx && j < this.nz && this.walkable(this.cx(i), this.cz(j))
  }

  private sees(a: Pt, b: Pt): boolean {
    const d = Math.hypot(b[0] - a[0], b[1] - a[1])
    const n = Math.max(1, Math.ceil(d / (this.cell * 0.4)))
    for (let k = 1; k < n; k++) {
      const t = k / n
      if (!this.walkable(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)) return false
    }
    return true
  }

  /**
   * Route from (sx, sz) to (gx, gz). Start and goal often sit tucked into furniture
   * (a chair, a sofa), so a small circle around each is always walkable.
   * `others` are animals standing still: steer around them.
   * `startFree`: how much of the start may overlap furniture. An animal already out on open floor passes a
   * small one, so a re-plan mid-walk can't cut a corner through a table.
   */
  find(sx: number, sz: number, gx: number, gz: number, others: Circle[] = [], startFree = this.freeRadius): Pt[] | null {
    this.free = [
      { x: sx, z: sz, r: startFree },
      { x: gx, z: gz, r: this.freeRadius },
    ]
    this.extra = others
    try {
      const nx = this.nx
      const N = nx * this.nz
      const clampI = (x: number) => Math.min(nx - 1, Math.max(0, Math.floor((x - this.ox) / this.cell)))
      const clampJ = (z: number) => Math.min(this.nz - 1, Math.max(0, Math.floor((z - this.oz) / this.cell)))
      const s = clampJ(sz) * nx + clampI(sx)
      const g = clampJ(gz) * nx + clampI(gx)
      if (this.sees([sx, sz], [gx, gz])) return [[gx, gz]]

      const gs = new Float32Array(N).fill(Infinity)
      const from = new Int32Array(N).fill(-1)
      const closed = new Uint8Array(N)
      const gi = g % nx
      const gj = (g / nx) | 0
      const h = (k: number) => {
        const dx = Math.abs((k % nx) - gi)
        const dz = Math.abs(((k / nx) | 0) - gj)
        return Math.max(dx, dz) + 0.4142 * Math.min(dx, dz)
      }
      // binary heap of [f, node]
      const heap: number[] = []
      const push = (f: number, k: number) => {
        heap.push(f, k)
        let c = heap.length / 2 - 1
        while (c > 0) {
          const p = ((c - 1) / 2) | 0
          if (heap[p * 2] <= heap[c * 2]) break
          ;[heap[p * 2], heap[c * 2]] = [heap[c * 2], heap[p * 2]]
          ;[heap[p * 2 + 1], heap[c * 2 + 1]] = [heap[c * 2 + 1], heap[p * 2 + 1]]
          c = p
        }
      }
      const pop = (): number => {
        const top = heap[1]
        // heap is flat [f0, k0, f1, k1, …]: take the last pair off the end
        const lastK = heap.pop()!
        const lastF = heap.pop()!
        if (heap.length) {
          heap[0] = lastF
          heap[1] = lastK
          let c = 0
          const n = heap.length / 2
          for (;;) {
            const l = c * 2 + 1
            const r = l + 1
            let m = c
            if (l < n && heap[l * 2] < heap[m * 2]) m = l
            if (r < n && heap[r * 2] < heap[m * 2]) m = r
            if (m === c) break
            ;[heap[m * 2], heap[c * 2]] = [heap[c * 2], heap[m * 2]]
            ;[heap[m * 2 + 1], heap[c * 2 + 1]] = [heap[c * 2 + 1], heap[m * 2 + 1]]
            c = m
          }
        }
        return top
      }

      gs[s] = 0
      push(h(s), s)
      const DIRS: Array<[number, number, number]> = [
        [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
        [1, 1, 1.4142], [1, -1, 1.4142], [-1, 1, 1.4142], [-1, -1, 1.4142],
      ]
      let found = false
      let guard = 0
      while (heap.length && guard++ < 40000) {
        const k = pop()
        if (closed[k]) continue
        if (k === g) {
          found = true
          break
        }
        closed[k] = 1
        const i = k % nx
        const j = (k / nx) | 0
        for (const [di, dj, w] of DIRS) {
          const ni = i + di
          const nj = j + dj
          if (!this.ok(ni, nj)) continue
          // no corner cutting through blocked cells
          if (di && dj && (!this.ok(i + di, j) || !this.ok(i, j + dj))) continue
          const nk = nj * nx + ni
          if (closed[nk]) continue
          const ng = gs[k] + w
          if (ng < gs[nk]) {
            gs[nk] = ng
            from[nk] = k
            push(ng + h(nk), nk)
          }
        }
      }
      if (!found) return null

      const cells: Pt[] = []
      for (let k = g; k !== -1 && k !== s; k = from[k]) cells.push([this.cx(k % nx), this.cz((k / nx) | 0)])
      cells.reverse()
      cells[cells.length - 1] = [gx, gz]
      // string pulling
      const out: Pt[] = []
      let cur: Pt = [sx, sz]
      let idx = 0
      while (idx < cells.length) {
        let far = idx
        for (let k = cells.length - 1; k > idx; k--) {
          if (this.sees(cur, cells[k])) {
            far = k
            break
          }
        }
        out.push(cells[far])
        cur = cells[far]
        idx = far + 1
      }
      return out
    } finally {
      this.free = []
      this.extra = []
    }
  }
}
