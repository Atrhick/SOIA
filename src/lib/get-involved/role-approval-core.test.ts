import { describe, expect, it } from 'vitest'
import {
  answerOutcome, approvalAllowsLogin, approvalBlockers, approvalState, hasPlaceholder, hashApprovalToken, looksLikeApprovalToken,
  approvalStatusLine, needsRoleApproval, newLinkNonce, reminderDue, roleActivities, rowIsCurrent, sendPlan, tokenFromNonce, coachWaitLine, showCoachWaitLine } from './role-approval-core'

const DAY = 86400_000
const chosen = new Date('2026-12-20T10:00:00Z')
const now = new Date('2026-12-21T10:00:00Z')
const p = { journeyRole: 'YOUTH_AMBASSADOR', journeyRoleChosenAt: chosen, userId: null as string | null }
const row = (over: Record<string, Date | string | number | null> = {}) => ({
  role: 'YOUTH_AMBASSADOR', roleChosenAt: chosen, termsVersion: 2, requestedAt: now, lastSentAt: now,
  approvedAt: null as Date | null, declinedAt: null as Date | null, reminder1SentAt: null as Date | null, reminder2SentAt: null as Date | null, ...over,
})

describe('who needs the parent approval', () => {
  it('17 and under without a login', () => expect(needsRoleApproval({ ageRange: 'UNDER_18', userId: null })).toBe(true))
  it('people who already have a login are unchanged', () => expect(needsRoleApproval({ ageRange: 'UNDER_18', userId: 'u1' })).toBe(false))
  it('adults never', () => expect(needsRoleApproval({ ageRange: 'AGE_18_24', userId: null })).toBe(false))
})

describe('state', () => {
  it('no row, or a row for an earlier role choice, is NONE', () => {
    expect(approvalState(null, p, 2, now)).toBe('NONE')
    expect(approvalState(row({ roleChosenAt: new Date(chosen.getTime() - 1000) }), p, 2, now)).toBe('NONE')
    expect(approvalState(row({ role: 'VOLUNTEER' }), p, 2, now)).toBe('NONE')
    expect(rowIsCurrent(row(), p)).toBe(true)
  })
  it('waiting, expired after 14 days', () => {
    expect(approvalState(row(), p, 2, now)).toBe('WAITING')
    expect(approvalState(row({ requestedAt: new Date(now.getTime() - 15 * DAY) }), p, 2, now)).toBe('EXPIRED')
  })
  it('approved only for the live terms version; a newer version needs a new approval', () => {
    expect(approvalState(row({ approvedAt: now }), p, 2, now)).toBe('APPROVED')
    expect(approvalState(row({ approvedAt: now }), p, 3, now)).toBe('TERMS_CHANGED')
    expect(approvalAllowsLogin('APPROVED')).toBe(true)
    for (const s of ['NONE', 'WAITING', 'EXPIRED', 'DECLINED', 'TERMS_CHANGED'] as const) expect(approvalAllowsLogin(s)).toBe(false)
  })
  it('unanswered link for older terms = TERMS_CHANGED, and the next send makes a fresh link (QA round 1)', () => {
    expect(approvalState(row(), p, 3, now)).toBe('TERMS_CHANGED')
    expect(sendPlan(row({ lastSentAt: new Date(now.getTime() - 120_000) }), p, 3, now)).toEqual({ ok: true, fresh: true })
    expect(approvalState(row({ declinedAt: now }), p, 3, now)).toBe('DECLINED')
  })
  it('declined', () => expect(approvalState(row({ declinedAt: now }), p, 2, now)).toBe('DECLINED'))
})

describe("the parent's buttons", () => {
  it('OK on an open link for the current role', () => expect(answerOutcome(row(), p, now)).toBe('OK'))
  it('already answered', () => {
    expect(answerOutcome(row({ approvedAt: now }), p, now)).toBe('ALREADY_APPROVED')
    expect(answerOutcome(row({ declinedAt: now }), p, now)).toBe('ALREADY_DECLINED')
  })
  it('expired, stale (role changed) or the login already exists: refused', () => {
    expect(answerOutcome(row({ requestedAt: new Date(now.getTime() - 15 * DAY) }), p, now)).toBe('EXPIRED')
    expect(answerOutcome(row({ roleChosenAt: new Date(0) }), p, now)).toBe('INVALID')
    expect(answerOutcome(row(), { ...p, userId: 'u1' }, now)).toBe('INVALID')
    expect(answerOutcome(null, p, now)).toBe('INVALID')
  })
})

