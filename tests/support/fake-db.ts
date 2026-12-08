// An in-memory AgentAction table that understands the Prisma where-clauses lib/live uses, so the isolation tests run
// the real queries (lib/live/tasks.ts, engine.ts, activity.ts) without a database.
type Row = { id: string; userId: string | null; agent: string; action: string; target: string | null; detail: string | null; createdAt: Date }

export const rows: Row[] = []
let seq = 0
export function reset() {
  rows.length = 0
  keys.length = 0
  classes.length = 0
  changes.length = 0
  lunaLines.length = 0
  lunaStates.length = 0
}

function matchValue(v: unknown, cond: any): boolean {
  if (cond === null || typeof cond !== 'object' || cond instanceof Date) {
    return cond instanceof Date ? (v as Date).getTime() === cond.getTime() : v === cond
  }
  if ('in' in cond && !cond.in.includes(v)) return false
  if ('notIn' in cond && cond.notIn.includes(v)) return false
  if ('gte' in cond && !((v as Date) >= cond.gte)) return false
  if ('lt' in cond && !((v as Date) < cond.lt)) return false
  if ('lte' in cond && !((v as Date) <= cond.lte)) return false
  return true
}

function match(r: Row, where: any = {}): boolean {
  for (const [k, cond] of Object.entries(where)) {
    if (k === 'OR') {
      if (!(cond as any[]).some((w) => match(r, w))) return false
    } else if (k === 'AND') {
      if (!(cond as any[]).every((w) => match(r, w))) return false
    } else if (k === 'NOT') {
      if (match(r, cond)) return false
    } else if (!matchValue((r as any)[k], cond)) return false
  }
  return true
}

function pick(r: Row, select?: Record<string, boolean>) {
  if (!select) return { ...r }
  return Object.fromEntries(Object.keys(select).map((k) => [k, (r as any)[k]]))
}


function table<R extends { id: string; createdAt: Date }>(store: R[], defaults: () => Partial<R>) {
  const findIn = (args: any = {}) => {
    let out = store.filter((r) => match(r as any, args.where))
    const ob = args.orderBy?.createdAt
    if (ob) out = out.sort((a, b) => (ob === 'asc' ? 1 : -1) * (a.createdAt.getTime() - b.createdAt.getTime()))
    if (args.skip) out = out.slice(args.skip)
    return args.take ? out.slice(0, args.take) : out
  }
  return {
    async findMany(args: any) {
      return findIn(args).map((r) => pick(r as any, args?.select))
    },
    async findFirst(args: any) {
      const r = findIn(args)[0]
      return r ? pick(r as any, args?.select) : null
    },
    async findUnique(args: any) {
      const r = findIn(args)[0]
      return r ? pick(r as any, args?.select) : null
    },
    async count(args: any) {
      return findIn(args).length
    },
    async create({ data, select }: any) {
      const r = { id: `row${++seq}`, createdAt: new Date(Date.now() + seq), ...defaults(), ...data } as R
      store.push(r)
      return pick(r as any, select)
    },
    async update({ where, data, select }: any) {
      const r = store.find((x) => match(x as any, where))
      if (!r) throw new Error('fake-db: update found no row')
      Object.assign(r, data)
      return pick(r as any, select)
    },
    async updateMany({ where, data }: any) {
      const hit = store.filter((x) => match(x as any, where))
      hit.forEach((r) => Object.assign(r, data))
      return { count: hit.length }
    },
    async deleteMany({ where }: any) {
      const before = store.length
      for (let i = store.length - 1; i >= 0; i--) if (match(store[i] as any, where)) store.splice(i, 1)
      return { count: before - store.length }
    },
  }
}

const agentAction = table(rows, () => ({ userId: null, target: null, detail: null }))

type KeyRow = { id: string; userId: string; tokenHash: string; hint: string; name: string | null; createdAt: Date; lastUsedAt: Date | null; revokedAt: Date | null }
export const keys: KeyRow[] = []
const engineKey = table(keys, () => ({ name: null, lastUsedAt: null, revokedAt: null }))

// the owner's animals may read mail; the tests have none
const mailMessage = { findMany: async () => [] }

// 课表 (lib/school/classes.ts)
export const classes: any[] = []
export const changes: any[] = []
const schoolClass = table(classes, () => ({ location: null, from: null, until: null, updatedAt: new Date() }))
const classChange = table(changes, () => ({ classId: null, title: null, location: null, start: null, end: null }))

// Luna HUD (lib/home/luna.ts)
export const lunaLines: any[] = []
export const lunaStates: any[] = []
const lunaLine = table(lunaLines, () => ({ ref: null }))
const lunaState = {
  async findUnique({ where }: any) {
    return lunaStates.find((r) => r.userId === where.userId) ?? null
  },
  async upsert({ where, create, update }: any) {
    const r = lunaStates.find((x) => x.userId === where.userId)
    if (r) Object.assign(r, update, { updatedAt: new Date() })
    else lunaStates.push({ status: 'idle', home: null, weather: null, voice: null, ...create, updatedAt: new Date() })
  },
}

export const db = { agentAction, engineKey, mailMessage, schoolClass, classChange, lunaLine, lunaState }
