import { describe, expect, it } from 'vitest'
import { FIRST_STEP_INVITE, FIRST_STEP_LOOK_AROUND, accountReadyEmail, firstStepLine } from './joined'

// E11 "Your login is ready": only people who really have an invite link are told to share it.
describe('E11 first step', () => {
  it('page on: coaches and ambassadors get the One-A-Day line', () => {
    expect(firstStepLine({ userRole: 'AMBASSADOR', invitePageOff: false })).toBe(FIRST_STEP_INVITE)
    expect(firstStepLine({ userRole: 'COACH', invitePageOff: false })).toBe(FIRST_STEP_INVITE)
  })
  it('page off (parent did not allow the public page): sign in and look around', () => {
    expect(firstStepLine({ userRole: 'AMBASSADOR', invitePageOff: true })).toBe(FIRST_STEP_LOOK_AROUND)
  })
  it('volunteers and the other associates have no invite link', () => {
    for (const userRole of ['VOLUNTEER', 'SERVICE_PROVIDER', 'BUSINESS_AFFILIATE', null]) {
      expect(firstStepLine({ userRole, invitePageOff: false })).toBe(FIRST_STEP_LOOK_AROUND)
    }
  })
  it('the email carries the line it is given, and nothing about One-A-Day otherwise', () => {
    const base = { firstName: 'Robin', roleLabel: 'Youth ambassador', email: 'robin@example.com', signInUrl: 'https://x/ambassador-login', receipt: null }
    const off = accountReadyEmail({ ...base, firstStep: FIRST_STEP_LOOK_AROUND }).html
    expect(off).toContain('sign in and have a look around')
    expect(off).not.toMatch(/One-A-Day|Get Involved link/)
    expect(accountReadyEmail({ ...base, firstStep: FIRST_STEP_INVITE }).html).toContain('One-A-Day')
  })
})
