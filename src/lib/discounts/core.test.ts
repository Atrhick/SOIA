import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
import {
  CARD_MIN_CENTS, CODE_ALPHABET, CODE_NOT_WORKING, REFUND_RULE_LINE, codeEditProblem, codeRefusal, coachFeeShowing, countsTowardLimit,
  chicagoEndOfDay, chicagoYmd, coveredRestCents, discountFor, discountWords, dollars, generateCode, normalizeCode, priceAfter, refundRuleForStaff, staffCodeProblem,
  type CodeFacts, type UseFacts,
} from './core'
import { INVO_CARD_MINIMUM_CENTS } from '@/lib/payments/invo'
import { canCreateLogin, canMoveStatus, coachFeeAfterJoinCents, DEFAULT_ROLE_CONFIGS, paysAtJoin, isPaidRole } from '@/lib/get-involved/core'

const NOW = new Date('2026-12-27T12:00:00Z')
const later = (min: number) => new Date(NOW.getTime() + min * 60_000)
const code = (over: Partial<CodeFacts> = {}): CodeFacts => ({ active: true, endsAt: null, maxUses: 1, roles: ['COACH'], givenToProspectId: null, ...over })
const ctx = (over: Partial<{ role: string; prospectId: string; paymentId: string }> = {}) => ({ role: 'COACH', prospectId: 'p1', paymentId: 'pay1', now: NOW, ...over })
const use = (over: Partial<UseFacts> = {}): UseFacts => ({ status: 'USED', heldUntil: null, paymentId: 'payX', prospectId: 'pX', ...over })

describe('card minimum', () => {
  it('CARD_MIN_CENTS is the same as Invo\'s card minimum', () => {
    expect(CARD_MIN_CENTS).toBe(INVO_CARD_MINIMUM_CENTS)
  })
})

describe('amounts (always worked out on the server)', () => {
  it('percent, amount and whole fee', () => {
    expect(discountFor('PERCENT', 20, 9900)).toBe(1980)
    expect(discountFor('AMOUNT', 2500, 9900)).toBe(2500)
    expect(discountFor('FULL', 0, 9900)).toBe(9900)
  })
  it('100% and more, or an amount over the fee, never goes below $0', () => {
    expect(discountFor('PERCENT', 100, 9900)).toBe(9900)
    expect(discountFor('PERCENT', 150, 9900)).toBe(9900)
    expect(discountFor('AMOUNT', 50_000, 9900)).toBe(9900)
    expect(priceAfter(9900, discountFor('AMOUNT', 50_000, 9900))).toEqual({ listCents: 9900, discountCents: 9900, dueCents: 0, coveredRestCents: 0 })
  })
  it('$0 left: nothing to pay', () => {
    expect(priceAfter(9900, 9900).dueCents).toBe(0)
  })
  it('$1 left (under the $2.99 card minimum) is covered too, and said so', () => {
    const p = priceAfter(9900, 9800)
    expect(p).toEqual({ listCents: 9900, discountCents: 9900, dueCents: 0, coveredRestCents: 100 })
  })
  it('exactly $2.99 left is still paid by card', () => {
    expect(priceAfter(9900, 9900 - 299)).toEqual({ listCents: 9900, discountCents: 9601, dueCents: 299, coveredRestCents: 0 })
  })
  it('no code: the full price, never "covered"', () => {
    expect(priceAfter(9900, 0)).toEqual({ listCents: 9900, discountCents: 0, dueCents: 9900, coveredRestCents: 0 })
  })
  it('negative and odd inputs are clamped', () => {
    expect(discountFor('AMOUNT', -500, 9900)).toBe(0)
    expect(priceAfter(9900, -100).dueCents).toBe(9900)
  })
  it('words', () => {
    expect(discountWords('PERCENT', 25)).toBe('25% off')
    expect(discountWords('AMOUNT', 4000)).toBe('$40 off')
    expect(discountWords('FULL', 0)).toBe('Whole fee')
    expect(dollars(7920)).toBe('$79.20')
  })
})

