import { describe, expect, it } from 'vitest'
import { noDateOfBirth, notSetUpReason } from './not-set-up'

const base = { status: 'ACTIVE', extraRoles: [] as string[], coachId: null as string | null, ambassadorId: null as string | null }

describe('Not set up (Admin > Users)', () => {
  it('a coach with no coach profile, or an ambassador whose profile was removed', () => {
    expect(notSetUpReason({ ...base, role: 'COACH' })).toBe("Can't sign in: no coach profile yet. Add it under Roles in their settings.")
    expect(notSetUpReason({ ...base, role: 'AMBASSADOR' })).toBe("Can't sign in: no ambassador profile yet. 18 or over: tick Ambassador under Roles and add their date of birth. Under 18: delete this login and use Create Ambassador on Admin > Ambassadors, so a parent agrees first.")
    expect(notSetUpReason({ ...base, role: 'COACH', extraRoles: ['AMBASSADOR'] })).toContain('no coach or ambassador profile yet')
  })
  it('works if any role it holds can open (same as sign-in)', () => {
    expect(notSetUpReason({ ...base, role: 'COACH', coachId: 'c1' })).toBeNull()
    expect(notSetUpReason({ ...base, role: 'COACH', extraRoles: ['AMBASSADOR'], ambassadorId: 'a1' })).toBeNull()
    expect(notSetUpReason({ ...base, role: 'ADMIN', extraRoles: ['COACH'] })).toBeNull()
    expect(notSetUpReason({ ...base, role: 'PARENT' })).toBeNull()
  })
  it('a switched-off login is not counted here', () => {
    expect(notSetUpReason({ ...base, status: 'INACTIVE', role: 'COACH' })).toBeNull()
  })
})

describe('No date of birth (Admin > Users)', () => {
  it('only ambassador profiles without one', () => {
    expect(noDateOfBirth({ ambassadorId: 'a1', dateOfBirth: null })).toBe(true)
    expect(noDateOfBirth({ ambassadorId: 'a1', dateOfBirth: new Date('2008-01-01') })).toBe(false)
    expect(noDateOfBirth({ ambassadorId: null, dateOfBirth: null })).toBe(false)
  })
})

