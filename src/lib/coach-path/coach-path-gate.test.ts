import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'fs'
import { join, relative } from 'path'

/**
 * Coach path guard (QA): every code path that gives a coach a young person must call
 * coachMayTakeNewAmbassadors. This scans src/ and fails if a file creates an ambassador, changes an
 * ambassador's coachId, creates a group or adds a group member without calling it.
 * If you add such a write on purpose (a seed, a test), list it in ALLOWED with the reason.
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

/** The text of each call starting at `needle`, up to its closing "})" at the same indent (good enough for this codebase). */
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

describe('every way a coach gets a young person checks Ready', () => {
  const all = files(join(ROOT, 'src'))
  const offenders: string[] = []
  const covered: string[] = []
  for (const f of all) {
    const rel = relative(ROOT, f).replace(/\\/g, '/')
    if (rel.startsWith('src/lib/coach-path/')) continue
    const src = readFileSync(f, 'utf8')
    const creates = calls(src, /\bambassador\.create\(/)
    const coachChanges = calls(src, /\bambassador\.update(Many)?\(/).filter((c) => /\bcoachId\b/.test(c.replace(/where:\s*\{[^}]*\}/, '')))
    const groups = calls(src, /\bambassadorGroup\.create\(/)
    const members = calls(src, /\bambassadorGroupMember\.(create|createMany|upsert)\(/)
    if (!creates.length && !coachChanges.length && !groups.length && !members.length) continue
    // Ambassador writes need the Ready check; group writes need at least the groups check
    // (own ambassadors only, refused after NOT_CLEAR).
    const ambassadorOk = (!creates.length && !coachChanges.length) || (src.includes('coachMayTakeNewAmbassadors(') || src.includes('newAmbassadorRefusal('))
    const groupOk = (!groups.length && !members.length) || (src.includes('coachMayTakeNewAmbassadors(') || src.includes('newAmbassadorRefusal(')) || src.includes('coachMayRunGroups(')
    if (ambassadorOk && groupOk) covered.push(rel)
    else if (!ALLOWED[rel]) offenders.push(rel)
  }
  it('no file writes these without the check', () => expect(offenders).toEqual([]))
  it('the known paths are covered', () => {
    for (const f of [
      'src/lib/get-involved/login.ts', // createJourneyLogin (Join, create-my-login, payments, place with coach)
      'src/lib/actions/ambassador-auth.ts', // createAmbassadorAccount (admin + coach)
      'src/lib/actions/ambassadors.ts', // createAmbassador, adminUpdateAmbassador coach change
      'src/lib/actions/users.ts', // setUserRoles, including 'SELF'
      'src/lib/actions/ambassador-groups.ts', // createGroup, addGroupMembers
    ]) expect(covered).toContain(f)
  })
})
