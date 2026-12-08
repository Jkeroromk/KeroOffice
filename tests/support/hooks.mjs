// Lets `node --test` load the app's TypeScript directly (Node strips the types): resolves the "@/..." alias and
// extensionless imports, and swaps the database and Clerk for the in-memory fakes next to this file.
import { existsSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const swap = {
  '@/lib/db': 'tests/support/fake-db.ts',
  '@clerk/nextjs/server': 'tests/support/fake-clerk.ts',
}

function file(base) {
  for (const p of [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts')]) if (existsSync(p) && !p.endsWith(path.sep)) return p
  return null
}

export async function resolve(specifier, context, next) {
  if (swap[specifier]) return { url: pathToFileURL(path.join(root, swap[specifier])).href, shortCircuit: true }
  if (specifier.startsWith('@/')) {
    const p = file(path.join(root, specifier.slice(2)))
    if (p) return { url: pathToFileURL(p).href, shortCircuit: true }
  }
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && context.parentURL?.startsWith('file:')) {
    const p = file(path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier))
    if (p && !existsSync(path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier) + '/package.json')) return { url: pathToFileURL(p).href, shortCircuit: true }
  }
  try {
    return await next(specifier, context)
  } catch (e) {
    // packages without an exports map (next/server) need the file extension under ESM
    if (/^[@a-z]/.test(specifier) && !specifier.endsWith('.js')) return next(`${specifier}.js`, context)
    throw e
  }
}
