import { beforeEach, describe, expect, it, vi } from 'vitest'

// Release B server rules against a small in-memory prospect + approval row.

type Row = Record<string, unknown> & { id: string; prospectId: string; tokenHash: string; linkNonce: string; sendCount: number }
const { state, db, mailbox, notices } = vi.hoisted(() => {
  const state = {
    prospect: null as null | Record<string, unknown>,
    row: null as null | Row,
    saved: true,
    defaultsWritten: false,
    terms: { id: 't2' as string | null, version: 2, body: '1. Be kind.\n2. Stay safe.' },
    ensured: 0,
    whoFor: 'Young people who want to lead.',
    writes: 0,
  }
  const eq = (a: unknown, b: unknown) => (a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b)
  const match = (r: Record<string, unknown>, w: Record<string, unknown>) => Object.entries(w).every(([k, v]) => eq(r[k], v))
  const apply = (r: Row, data: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(data)) {
      if (v && typeof v === 'object' && 'increment' in (v as object)) (r as Record<string, unknown>)[k] = (r[k] as number) + 1
      else (r as Record<string, unknown>)[k] = v
    }
  }
  const db = {
    prospect: { findUnique: async () => (state.prospect ? { ...state.prospect, roleApproval: state.row ? { ...state.row } : null } : null) },
    getInvolvedRoleConfig: { findUnique: async () => (state.saved ? { id: 'cfg' } : null) },
    prospectRoleApproval: {
      upsert: async ({ create, update }: { create: Record<string, unknown>; update: Record<string, unknown> }) => {
        state.writes++
        if (state.row) apply(state.row, update)
        else state.row = { id: 'ra1', sendCount: 1, ...create } as Row
        return state.row
      },
      updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        state.writes++
        if (!state.row || !match(state.row, where)) return { count: 0 }
        apply(state.row, data); return { count: 1 }
      },
      findUnique: async ({ where }: { where: Record<string, unknown> }) => (state.row && match(state.row, where) ? { ...state.row } : null),
      findMany: async () => (state.row ? [{ ...state.row }] : []),
    },
    discoveryCall: { findFirst: async () => ({ id: 'call1', hostId: 'u-host' }) },
    // parentCanJoinChats: the parent email has no account yet unless a test sets one.
    user: { findFirst: vi.fn(async (): Promise<unknown> => null) },
    auditLog: { create: vi.fn(async () => ({})) },
    adminNotification: { create: vi.fn(async () => ({})) },
    $transaction: async (fn: (tx: unknown) => unknown) => fn(db),
  }
  return { state, db, mailbox: [] as { to: string; subject: string; html: string }[], notices: [] as string[] }
})

vi.mock('@/lib/prisma', () => ({ prisma: db, default: db }))
vi.mock('@/lib/email', () => ({ sendEmail: vi.fn(async (m: { to: string; subject: string; html: string }) => { mailbox.push(m); return { sent: true } }) }))
vi.mock('./roles', () => ({
  getRoleConfig: async (role: string) => ({ role, label: 'Youth ambassador', whoFor: state.whoFor, orientationPoints: ['Meet your coach'], billing: 'FREE', priceCents: 0, priceNote: null }),
  prospectRoleConfig: async () => ({ role: 'YOUTH_AMBASSADOR', label: 'Youth ambassador', whoFor: state.whoFor, orientationPoints: [], billing: 'FREE', priceCents: 0, priceNote: null }),
  getLiveTerms: async () => ({ ...state.terms }),
  // Built-in terms with no row: saved as the next version (the real one is tested in roles-terms.test.ts).
  ensureLiveTerms: async () => {
    if (!state.terms.id) { state.ensured++; state.terms = { id: `t${state.terms.version + 1}`, version: state.terms.version + 1, body: state.terms.body } }
    return { ...state.terms }
  },
  termsById: async (id: string) => (id === state.terms.id ? { ...state.terms } : { id, version: 1, body: 'old' }),
}))
vi.mock('./server', () => ({
  userDisplayName: async () => ({ first: 'Hana', full: 'Hana Host', email: 'host@example.com', role: 'COACH' }),
  notifyAdmins: vi.fn(async (title: string) => { notices.push(title) }),
  callsPathFor: (role: string) => (role === 'COACH' ? '/coach/discovery-calls' : '/admin/discovery-calls'),
}))
vi.mock('./journey', () => ({ extendJourneyLink: async () => 'journey-token-1234567890', journeyFactsFor: () => ({}) }))
vi.mock('./core', async (orig) => ({ ...(await orig<typeof import('./core')>()), journeyPosition: () => ({ stage: 'TERMS', nextStep: '' }), roleDefaultsWritten: () => state.defaultsWritten }))