describe('sending', () => {
  const later = new Date(now.getTime() + 5 * 60_000)
  it('first send is a fresh link', () => expect(sendPlan(null, p, 2, now)).toEqual({ ok: true, fresh: true }))
  it('send again while the link works repeats the same link', () => expect(sendPlan(row(), p, 2, later)).toEqual({ ok: true, fresh: false }))
  it('not twice within a minute', () => expect(sendPlan(row(), p, 2, new Date(now.getTime() + 10_000))).toEqual({ ok: false, reason: 'TOO_SOON' }))
  it('fresh link after expiry, a terms change or a new role choice', () => {
    expect(sendPlan(row({ requestedAt: new Date(now.getTime() - 15 * DAY), lastSentAt: new Date(now.getTime() - 15 * DAY) }), p, 2, now)).toEqual({ ok: true, fresh: true })
    expect(sendPlan(row(), p, 3, later)).toEqual({ ok: true, fresh: true })
    expect(sendPlan(row({ approvedAt: now }), p, 3, later)).toEqual({ ok: true, fresh: true })
    expect(sendPlan(row({ roleChosenAt: new Date(0) }), p, 2, now)).toEqual({ ok: true, fresh: true })
  })
  it('refused once approved; after a no only when the host confirms asking again', () => {
    expect(sendPlan(row({ approvedAt: now }), p, 2, later)).toEqual({ ok: false, reason: 'APPROVED' })
    expect(sendPlan(row({ declinedAt: now }), p, 2, later)).toEqual({ ok: false, reason: 'DECLINED' })
    expect(sendPlan(row({ declinedAt: now }), p, 2, later, { askAgainAfterNo: true })).toEqual({ ok: true, fresh: true })
  })
})

describe('reminders on about days 2 and 7', () => {
  const at = (days: number) => new Date(now.getTime() + days * DAY)
  it('none before day 2', () => expect(reminderDue(row(), at(1.9))).toBeNull())
  it('day 2, then day 7', () => {
    expect(reminderDue(row(), at(2))).toBe(1)
    expect(reminderDue(row({ reminder1SentAt: at(2) }), at(5))).toBeNull()
    expect(reminderDue(row({ reminder1SentAt: at(2) }), at(7))).toBe(2)
  })
  it('a missed day-2 run becomes the day-7 one, never two at once', () => expect(reminderDue(row(), at(8))).toBe(2))
  it('nothing after both, after an answer or once expired', () => {
    expect(reminderDue(row({ reminder1SentAt: at(2), reminder2SentAt: at(7) }), at(10))).toBeNull()
    expect(reminderDue(row({ approvedAt: at(1) }), at(3))).toBeNull()
    expect(reminderDue(row({ declinedAt: at(1) }), at(3))).toBeNull()
    expect(reminderDue(row(), at(15))).toBeNull()
  })
})

