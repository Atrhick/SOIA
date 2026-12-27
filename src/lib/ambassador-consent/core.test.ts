import { describe, expect, it } from 'vitest'
import { approvalBlocked, canResend, CONSENT_LINK_DAYS, confirmOutcome, consentBlocksSignIn, consentLabel, consentState, declineOutcome, hashConsentToken, looksLikeToken, newConsentToken } from './core'

const now = new Date('2026-12-25T12:00:00Z')
const days = (n: number) => new Date(now.getTime() - n * 86400_000)
const row = (o: Partial<{ requestedAt: Date; givenAt: Date | null; declinedAt: Date | null }> = {}) => ({ tokenHash: 'h', requestedAt: days(1), givenAt: null, declinedAt: null, ...o })

describe('parent consent rules', () => {
  it('sign-in: no row (older accounts, 18+, Get Involved) is never blocked; waiting is; given is not', () => {
    expect(consentBlocksSignIn(null)).toBe(false)
    expect(consentBlocksSignIn(undefined)).toBe(false)
    expect(consentBlocksSignIn({ givenAt: null })).toBe(true)
    expect(consentBlocksSignIn({ givenAt: now })).toBe(false)
  })
  it('a "no" or an expired link still blocks sign-in', () => {
    expect(consentBlocksSignIn(row({ declinedAt: now }))).toBe(true)
    expect(consentBlocksSignIn(row({ requestedAt: days(30) }))).toBe(true)
  })
  it('states', () => {
    expect(consentState(row(), now)).toBe('WAITING')
    expect(consentState(row({ requestedAt: days(CONSENT_LINK_DAYS + 0.01) }), now)).toBe('EXPIRED')
    expect(consentState(row({ requestedAt: days(CONSENT_LINK_DAYS - 0.01) }), now)).toBe('WAITING')
    expect(consentState(row({ declinedAt: now }), now)).toBe('DECLINED')
    expect(consentState(row({ givenAt: now, requestedAt: days(90) }), now)).toBe('GIVEN')
  })
  it('the link lasts as long as the Get Involved one (14 days)', () => expect(CONSENT_LINK_DAYS).toBe(14))
  it('confirm: ok, twice, after a no, expired, unknown', () => {
    expect(confirmOutcome(row(), now)).toBe('OK')
    expect(confirmOutcome(row({ givenAt: now }), now)).toBe('ALREADY_GIVEN')
    expect(confirmOutcome(row({ declinedAt: now }), now)).toBe('INVALID')
    expect(confirmOutcome(row({ requestedAt: days(15) }), now)).toBe('EXPIRED')
    expect(confirmOutcome(null, now)).toBe('INVALID')
  })
  it('decline: ok, twice, after a yes, expired', () => {
    expect(declineOutcome(row(), now)).toBe('OK')
    expect(declineOutcome(row({ declinedAt: now }), now)).toBe('ALREADY_DECLINED')
    expect(declineOutcome(row({ givenAt: now }), now)).toBe('ALREADY_GIVEN')
    expect(declineOutcome(row({ requestedAt: days(15) }), now)).toBe('EXPIRED')
  })
  it('send again: not after a yes, not twice in a minute; fine after a no or expiry', () => {
    expect(canResend(row({ givenAt: now }), now).ok).toBe(false)
    expect(canResend(row({ requestedAt: new Date(now.getTime() - 30_000) }), now).ok).toBe(false)
    expect(canResend(row({ declinedAt: now }), now).ok).toBe(true)
    expect(canResend(row({ requestedAt: days(20) }), now).ok).toBe(true)
  })
  it('labels for the admin row', () => {
    const fmt = () => 'Dec 25, 2026'
    expect(consentLabel(row(), now, fmt)).toBe('Waiting for parent')
    expect(consentLabel(row({ givenAt: now }), now, fmt)).toBe('Parent said yes on Dec 25, 2026')
    expect(consentLabel(row({ declinedAt: now }), now, fmt)).toBe('Parent said no on Dec 25, 2026')
  })
  it('after a no and "Send again", the row keeps the earlier no until the parent answers', () => {
    const f = (d: Date) => d.toISOString().slice(0, 10)
    const asked = row({ requestedAt: days(1) })
    expect(consentLabel(asked, now, f, days(3))).toBe(`Asked again on ${f(days(1))}, said no on ${f(days(3))}`)
    expect(consentLabel(row({ requestedAt: days(20) }), now, f, days(25))).toMatch(/^Asked again on .*, said no on .* · link expired$/)
    expect(consentLabel(row({ requestedAt: days(1), givenAt: now }), now, f, days(3))).toMatch(/^Parent said yes on/)
    expect(consentLabel(row({ requestedAt: days(5) }), now, f, days(1))).toBe('Waiting for parent')
  })
  it('approving: blocked without a yes when there is a request; no request = unchanged', () => {
    expect(approvalBlocked(null, 'Sam')).toBeNull()
    expect(approvalBlocked({ givenAt: now, declinedAt: null }, 'Sam')).toBeNull()
    expect(approvalBlocked({ givenAt: null, declinedAt: null }, 'Sam')).toMatch(/hasn't confirmed/)
    expect(approvalBlocked({ givenAt: null, declinedAt: now }, 'Sam')).toMatch(/said no/)
  })
  it('tokens: 64 hex, stored only as a hash', () => {
    const t = newConsentToken()
    expect(looksLikeToken(t)).toBe(true)
    expect(looksLikeToken('x'.repeat(64))).toBe(false)
    expect(hashConsentToken(t)).not.toBe(t)
    expect(hashConsentToken(t)).toBe(hashConsentToken(t))
  })
})

describe('a request closed because they are 18 or over (QA 2026-12-27)', () => {
  const now = new Date('2026-12-27T12:00:00Z')
  const closed = { tokenHash: 'h', requestedAt: new Date('2026-12-26T12:00:00Z'), givenAt: null, declinedAt: null, closedAt: new Date('2026-12-27T10:00:00Z') }
  it('blocks neither sign-in nor approval, also after a no', () => {
    expect(consentBlocksSignIn(closed)).toBe(false)
    expect(approvalBlocked(closed, 'Kai')).toBeNull()
    const closedAfterNo = { ...closed, declinedAt: new Date() }
    expect(consentBlocksSignIn(closedAfterNo)).toBe(false)
    expect(approvalBlocked(closedAfterNo, 'Kai')).toBeNull()
  })
  it('the link can neither agree nor decline; Send again is refused; the state and label say closed', () => {
    expect(confirmOutcome(closed, now)).toBe('CLOSED')
    expect(declineOutcome(closed, now)).toBe('CLOSED')
    expect(canResend(closed, now)).toMatchObject({ ok: false })
    expect(consentState(closed, now)).toBe('CLOSED')
    expect(consentLabel(closed, now, () => 'Dec 27, 2026')).toContain('No parent consent needed')
  })
  it('a yes stays a yes', () => {
    expect(consentState({ ...closed, givenAt: new Date() }, now)).toBe('GIVEN')
  })
})