import { approvalSummary, loadApprovalPage, recordApproval, recordDecline, roleApprovalGate, runRoleApprovalReminders, sendRoleApproval } from './role-approval'
import { hashApprovalToken, tokenFromNonce } from './role-approval-core'

const chosen = new Date('2026-12-20T10:00:00Z')
function teen(over: Record<string, unknown> = {}) {
  state.prospect = {
    id: 'p1', firstName: 'Robin', lastName: 'Consent', email: 'robin@example.com', ageRange: 'UNDER_18', status: 'ORIENTATION_COMPLETED', userId: null,
    parentName: 'Pat Parent', parentEmail: 'pat@example.com', journeyRole: 'YOUTH_AMBASSADOR', journeyRoleChosenAt: chosen, journeyRoleChosenById: 'u-host',
    roleConfigSnapshot: null, journeyToken: 'journey-token-1234567890', emailOptOutAt: null, assessmentSubmittedAt: null, orientationWatchedAt: null, roleTermsAcceptedAt: null, payment: null,
    ...over,
  }
}
const linkFromMail = () => {
  const m = mailbox.find((x) => x.to === 'pat@example.com')!
  return /role-approval\/([0-9a-f]{64})/.exec(m.html)![1]
}
const form = { signature: 'Pat Parent', relationship: 'Parent', publicInvitePage: false }

beforeEach(() => {
  state.row = null; state.saved = true; state.writes = 0; state.defaultsWritten = false; state.ensured = 0
  state.terms = { id: 't2', version: 2, body: '1. Be kind.\n2. Stay safe.' }
  state.whoFor = 'Young people who want to lead.'
  mailbox.length = 0; notices.length = 0
  teen()
})

describe('sending the approval link', () => {
  it('emails the parent a private link; the stored hash matches it', async () => {
    const r = await sendRoleApproval('p1', { byUserId: 'u-host', source: 'HOST' })
    expect(r).toEqual({ ok: true, emailed: true, fresh: true })
    expect(mailbox.map((m) => m.to)).toEqual(['pat@example.com'])
    expect(state.row!.tokenHash).toBe(hashApprovalToken(linkFromMail()))
    expect(state.row!.termsVersion).toBe(2)
  })
  it('send again within the 14 days repeats the same link', async () => {
    await sendRoleApproval('p1', { byUserId: 'u-host', source: 'HOST' })
    const first = linkFromMail()
    state.row!.lastSentAt = new Date(Date.now() - 5 * 60_000)
    mailbox.length = 0
    const r = await sendRoleApproval('p1', { byUserId: null, source: 'TEEN' })
    expect(r).toMatchObject({ ok: true, fresh: false })
    expect(linkFromMail()).toBe(first)
    expect(state.row!.sendCount).toBe(2)
  })
  it('never sends terms or a role description with [placeholder] text, and says what is missing', async () => {
    state.terms = { id: 't2', version: 2, body: '[Youth ambassador terms: expectations, code of conduct, refund policy. To be written.]' }
    const r = await sendRoleApproval('p1', { byUserId: 'u-host', source: 'HOST' })
    expect(r).toMatchObject({ ok: false, code: 'BLOCKED' })
    expect(r.ok === false && r.blockers?.[0]).toMatch(/placeholder/)
    expect(mailbox).toHaveLength(0)
    expect(state.row).toBeNull()
  })
  it('unsaved Role Settings, role without approved text: told to the host, no email', async () => {
    state.saved = false
    state.defaultsWritten = false
    const r = await sendRoleApproval('p1', { byUserId: 'u-host', source: 'HOST' })
    expect(r.ok === false && r.blockers?.[0]).toMatch(/never been saved/)
    expect(mailbox).toHaveLength(0)
  })
  it('unsaved Role Settings, approved built-in text: the link goes out', async () => {
    state.saved = false
    state.defaultsWritten = true
    expect(await sendRoleApproval('p1', { byUserId: 'u-host', source: 'HOST' })).toMatchObject({ ok: true })
    expect(mailbox).toHaveLength(1)
  })
  it('built-in terms with no row yet: saved as the next version first, and the link is bound to that row', async () => {
    state.terms = { id: null, version: 1, body: '## 1. What this is\nApproved text.' }
    expect(await sendRoleApproval('p1', { byUserId: 'u-host', source: 'HOST' })).toMatchObject({ ok: true })
    expect(state.ensured).toBe(1)
    expect(state.row).toMatchObject({ termsId: 't2', termsVersion: 2 })
  })
  it('placeholder terms are never sent, saved or not', async () => {
    state.terms = { id: null, version: 0, body: '[Youth ambassador terms: to be written]' }
    const r = await sendRoleApproval('p1', { byUserId: 'u-host', source: 'HOST' })
    expect(r).toMatchObject({ ok: false, code: 'BLOCKED' })
    expect(state.ensured).toBe(0)
    expect(mailbox).toHaveLength(0)
  })
  it('not for adults or for people who already have a login', async () => {
    teen({ ageRange: 'AGE_18_24' })
    expect(await sendRoleApproval('p1', { byUserId: null, source: 'TEEN' })).toMatchObject({ ok: false, code: 'NOT_NEEDED' })
    teen({ userId: 'u1' })
    expect(await sendRoleApproval('p1', { byUserId: null, source: 'TEEN' })).toMatchObject({ ok: false, code: 'NOT_NEEDED' })
  })
})

