// An in-memory AgentAction table that understands the Prisma where-clauses lib/live uses, so the isolation tests run
// the real queries (lib/live/tasks.ts, engine.ts, activity.ts) without a database.
type Row = { id: string; userId: string | null; agent: string; action: string; target: string | null; detail: string | null; createdAt: Date }

export const rows: Row[] = []
let seq = 0
export function reset() {
  rows.length = 0
}

function matchValue(v: unknown, cond: any): boolean {
  if (cond === null || typeof cond !== 'object' || cond instanceof Date) {
    return cond instanceof Date ? (v as Date).getTime() === cond.getTime() : v === cond
  }
  if ('in' in cond && !cond.in.includes(v)) return false
  if ('notIn' in cond && cond.notIn.includes(v)) return false
  if ('gte' in cond && !((v as Date) >= cond.gte)) return false
  if ('lt' in cond && !((v as Date) < cond.lt)) return false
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

function find(args: any = {}): Row[] {
  let out = rows.filter((r) => match(r, args.where))
  const ob = args.orderBy?.createdAt
  if (ob) out = out.sort((a, b) => (ob === 'asc' ? 1 : -1) * (a.createdAt.getTime() - b.createdAt.getTime()))
  return args.take ? out.slice(0, args.take) : out
}

const agentAction = {
  async findMany(args: any) {
    return find(args).map((r) => pick(r, args?.select))
  },
  async findFirst(args: any) {
    const r = find(args)[0]
    return r ? pick(r, args?.select) : null
  },
  async create({ data, select }: any) {
    const r: Row = { id: `row${++seq}`, userId: null, target: null, detail: null, createdAt: new Date(Date.now() + seq), ...data }
    rows.push(r)
    return pick(r, select)
  },
  async update({ where, data, select }: any) {
    const r = rows.find((x) => match(x, where))
    if (!r) throw new Error('fake-db: update found no row')
    Object.assign(r, data)
    return pick(r, select)
  },
  async updateMany({ where, data }: any) {
    const hit = rows.filter((x) => match(x, where))
    hit.forEach((r) => Object.assign(r, data))
    return { count: hit.length }
  },
  async deleteMany({ where }: any) {
    const before = rows.length
    for (let i = rows.length - 1; i >= 0; i--) if (match(rows[i], where)) rows.splice(i, 1)
    return { count: before - rows.length }
  },
}

// the owner's animals may read mail; the tests have none
const mailMessage = { findMany: async () => [] }

export const db = { agentAction, mailMessage }
