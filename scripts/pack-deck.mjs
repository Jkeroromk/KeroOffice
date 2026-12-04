// Packs the KeroDeck Stream Deck plugin (deck/com.kero.deck.sdPlugin) into
// public/downloads/KeroDeck.streamDeckPlugin — a .streamDeckPlugin is a zip with
// the .sdPlugin folder at its root; double-clicking it installs (or updates) the
// plugin. Runs before `next build` (scripts/vercel-build.sh), so /download always
// serves the plugin as it is in this commit. No dependencies: zip written by hand.
import { deflateRawSync } from 'node:zlib'
import { readFileSync, readdirSync, statSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

const ROOT = new URL('..', import.meta.url).pathname
const SRC = join(ROOT, 'deck', 'com.kero.deck.sdPlugin')
const OUT_DIR = join(ROOT, 'public', 'downloads')
const OUT = join(OUT_DIR, 'KeroDeck.streamDeckPlugin')

const TABLE = new Uint32Array(256).map((_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc32(buf) {
  let c = 0xffffffff
  for (const b of buf) c = TABLE[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function walk(dir) {
  return readdirSync(dir).sort().flatMap((name) => {
    const p = join(dir, name)
    return statSync(p).isDirectory() ? walk(p) : [p]
  })
}

const files = walk(SRC).filter((p) => !p.split(sep).some((s) => s.startsWith('.')))
const locals = []
const centrals = []
let offset = 0
for (const path of files) {
  const name = Buffer.from(('com.kero.deck.sdPlugin/' + relative(SRC, path)).split(sep).join('/'), 'utf8')
  const data = readFileSync(path)
  const deflated = deflateRawSync(data, { level: 9 })
  const stored = deflated.length >= data.length
  const body = stored ? data : deflated
  const crc = crc32(data)
  const head = Buffer.alloc(30)
  head.writeUInt32LE(0x04034b50, 0)
  head.writeUInt16LE(20, 4) // version needed
  head.writeUInt16LE(0x0800, 6) // UTF-8 names
  head.writeUInt16LE(stored ? 0 : 8, 8)
  head.writeUInt16LE(0, 10) // time
  head.writeUInt16LE(0x21, 12) // date: 1980-01-01, so the file is the same for the same input
  head.writeUInt32LE(crc, 14)
  head.writeUInt32LE(body.length, 18)
  head.writeUInt32LE(data.length, 22)
  head.writeUInt16LE(name.length, 26)
  head.writeUInt16LE(0, 28)
  locals.push(head, name, body)
  const cen = Buffer.alloc(46)
  cen.writeUInt32LE(0x02014b50, 0)
  cen.writeUInt16LE(20, 4)
  cen.writeUInt16LE(20, 6)
  cen.writeUInt16LE(0x0800, 8)
  cen.writeUInt16LE(stored ? 0 : 8, 10)
  cen.writeUInt16LE(0, 12)
  cen.writeUInt16LE(0x21, 14)
  cen.writeUInt32LE(crc, 16)
  cen.writeUInt32LE(body.length, 20)
  cen.writeUInt32LE(data.length, 24)
  cen.writeUInt16LE(name.length, 28)
  cen.writeUInt32LE(offset, 42)
  centrals.push(cen, name)
  offset += head.length + name.length + body.length
}
const central = Buffer.concat(centrals)
const end = Buffer.alloc(22)
end.writeUInt32LE(0x06054b50, 0)
end.writeUInt16LE(files.length, 8)
end.writeUInt16LE(files.length, 10)
end.writeUInt32LE(central.length, 12)
end.writeUInt32LE(offset, 16)
mkdirSync(OUT_DIR, { recursive: true })
writeFileSync(OUT, Buffer.concat([...locals, central, end]))
console.log(`KeroDeck: ${files.length} files → ${relative(ROOT, OUT)} (${Math.round(statSync(OUT).size / 1024)} KB)`)