describe("the parent's page and buttons", () => {
  it('opening the link only reads', async () => {
    await sendRoleApproval('p1', { byUserId: 'u-host', source: 'HOST' })
    const before = state.writes
    const page = await loadApprovalPage(linkFromMail())
    expect(page.kind).toBe('OPEN')
    if (page.kind === 'OPEN') {
      expect(page.terms).toEqual({ version: 2, body: '1. Be kind.\n2. Stay safe.' })
      expect(page.free).toBe(true)
      expect(page.activities.join(' ')).toMatch(/coach/)
      expect(page.host).toEqual({ name: 'Hana Host', email: 'host@example.com' })
      expect(page.activities.join(' ')).toMatch(/you are added to their group chats/)
    }
    expect(state.writes).toBe(before)
  })
  it('no group-chat promise when the parent email already has another account (QA round 1)', async () => {
    await sendRoleApproval('p1', { byUserId: 'u-host', source: 'HOST' })
    ;(db.user.findFirst as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ role: 'COACH', parentOfAmbassador: null })
    const page = await loadApprovalPage(linkFromMail())
    expect(page.kind === 'OPEN' && page.activities.join(' ')).toMatch(/can't add this email address/)
  })
  it('yes records the name, relationship, date, terms version and the invite-page tick; the teen is emailed; a second click is fine', async () => {
    await sendRoleApproval('p1', { byUserId: 'u-host', source: 'HOST' })
    const token = linkFromMail()
    expect((await roleApprovalGate('p1'))).toMatchObject({ needed: true, allowed: false })
    expect(await recordApproval(token, { ...form, publicInvitePage: true })).toEqual({ ok: true })
    expect(state.row).toMatchObject({ signature: 'Pat Parent', relationship: 'Parent', termsVersion: 2, publicInvitePage: true })
    expect(state.row!.approvedAt).toBeInstanceOf(Date)
    expect(mailbox.some((m) => m.to === 'robin@example.com' && /said yes/.test(m.subject))).toBe(true)
    expect(await recordApproval(token, form)).toEqual({ ok: true })
    expect(await roleApprovalGate('p1')).toMatchObject({ needed: true, allowed: true, publicInvitePage: true })
  })
  it('the invite page stays off unless the parent ticks it', async () => {
    await sendRoleApproval('p1', { byUserId: 'u-host', source: 'HOST' })
    await recordApproval(linkFromMail(), form)
    expect(await roleApprovalGate('p1')).toMatchObject({ allowed: true, publicInvitePage: false })
  })
  it('terms changed after the link was sent: the page and the button refuse them', async () => {
    await sendRoleApproval('p1', { byUserId: 'u-host', source: 'HOST' })
    const token = linkFromMail()
    state.terms = { id: 't3', version: 3, body: '1. New.' }
    expect((await loadApprovalPage(token)).kind).toBe('INVALID')
    expect(await recordApproval(token, form)).toMatchObject({ ok: false })
    expect(state.row!.approvedAt).toBeFalsy()
  })
  it('an approval for an older terms version no longer allows the login', async () => {
    await sendRoleApproval('p1', { byUserId: 'u-host', source: 'HOST' })
    await recordApproval(linkFromMail(), form)
    state.terms = { id: 't3', version: 3, body: '1. New.' }
    expect(await roleApprovalGate('p1')).toMatchObject({ allowed: false, state: 'TERMS_CHANGED' })
  })
  it('a new role choice makes the old approval stale', async () => {
    await sendRoleApproval('p1', { byUserId: 'u-host', source: 'HOST' })
    await recordApproval(linkFromMail(), form)
    teen({ journeyRoleChosenAt: new Date('2026-12-22T10:00:00Z') })
    expect(await roleApprovalGate('p1')).toMatchObject({ allowed: false, state: 'NONE' })
  })
  it('no tells the host and admins, tells the teen kindly, and deletes nothing', async () => {
    await sendRoleApproval('p1', { byUserId: 'u-host', source: 'HOST' })
    mailbox.length = 0
    expect(await recordDecline(tokenFromNonce(state.row!.linkNonce))).toEqual({ ok: true })
    expect(state.row!.declinedAt).toBeInstanceOf(Date)
    expect(state.prospect).not.toBeNull()
    expect(notices).toHaveLength(1)
    expect(notices[0]).toBe("Robin's parent said no to the role")
    expect(db.adminNotification.create).toHaveBeenCalled()
    expect(mailbox.map((m) => m.to).sort()).toEqual(['host@example.com', 'robin@example.com'])
    expect(await roleApprovalGate('p1')).toMatchObject({ allowed: false, state: 'DECLINED' })
    // The teen can't re-ask after a no; only the host, on purpose.
    expect(await sendRoleApproval('p1', { byUserId: null, source: 'TEEN' })).toMatchObject({ ok: false, code: 'DECLINED' })
  })
})