describe('codes', () => {
  it('typing ignores spaces and capitals', () => {
    expect(normalizeCode('  ab cd-12 ')).toBe('ABCD-12')
  })
  it('app-made codes use no look-alike characters', () => {
    let i = 0
    const c = generateCode(() => i++ % CODE_ALPHABET.length)
    expect(c).toHaveLength(10)
    expect(c).not.toMatch(/[0O1IL5S2Z8B]/)
  })
  it('staff codes: 6+ letters, numbers or hyphens', () => {
    expect(staffCodeProblem('ABC')).toMatch(/at least 6/)
    expect(staffCodeProblem('SPRING_26')).toMatch(/only letters/)
    expect(staffCodeProblem('spring-26')).toBeNull()
  })
  it('one failure line for every reason', () => {
    expect(CODE_NOT_WORKING).toBe("That code isn't working. Check the spelling, or ask the person who gave it to you.")
  })
})

describe('who may use a code', () => {
  it('a good code', () => expect(codeRefusal(code(), ctx(), [])).toBeNull())
  it('off, ended, wrong role', () => {
    expect(codeRefusal(code({ active: false }), ctx(), [])).toBe('OFF')
    expect(codeRefusal(code({ endsAt: NOW }), ctx(), [])).toBe('ENDED')
    expect(codeRefusal(code({ roles: ['SERVICE_PROVIDER'] }), ctx(), [])).toBe('WRONG_ROLE')
  })
  it("another person's code (given to someone) is refused", () => {
    expect(codeRefusal(code({ givenToProspectId: 'p2' }), ctx(), [])).toBe('SOMEONE_ELSE')
    expect(codeRefusal(code({ givenToProspectId: 'p1' }), ctx(), [])).toBeNull()
  })
  it('the last use: taken (used, or held in an open checkout) means used up', () => {
    expect(codeRefusal(code(), ctx(), [use()])).toBe('USED_UP')
    expect(codeRefusal(code(), ctx(), [use({ status: 'HELD', heldUntil: later(10) })])).toBe('USED_UP')
    expect(codeRefusal(code(), ctx(), [use({ status: 'HELD', heldUntil: null })])).toBe('USED_UP')
  })
  it('an expired hold or a released use gives the use back', () => {
    expect(codeRefusal(code(), ctx(), [use({ status: 'HELD', heldUntil: later(-1) })])).toBeNull()
    expect(codeRefusal(code(), ctx(), [use({ status: 'RELEASED' })])).toBeNull()
  })
  it("this payment's own use never counts against it (re-apply, renewing a hold)", () => {
    expect(codeRefusal(code(), ctx(), [use({ status: 'HELD', heldUntil: later(-5), paymentId: 'pay1', prospectId: 'p1' })])).toBeNull()
    expect(codeRefusal(code(), ctx(), [use({ status: 'HELD', heldUntil: later(5), paymentId: 'pay1', prospectId: 'p1' })])).toBeNull()
  })
  it('one live use per person', () => {
    expect(codeRefusal(code({ maxUses: 5 }), ctx(), [use({ prospectId: 'p1', paymentId: 'payOld' })])).toBe('ALREADY_USED')
  })
  it('countsTowardLimit', () => {
    expect(countsTowardLimit({ status: 'USED', heldUntil: null }, NOW)).toBe(true)
    expect(countsTowardLimit({ status: 'HELD', heldUntil: later(1) }, NOW)).toBe(true)
    expect(countsTowardLimit({ status: 'HELD', heldUntil: later(0) }, NOW)).toBe(false)
    expect(countsTowardLimit({ status: 'RELEASED', heldUntil: null }, NOW)).toBe(false)
  })
})

