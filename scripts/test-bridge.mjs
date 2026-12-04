// Rules of lib/live/bridge.ts that decide what reaches Jason (Kero-Bridge task 028). No database, no network:
// '@/lib/db' and '@/lib/push' are replaced by stubs, TypeScript is stripped by Node itself (Node >= 22.18 / 23.6).
//
//   node scripts/test-bridge.mjs
import { register } from 'node:module'

const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const STUBS = {
  '@/lib/db': stub('export const db = {}'),
  '@/lib/push': stub('export async function notifyOwner() {}'),
}
const hooks = `
const STUBS = ${JSON.stringify(STUBS)}
const ROOT = ${JSON.stringify(new URL('../', import.meta.url).href)}
export async function resolve(spec, ctx, next) {
  if (STUBS[spec]) return { url: STUBS[spec], shortCircuit: true }
  if (spec.startsWith('@/')) return next(ROOT + spec.slice(2) + '.ts', ctx)
  return next(spec, ctx)
}`
register(stub(hooks))

const { cleanSnapshot, pushesFor, PUSH_ON } = await import('../lib/live/bridge.ts')
let ok = true
const expect = (name, good) => {
  ok &&= !!good
  console.log(`${good ? 'ok  ' : 'FAIL'}  ${name}`)
}
const task = (id, status, lead = 'q?') => ({ id, title: 't' + id, status, updated: '2026-12-04', lead, questions: [], progress: [], summary: [], links: {} })
const snap = (...tasks) => cleanSnapshot({ kind: 'bridge', tasks, leads: null, updated: 'x' })

const prev = snap(task('901', 'in_progress'), task('902', 'in_progress'), task('903', 'in_progress'), task('904', 'in_progress'))
// task 029: 小橘 shows when the manager last wrote its digest (optional, from newer runners)
expect('digest time survives cleanSnapshot', cleanSnapshot({ kind: 'bridge', tasks: [], leads: null, digest: '2026-12-04T15:02:11-05:00' }).digest === '2026-12-04T15:02:11-05:00')
expect('junk digest is dropped', !('digest' in cleanSnapshot({ kind: 'bridge', tasks: [], leads: null, digest: 'yesterday' })))
expect('no digest from older runners', !('digest' in cleanSnapshot({ kind: 'bridge', tasks: [], leads: null })))
expect('needs_manager survives cleanSnapshot', snap(task('901', 'needs_manager')).tasks[0]?.status === 'needs_manager')
expect('unknown status is still dropped', snap(task('905', 'weird')).tasks.length === 0)
const next = snap(task('901', 'needs_manager'), task('902', 'needs_jason'), task('903', 'blocked'), task('904', 'done'))
const pushes = pushesFor({ ...prev, received: 'x' }, next)
expect('only needs_jason is pushed', pushes.length === 1 && pushes[0].tag === 'bridge-902' && pushes[0].title.endsWith('等你决定'))
expect('PUSH_ON is needs_jason only', PUSH_ON.length === 1 && PUSH_ON[0] === 'needs_jason')
const again = pushesFor({ ...next, received: 'x' }, snap(task('901', 'needs_jason')))
expect('needs_manager -> needs_jason pushes', again.length === 1 && again[0].tag === 'bridge-901')
console.log(ok ? 'all good' : 'FAILED')
process.exit(ok ? 0 : 1)