describe('never send or accept [placeholder] text', () => {
  const ok = { roleLabel: 'Youth ambassador', settingsSaved: true, whoFor: 'Young people 13 to 17 who want to lead.', orientationPoints: ['Meet your coach'], terms: { saved: true, body: '1. Be kind.' } }
  it('spots placeholders', () => {
    expect(hasPlaceholder('[Who the youth ambassador role is for]')).toBe(true)
    expect(hasPlaceholder('[Youth ambassador terms: expectations, code of conduct, refund policy. To be written.]')).toBe(true)
    expect(hasPlaceholder('Plain text with no brackets')).toBe(false)
    expect(hasPlaceholder('A list [x]')).toBe(false)
  })
  it('finished settings send', () => expect(approvalBlockers(ok)).toEqual([]))
  it('tells the host exactly what is missing', () => {
    expect(approvalBlockers({ ...ok, settingsSaved: false })[0]).toMatch(/never been saved/)
    expect(approvalBlockers({ ...ok, whoFor: '[Who the youth ambassador role is for]' })[0]).toMatch(/Who it's for.*placeholder/)
    expect(approvalBlockers({ ...ok, whoFor: '' })[0]).toMatch(/empty/)
    expect(approvalBlockers({ ...ok, orientationPoints: ['[Key point 1 about the role]'] })[0]).toMatch(/orientation points/)
    expect(approvalBlockers({ ...ok, terms: { saved: false, body: 'x' } })[0]).toMatch(/terms have never been saved/)
    expect(approvalBlockers({ ...ok, terms: { saved: true, body: '[Youth ambassador terms: To be written.]' } })[0]).toMatch(/terms still have \[placeholder\]/)
  })
})

describe('admin prospect record line (QA round 1)', () => {
  const base = { needed: true, state: 'NONE' as const, parentFirst: 'Pat', hasParentEmail: true, sentAt: null, approvedAt: null, signature: null, relationship: null, publicInvitePage: false, declinedAt: null, blockers: [] as string[] }
  const f = (d: string) => d.slice(0, 10)
  it('each state reads plainly', () => {
    expect(approvalStatusLine(base, f)?.text).toMatch(/hasn't been asked/)
    expect(approvalStatusLine({ ...base, state: 'WAITING', sentAt: '2026-12-25T10:00:00Z' }, f)?.text).toBe('Waiting for Pat to approve the role (link sent 2026-12-25).')
    expect(approvalStatusLine({ ...base, state: 'APPROVED', approvedAt: '2026-12-25T10:00:00Z', signature: 'Pat Lee', relationship: 'Parent' }, f)).toEqual({ tone: 'ok', text: 'Role approved by Pat Lee (Parent) on 2026-12-25 · public invite page off' })
    expect(approvalStatusLine({ ...base, state: 'DECLINED', declinedAt: '2026-12-25T10:00:00Z' }, f)?.tone).toBe('no')
    expect(approvalStatusLine({ ...base, state: 'TERMS_CHANGED' }, f)?.text).toMatch(/terms changed/)
    expect(approvalStatusLine({ ...base, hasParentEmail: false }, f)?.text).toMatch(/no parent email/)
  })
  it('kept after the login exists; nothing when never needed', () => {
    expect(approvalStatusLine({ ...base, needed: false, state: 'APPROVED', approvedAt: '2026-12-25T10:00:00Z' }, f)?.tone).toBe('ok')
    expect(approvalStatusLine({ ...base, needed: false }, f)).toBeNull()
  })
})

describe('what the parent reads', () => {
  it('ambassador roles list what the app really does, including that public posts are adults only', () => {
    const a = roleActivities('AMBASSADOR', 'Robin')
    expect(a.join(' ')).toMatch(/coach/)
    expect(a.join(' ')).toMatch(/group chat/)
    expect(a.join(' ')).toMatch(/business idea/)
    expect(a.join(' ')).toMatch(/only if you turn on their invite page/)
    expect(a.join(' ')).toMatch(/adults only/)
  })
  it('never promises the group chat when the parent email can\'t get a linked parent login (QA round 1)', () => {
    expect(roleActivities('AMBASSADOR', 'Robin').join(' ')).toMatch(/you are added to their group chats/)
    const off = roleActivities('AMBASSADOR', 'Robin', { parentInChats: false }).join(' ')
    expect(off).not.toMatch(/you are added/)
    expect(off).toMatch(/can't add this email address/)
  })
  it('other roles show only their Role Settings text', () => expect(roleActivities('VOLUNTEER', 'Robin')).toEqual([]))
})

describe('link token', () => {
  it('the same nonce always gives the same link; the hash is what is stored', () => {
    const n = newLinkNonce()
    const t = tokenFromNonce(n)
    expect(tokenFromNonce(n)).toBe(t)
    expect(looksLikeApprovalToken(t)).toBe(true)
    expect(hashApprovalToken(t)).not.toBe(t)
    expect(tokenFromNonce(newLinkNonce())).not.toBe(t)
    expect(looksLikeApprovalToken('abc')).toBe(false)
  })
})

describe('coach path: the wait line on the parent thank-you screen', () => {
  it('only for Youth ambassador, only before the login exists, only with a parent email', () => {
    expect(showCoachWaitLine({ role: 'YOUTH_AMBASSADOR', userId: null, parentEmail: 'pat@example.com' })).toBe(true)
    expect(showCoachWaitLine({ role: 'VOLUNTEER', userId: null, parentEmail: 'pat@example.com' })).toBe(false)
    expect(showCoachWaitLine({ role: 'YOUTH_AMBASSADOR', userId: 'u1', parentEmail: 'pat@example.com' })).toBe(false)
    expect(showCoachWaitLine({ role: 'YOUTH_AMBASSADOR', userId: null, parentEmail: ' ' })).toBe(false)
  })
  it('the agreed words', () => {
    expect(coachWaitLine('Robin')).toBe("Every youth ambassador is placed with a coach. If Robin has to wait for one, we'll email them as soon as their login is ready, and copy you.")
  })
})
