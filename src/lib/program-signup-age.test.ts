import { describe, expect, it } from 'vitest'
import { CONFIRM_DAYS, SELF_AGE_RANGES, UNDER_18_SELF, confirmStillValid, leadAwaitingParent, stepForExistingLead } from './program-signup-age'
import { codeMatches, confirmCode, leadIdFromCode } from './program-signup-confirm'
import { parentConfirmEmail } from './program-signup-email'

describe('program page sign-up ages', () => {
  it('offers the same age ranges as /join, under 18 first', () => {
    expect(SELF_AGE_RANGES.map((r) => r.value)).toEqual(['UNDER_18', 'AGE_18_24', 'AGE_25_55', 'AGE_56_PLUS'])
    expect(UNDER_18_SELF).toContain("choose 'My child or children'")
  })

  it('a child sign-up waits for the parent until confirmed; adults and old rows never wait', () => {
    expect(leadAwaitingParent({ audience: 'CHILDREN', guardianConfirmedAt: null })).toBe(true)
    expect(leadAwaitingParent({ audience: 'BOTH', guardianConfirmedAt: null })).toBe(true)
    expect(leadAwaitingParent({ audience: 'CHILDREN', guardianConfirmedAt: new Date() })).toBe(false)
    expect(leadAwaitingParent({ audience: 'SELF', guardianConfirmedAt: null })).toBe(false)
    expect(leadAwaitingParent({ audience: null, guardianConfirmedAt: null })).toBe(false)
  })

  it('the parent link is tied to the lead and its private token', () => {
    const code = confirmCode('clead1234567890', 'pl_abc')
    expect(leadIdFromCode(code)).toBe('clead1234567890')
    expect(codeMatches(code, 'clead1234567890', 'pl_abc')).toBe(true)
    expect(codeMatches(code, 'clead1234567890', 'pl_other')).toBe(false)
    expect(codeMatches(code.slice(0, -1) + (code.endsWith('0') ? '1' : '0'), 'clead1234567890', 'pl_abc')).toBe(false)
    expect(leadIdFromCode('nonsense')).toBeNull()
    expect(leadIdFromCode('pl_abc')).toBeNull()
  })

  it('the link works for 14 days', () => {
    const now = new Date('2026-12-27T12:00:00Z')
    expect(confirmStillValid(new Date(now.getTime() - (CONFIRM_DAYS * 24 - 1) * 3600_000), now)).toBe(true)
    expect(confirmStillValid(new Date(now.getTime() - (CONFIRM_DAYS * 24 + 1) * 3600_000), now)).toBe(false)
  })

  it('the parent email names the child and program, escaped, with the continue link', () => {
    const m = parentConfirmEmail({ childFirstNames: ['Mia', '<b>Jo</b>'], programName: 'Teen & Lead', confirmUrl: 'https://x.example.com/p/a/confirm/c', days: 14 })
    expect(m.subject).toContain('Mia and <b>Jo</b>')
    expect(m.html).toContain('Someone signed up Mia and &lt;b&gt;Jo&lt;/b&gt; for Teen &amp; Lead. If this was you, tap here to continue.')
    expect(m.html).toContain('https://x.example.com/p/a/confirm/c')
    expect(m.html).not.toContain('<b>Jo</b>')
  })
})

describe('an existing lead for the same address', () => {
  const now = new Date('2026-12-27T12:00:00Z')
  const wait = (days: number) => ({ audience: 'CHILDREN', guardianConfirmedAt: null, registeredAt: new Date(now.getTime() - days * 86400_000) })
  it('waiting: adult replaces, expired restarts, otherwise update and resend', () => {
    expect(stepForExistingLead(wait(2), 'SELF', now)).toBe('ADULT_REPLACES')
    expect(stepForExistingLead(wait(15), 'SELF', now)).toBe('ADULT_REPLACES')
    expect(stepForExistingLead(wait(15), 'CHILDREN', now)).toBe('RESTART')
    expect(stepForExistingLead(wait(15), 'BOTH', now)).toBe('RESTART')
    expect(stepForExistingLead(wait(2), 'CHILDREN', now)).toBe('UPDATE_AND_RESEND')
  })
  it('confirmed or adult leads: already registered, whatever is typed', () => {
    expect(stepForExistingLead({ ...wait(2), guardianConfirmedAt: now }, 'SELF', now)).toBe('ALREADY_REGISTERED')
    expect(stepForExistingLead({ ...wait(2), audience: 'SELF' }, 'CHILDREN', now)).toBe('ALREADY_REGISTERED')
    expect(stepForExistingLead({ ...wait(2), audience: null }, 'SELF', now)).toBe('ALREADY_REGISTERED')
  })
})
