import { describe, expect, it } from 'vitest'
import { existsSync, readdirSync, readFileSync, statSync } from 'fs'
import { dirname, join, normalize, relative } from 'path'

// A server file (no 'use client') may import only components from a 'use client' file. Any other
// value (a constant, a helper) becomes a client reference, and the page crashes in a real build with
// "Could not find the module ...#NAME in the React Client Manifest" (it happened to /coach/groups with
// WEEKDAYS). Put shared values in a plain file instead.
const ROOT = join(__dirname, '..', '..')
const SRC = join(ROOT, 'src')

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\./.test(name)) out.push(p)
  }
  return out
}
const isClient = (s: string) => /^\s*(?:(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)\s*)*['"]use client['"]/.test(s)
function resolve(from: string, spec: string): string | null {
  let base: string
  if (spec.startsWith('@/')) base = join(SRC, spec.slice(2))
  else if (spec.startsWith('.')) base = normalize(join(dirname(from), spec))
  else return null
  for (const c of [`${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]) if (existsSync(c)) return c
  return null
}
// Components are PascalCase (Abc...). ALL_CAPS constants and camelCase helpers are not.
const isComponentName = (n: string) => /^[A-Z][A-Za-z0-9]*$/.test(n) && /[a-z]/.test(n)

describe('server files import only components from client files', () => {
  it('no constants or helpers cross the client boundary', () => {
    const problems: string[] = []
    const cache = new Map<string, boolean>()
    const IMPORT = /import\s+(type\s+)?(\{[^}]*\}|[\w$]+(?:\s*,\s*\{[^}]*\})?)\s+from\s+['"]([^'"]+)['"]/g
    for (const file of walk(SRC)) {
      const src = readFileSync(file, 'utf8')
      if (isClient(src)) continue
      for (const m of Array.from(src.matchAll(IMPORT))) {
        if (m[1]) continue
        const target = resolve(file, m[3])
        if (!target) continue
        if (!cache.has(target)) cache.set(target, isClient(readFileSync(target, 'utf8')))
        if (!cache.get(target)) continue
        const named = Array.from(m[2].matchAll(/(?:^|[{,])\s*(type\s+)?([\w$]+)(?:\s+as\s+[\w$]+)?/g))
        for (const n of named) {
          if (n[1] || n[2] === 'type') continue
          if (!isComponentName(n[2])) problems.push(`${relative(ROOT, file)} imports ${n[2]} from ${relative(ROOT, target)}`)
        }
      }
    }
    expect(problems).toEqual([])
  }, 60_000) // reads every source file; slow when the whole suite runs at once
})