describe('staff editing', () => {
  it('a used code: only on/off, end date and total uses', () => {
    expect(codeEditProblem(1, { kindOrValueOrRolesChanged: true, maxUses: 5 })).toMatch(/only on\/off/)
    expect(codeEditProblem(3, { kindOrValueOrRolesChanged: false, maxUses: 2 })).toMatch(/lower than 3/)
    expect(codeEditProblem(3, { kindOrValueOrRolesChanged: false, maxUses: 3 })).toBeNull()
    expect(codeEditProblem(0, { kindOrValueOrRolesChanged: true, maxUses: 1 })).toBeNull()
  })
})

describe('refund rule', () => {
  const fmt = () => 'Dec 20, 2026'
  it('full before Practice night, none after', () => {
    expect(refundRuleForStaff(null, null, fmt)).toBe('Refund: full')
    expect(refundRuleForStaff('BOOKED', new Date(), fmt)).toBe('Refund: full')
    expect(refundRuleForStaff('DONE', new Date(), fmt)).toBe('Refund: none (Practice night was on Dec 20, 2026)')
    expect(refundRuleForStaff('SECOND_TRY', new Date(), fmt)).toBe('Refund: none (Practice night was on Dec 20, 2026)')
  })
  it('the line people see', () => {
    expect(REFUND_RULE_LINE).toBe("Change your mind before your Practice night and you'll get back everything you paid. After that, the fee isn't refunded.")
  })
})

describe('the coach fee', () => {
  const pay = { dueAfterJoin: true, status: 'PENDING', dueAt: NOW }
  it('shows only once due, while open, and never with a NOT_CLEAR check', () => {
    expect(coachFeeShowing(pay, 'CLEAR')).toBe(true)
    expect(coachFeeShowing(pay, null)).toBe(true)
    expect(coachFeeShowing({ ...pay, dueAt: null }, 'CLEAR')).toBe(false)
    expect(coachFeeShowing({ ...pay, status: 'COMPLETED' }, 'CLEAR')).toBe(false)
    expect(coachFeeShowing(pay, 'NOT_CLEAR')).toBe(false)
  })
  it('existing coaches (no fee row, or an old-pipeline row) see no fee', () => {
    expect(coachFeeShowing(null, 'CLEAR')).toBe(false)
    expect(coachFeeShowing({ dueAfterJoin: false, status: 'PENDING', dueAt: NOW }, 'CLEAR')).toBe(false)
  })
  it('coach roles with a one-time price pay after acceptance, not at Join; other paid roles still pay at Join', () => {
    const coach = { ...DEFAULT_ROLE_CONFIGS.COACH, billing: 'ONE_TIME' as const, priceCents: 9900 }
    expect(coachFeeAfterJoinCents(coach)).toBe(9900)
    expect(isPaidRole(coach)).toBe(true)
    expect(paysAtJoin(coach)).toBe(false)
    const sp = { ...DEFAULT_ROLE_CONFIGS.SERVICE_PROVIDER, billing: 'ONE_TIME' as const, priceCents: 5000 }
    expect(coachFeeAfterJoinCents(sp)).toBe(0)
    expect(paysAtJoin(sp)).toBe(true)
    expect(coachFeeAfterJoinCents({ ...coach, billing: 'MONTHLY' as const })).toBe(0)
    expect(coachFeeAfterJoinCents({ ...coach, priceCents: 0 })).toBe(0)
  })
})

describe('Ready is never decided by the fee', () => {
  it('the Ready rule and its only writer read nothing about payments or discounts', () => {
    const core = readFileSync('src/lib/coach-path/core.ts', 'utf8')
    expect(core).not.toMatch(/payment|discount|fee/i)
    const server = readFileSync('src/lib/coach-path/server.ts', 'utf8')
    const refresh = server.slice(server.indexOf('export async function refreshCoachReady'))
    const body = refresh.slice(0, refresh.indexOf('\nexport ') > 0 ? refresh.indexOf('\nexport ') : undefined)
    // The only fee touch is syncCoachFeeDue (sets when the fee is due); nothing about payments feeds readyAt.
    expect(body.replace(/syncCoachFeeDue[^\n]*/g, '')).not.toMatch(/prospectPayment|discount|coachFee/i)
  })
})

