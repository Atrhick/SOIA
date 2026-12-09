import { describe, it, expect } from 'vitest'
import { dmDisplayName, dmEmail, profileName } from './display-name'

const admin = { email: 'boss@example.com', role: 'ADMIN' }
const coach = { email: 'casey@example.com', role: 'COACH', coachProfile: { firstName: 'Casey', lastName: 'Coach' } }

describe('direct message names', () => {
  it('uses a profile name, then the discovery-host name', () => {
    expect(profileName(coach)).toBe('Casey Coach')
    expect(profileName({ ...admin, discoveryHost: { displayName: 'Lina' } })).toBe('Lina')
    expect(profileName(admin)).toBe('')
  })

  it('a parent never sees an email: unnamed admins show as "Admin team"', () => {
    expect(dmDisplayName(admin, 'PARENT')).toBe('Admin team')
    expect(dmDisplayName({ email: 's@example.com', role: 'SUB_ADMIN' }, 'PARENT')).toBe('Admin team')
    expect(dmDisplayName({ email: 'x@example.com', role: 'COACH' }, 'PARENT')).toBe('Team member')
    expect(dmDisplayName(coach, 'PARENT')).toBe('Casey Coach')
    expect(dmEmail(admin, 'PARENT', false)).toBe('')
    expect(dmEmail({ email: 'me@example.com' }, 'PARENT', true)).toBe('me@example.com')
  })

  it('other viewers keep the email fallback', () => {
    expect(dmDisplayName(admin, 'COACH')).toBe('boss@example.com')
    expect(dmEmail(admin, 'ADMIN', false)).toBe('boss@example.com')
  })
})
