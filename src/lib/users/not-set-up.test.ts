import { describe, expect, it } from 'vitest'
import { notSetUpReason } from './not-set-up'

const base = { status: 'ACTIVE', extraRoles: [] as string[], coachId: null as string | null, ambassadorId: null as string | null }

describe('Not set up (Admin > Users)', () => {
  it('a coach with no coach profile, or an ambassador whose profile was removed', () => {
    expect(notSetUpReason({ ...base, role: 'COACH' })).toBe("Can't sign in: no coach profile. Fix it under Roles in their settings.")
    expect(notSetUpReason({ ...base, role: 'AMBASSADOR' })).toContain('no ambassador profile')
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
