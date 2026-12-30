import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'fs'
import { join, relative } from 'path'

/**
 * Release C guard (QA): the assigned coach is always told. Every file that creates an ambassador or changes an
 * ambassador's coachId must call coachAssigned (src/lib/ambassador-checklist/server.ts), which tells the coach once
 * and restarts the 3-day clock. If you add such a write on purpose without it, list it in ALLOWED with the reason.
 */
const ROOT = join(__dirname, '..', '..', '..')
const ALLOWED: Record<string, string> = {}

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) return files(p)
    return /\.(ts|tsx)$/.test(n) && !/\.test\.tsx?$/.test(n) ? [p] : []
  })
}

function calls(src: string, needle: RegExp): string[] {
  const out: string[] = []
  let m: RegExpExecArray | null
  const re = new RegExp(needle.source, 'g')
  while ((m = re.exec(src))) {
    const rest = src.slice(m.index, m.index + 1500)
    const end = rest.search(/\n\s*\}\)|\}\)\s*$|\}\s*\}\)/m)
    out.push(end > 0 ? rest.slice(0, end + 4) : rest.slice(0, 400))
  }
  return out
}

describe('every way an ambassador gets a coach tells the coach', () => {
  const offenders: string[] = []
  const covered: string[] = []
  for (const f of files(join(ROOT, 'src'))) {
    const rel = relative(ROOT, f).replace(/\\/g, '/')
    if (rel.startsWith('src/lib/ambassador-checklist/')) continue
    const src = readFileSync(f, 'utf8')
    const creates = calls(src, /\bambassador\.create\(/)
    const coachChanges = calls(src, /\bambassador\.update(Many)?\(/).filter((c) => /\bcoachId\b/.test(c.replace(/where:\s*\{[^}]*\}/, '')))
    if (!creates.length && !coachChanges.length) continue
    if (src.includes('coachAssigned(')) covered.push(rel)
    else if (!ALLOWED[rel]) offenders.push(rel)
  }
  it('no file writes these without coachAssigned', () => expect(offenders).toEqual([]))
  it('the known paths are covered', () => {
    for (const f of [
      'src/lib/get-involved/login.ts', // createJourneyLogin (Join, create-my-login, payments, place with coach)
      'src/lib/actions/ambassador-auth.ts', // createAmbassadorAccount
      'src/lib/actions/ambassadors.ts', // createAmbassador, adminUpdateAmbassador coach change
      'src/lib/actions/users.ts', // setUserRoles
    ]) expect(covered).toContain(f)
  })
})
