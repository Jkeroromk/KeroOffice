// URLs for the office's cached art. public/live/characters/* is served with a one-day cache
// (next.config.mjs), so every URL carries the file's content hash: a new model shows on the next load.
const CHAR_HASHES: Record<string, string> = (() => {
  try {
    return JSON.parse(process.env.NEXT_PUBLIC_LIVE_CHAR_HASHES || '{}')
  } catch {
    return {}
  }
})()

export function charUrl(animal: string): string {
  const file = `${animal}.glb`
  const v = CHAR_HASHES[file]
  return `/live/characters/${file}${v ? `?v=${v}` : ''}`
}