describe('reminders', () => {
  it('day 2 sends the same link once', async () => {
    await sendRoleApproval('p1', { byUserId: 'u-host', source: 'HOST' })
    const token = linkFromMail()
    state.row!.requestedAt = new Date(Date.now() - 2.1 * 86400_000)
    mailbox.length = 0
    expect(await runRoleApprovalReminders()).toBe(1)
    expect(linkFromMail()).toBe(token)
    expect(mailbox[0].subject).toMatch(/Reminder/)
    expect(await runRoleApprovalReminders()).toBe(0)
  })
  it('no reminder after "Stop emails about this"', async () => {
    await sendRoleApproval('p1', { byUserId: 'u-host', source: 'HOST' })
    teen({ emailOptOutAt: new Date() })
    state.row!.requestedAt = new Date(Date.now() - 3 * 86400_000)
    expect(await runRoleApprovalReminders()).toBe(0)
  })
  it('no reminder after an answer', async () => {
    await sendRoleApproval('p1', { byUserId: 'u-host', source: 'HOST' })
    await recordApproval(linkFromMail(), form)
    state.row!.requestedAt = new Date(Date.now() - 3 * 86400_000)
    expect(await runRoleApprovalReminders()).toBe(0)
  })
})

describe('summary for the call record', () => {
  it('shows who approved and when', async () => {
    await sendRoleApproval('p1', { byUserId: 'u-host', source: 'HOST' })
    expect(await approvalSummary('p1')).toMatchObject({ needed: true, state: 'WAITING', parentFirst: 'Pat', sendCount: 1 })
    await recordApproval(linkFromMail(), form)
    expect(await approvalSummary('p1')).toMatchObject({ state: 'APPROVED', signature: 'Pat Parent', relationship: 'Parent', publicInvitePage: false })
  })
})
