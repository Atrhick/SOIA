import { readdirSync, readFileSync, statSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { PAUSE_GUARDS, PAUSE_POLICY } from './pause-policy'

// Every exported server action must be sorted for Pause (Release 3), and every "blocked" one must really check.
const ROOT = join(__dirname, '..', '..', '..')
const MARK = /\b(refuseIfPaused|pausedRefusalFor)\(/
const ADMIN = /'ADMIN'|isAdmin|requireAdmin|adminGate|admin\(\)|adminOnly: true/

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p)
  }
  return out
}
const rel = (p: string) => p.slice(ROOT.length + 1).replace(/\\/g, '/')
function functions(src: string): Map<string, string> {
  const ms = Array.from(src.matchAll(/^(?:export )?async function (\w+)\s*\(/gm))
  return new Map(ms.map((m, i) => [m[1], src.slice(m.index!, i + 1 < ms.length ? ms[i + 1].index! : src.length)]))
}
const crossGuards = new Set(Object.entries(PAUSE_GUARDS).filter(([f]) => !f.includes('/actions/')).flatMap(([, g]) => g))
function reaches(fns: Map<string, string>, name: string, test: RegExp, depth = 0, extra = new Set<string>()): boolean {
  const body = fns.get(name) ?? ''
  if (test.test(body)) return true
  if (depth > 3) return false
  for (const m of Array.from(body.matchAll(/(?:await|return) (\w+)\(/g))) {
    if (extra.has(m[1])) return true
    if (m[1] !== name && fns.has(m[1]) && reaches(fns, m[1], test, depth + 1, extra)) return true
  }
  return false
}

const serverFiles = walk(join(ROOT, 'src')).filter((p) => /^\s*(\/\/[^\n]*\n\s*)*['"]use server['"]/.test(readFileSync(p, 'utf8')))

describe('pause policy covers every server action', () => {
  it('finds the server action files', () => {
    expect(serverFiles.length).toBeGreaterThan(60)
  })

  it('every exported action is listed exactly once, and nothing listed is gone', () => {
    const problems: string[] = []
    for (const p of serverFiles) {
      const f = rel(p)
      const exported = Array.from(readFileSync(p, 'utf8').matchAll(/^export async function (\w+)/gm)).map((m) => m[1])
      const listed = Object.values(PAUSE_POLICY[f] ?? {}).flat()
      for (const n of exported) {
        const times = listed.filter((x) => x === n).length
        if (times !== 1) problems.push(`${f} ${n}: listed ${times} times (mark it blocked, allowed, staff or others in pause-policy.ts)`)
      }
      for (const n of listed) if (!exported.includes(n)) problems.push(`${f} ${n}: listed but not exported`)
    }
    for (const f of Object.keys(PAUSE_POLICY)) if (!serverFiles.some((p) => rel(p) === f)) problems.push(`${f}: not a server action file`)
    expect(problems).toEqual([])
  })

  it('every blocked action calls refuseIfPaused, itself or through a guard', () => {
    const problems: string[] = []
    for (const [f, cls] of Object.entries(PAUSE_POLICY)) {
      const fns = functions(readFileSync(join(ROOT, f), 'utf8'))
      for (const n of cls.blocked ?? []) if (!reaches(fns, n, MARK, 0, crossGuards)) problems.push(`${f} ${n}`)
    }
    expect(problems).toEqual([])
  })

  it('every listed guard really checks', () => {
    for (const [f, guards] of Object.entries(PAUSE_GUARDS)) {
      const fns = functions(readFileSync(join(ROOT, f), 'utf8'))
      for (const g of guards) expect(reaches(fns, g, MARK), `${f} ${g}`).toBe(true)
    }
  })

  it('every staff action has an admin check (a coach could otherwise call it while paused)', () => {
    const problems: string[] = []
    for (const [f, cls] of Object.entries(PAUSE_POLICY)) {
      const fns = functions(readFileSync(join(ROOT, f), 'utf8'))
      for (const n of cls.staff ?? []) if (!reaches(fns, n, ADMIN)) problems.push(`${f} ${n}`)
    }
    expect(problems).toEqual([])
  })
})
