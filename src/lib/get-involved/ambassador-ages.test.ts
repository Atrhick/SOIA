import { describe, expect, it } from 'vitest'
import { DEFAULT_ROLE_CONFIGS, GET_INVOLVED_ROLES, roleConfigFromRow, rolesForAge } from './core'

// Owner 2026-12-27: Ambassadors are 18 to 24; Youth ambassador stays 17 and under.
const defaults = GET_INVOLVED_ROLES.map((r) => roleConfigFromRow(r, null))
const offered = (age: string | null) => rolesForAge(defaults, age).map((c) => c.role)

describe('ambassador ages (default)', () => {
  it('Ambassador is offered at 18 to 24 only; Youth ambassador at 17 and under', () => {
    expect(DEFAULT_ROLE_CONFIGS.AMBASSADOR.ageRanges).toEqual(['AGE_18_24'])
    expect(offered('AGE_18_24')).toContain('AMBASSADOR')
    expect(offered('AGE_25_55')).not.toContain('AMBASSADOR')
    expect(offered('AGE_56_PLUS')).not.toContain('AMBASSADOR')
    expect(offered('UNDER_18')).toEqual(['YOUTH_AMBASSADOR']) // Volunteer: 18 and over (Pervis 2026-12-30)
  })
  it('a 25+ person still has roles to choose from (no dead end)', () => {
    for (const age of ['AGE_25_55', 'AGE_56_PLUS']) {
      expect(offered(age)).toEqual(expect.arrayContaining(['COACH', 'VOLUNTEER', 'SPONSOR']))
    }
  })
  it('a saved Role Settings row keeps its own ages', () => {
    const saved = roleConfigFromRow('AMBASSADOR', { ageRanges: ['AGE_18_24', 'AGE_25_55'] })
    expect(saved.ageRanges).toEqual(['AGE_18_24', 'AGE_25_55'])
  })
})

describe('no age on file (QA 2026-12-27)', () => {
  it('offers no roles until the host chooses the age (never an assumed 25 to 55)', () => {
    expect(offered(null)).toEqual([])
    expect(offered('')).toEqual([])
  })
})