describe('coaches who accepted under the old rules (QA 1)', () => {
  const base = { userId: null, journeyRole: 'COACH', paid: false }
  it('can create their login whether unpaid (PAYMENT_PENDING) or already paid (PAYMENT_COMPLETED)', () => {
    expect(canCreateLogin({ ...base, status: 'PAYMENT_PENDING' })).toBe(true)
    expect(canCreateLogin({ ...base, status: 'PAYMENT_COMPLETED' })).toBe(true)
    expect(canCreateLogin({ ...base, status: 'ORIENTATION_COMPLETED' })).toBe(true)
    expect(canMoveStatus('PAYMENT_PENDING', 'ACCOUNT_CREATED')).toBe(true)
  })
  it('never twice, and other roles are unchanged', () => {
    expect(canCreateLogin({ ...base, status: 'PAYMENT_PENDING', userId: 'u1' })).toBe(false)
    expect(canCreateLogin({ ...base, journeyRole: 'VOLUNTEER', status: 'PAYMENT_PENDING' })).toBe(false)
    expect(canCreateLogin({ ...base, journeyRole: 'SERVICE_PROVIDER', paid: true, status: 'PAYMENT_PENDING' })).toBe(false)
    expect(canCreateLogin({ ...base, journeyRole: 'SERVICE_PROVIDER', paid: true, status: 'PAYMENT_COMPLETED' })).toBe(true)
  })
})

describe('code end dates: end of day in Chicago (QA 4)', () => {
  const fmt = (d: Date) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' }).format(d)
  it('summer (daylight time) and winter dates, through two saves each', () => {
    for (const ymd of ['2027-03-31', '2027-07-15', '2027-01-10', '2027-12-31']) {
      const first = chicagoEndOfDay(ymd)!
      expect(fmt(first)).toMatch(/11:59:59\sPM/)
      expect(chicagoYmd(first)).toBe(ymd)
      const second = chicagoEndOfDay(chicagoYmd(first))!
      expect(second.getTime()).toBe(first.getTime())
      expect(chicagoYmd(chicagoEndOfDay(chicagoYmd(second))!)).toBe(ymd)
    }
  })
  it('summer is UTC-5, winter UTC-6', () => {
    expect(chicagoEndOfDay('2027-07-15')!.toISOString()).toBe('2027-07-16T04:59:59.000Z')
    expect(chicagoEndOfDay('2027-01-10')!.toISOString()).toBe('2027-01-11T05:59:59.000Z')
  })
  it('the days the clocks change', () => {
    expect(chicagoEndOfDay('2027-03-14')!.toISOString()).toBe('2027-03-15T04:59:59.000Z')
    expect(chicagoEndOfDay('2027-11-07')!.toISOString()).toBe('2027-11-08T05:59:59.000Z')
  })
  it('March 31 shows as March 31, not April 1', () => {
    expect(fmt(chicagoEndOfDay('2027-03-31')!)).toMatch(/^Mar 31, 2027/)
  })
  it('not a real date', () => {
    expect(chicagoEndOfDay('2027-02-30')).toBeNull()
    expect(chicagoEndOfDay('31/03/2027')).toBeNull()
  })
  it('late evening in Chicago is still that day (the 90-day default uses the Chicago date)', () => {
    expect(chicagoYmd(new Date('2027-03-01T05:30:00Z'))).toBe('2027-02-28')
  })
})

describe('the "we cover anything under $2.99" note (QA on f990a8e)', () => {
  it('only when nothing is left to pay and the leftover is between 0 and the card minimum', () => {
    expect(coveredRestCents(9900, 0, 9800)).toBe(100)
    expect(coveredRestCents(9900, 0, 9900)).toBe(0)
    expect(coveredRestCents(9900, 0, 9900 - 299)).toBe(0)
    expect(coveredRestCents(9900, 299, 9601)).toBe(0)
  })
  it('a corrected code (row still at $9.90 to pay) never shows the note', () => {
    expect(coveredRestCents(9900, 990, 990)).toBe(0)
  })
})
