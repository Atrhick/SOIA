import { describe, expect, it } from 'vitest'
import { canResend, CONSENT_LINK_DAYS, confirmOutcome, consentBlocksSignIn, consentLabel, consentState, declineOutcome, hashConsentToken, looksLikeToken, newConsentToken } from './core'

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
    expect(consentLabel(row({ declinedAt: now }), now, fmt)).toBe('Parent said no')
  })
  it('tokens: 64 hex, stored only as a hash', () => {
    const t = newConsentToken()
    expect(looksLikeToken(t)).toBe(true)
    expect(looksLikeToken('x'.repeat(64))).toBe(false)
    expect(hashConsentToken(t)).not.toBe(t)
    expect(hashConsentToken(t)).toBe(hashConsentToken(t))
  })
})
