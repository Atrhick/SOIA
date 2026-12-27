import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * QA 2026-12-27 on p-age-gate: an existing lead for the same address.
 * 1 an expired waiting child sign-up restarts (new token, newest details, new email, old link dead);
 * 4 an adult "Myself" replaces a waiting child sign-up (an UNDER_18 "Myself" changes nothing);
 * 5 a parent re-signing while waiting has the newest details saved, the email alone is rate limited.
 */
const db = vi.hoisted(() => ({
  lead: null as Record<string, unknown> | null,
  updates: [] as { where: Record<string, unknown>; data: Record<string, unknown> }[],
  emails: [] as { to: string; subject: string; html: string }[],
  limited: false,
  crm: 0,
}))

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ auth: vi.fn() }))
vi.mock('@/lib/messaging/email-privacy-server', () => ({ viewerHidesEmails: vi.fn() }))
vi.mock('@/lib/get-involved/program-welcome-server', () => ({ draftWelcomeNoteOnPublish: vi.fn() }))
vi.mock('@/lib/program-info/notify', () => ({ notifyProgramPage: vi.fn() }))
vi.mock('@/lib/get-involved/emails/footer-settings', () => ({ primeEmailFooter: vi.fn(async () => {}) }))
vi.mock('@/lib/get-involved/server', () => ({ clientIp: vi.fn(async () => '1.2.3.4'), rateLimited: vi.fn((key: string) => db.limited && key.startsWith('pl-confirm:')) }))
vi.mock('@/lib/email', () => ({ sendEmail: vi.fn(async (m: { to: string; subject: string; html: string }) => { db.emails.push(m) }) }))
vi.mock('@/lib/prisma', () => {
  const program = { id: 'prog1', slug: 'teen-lead', name: 'Teen Lead', status: 'PUBLISHED', publishedSnapshot: { name: 'Teen Lead' }, coachId: 'coach1', ambassadorId: null }
  const prisma = {
    coachProgram: { findUnique: vi.fn(async () => program) },
    programLead: {
      findUnique: vi.fn(async () => db.lead),
      updateMany: vi.fn(async (a: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        db.updates.push(a)
        const l = db.lead
        if (!l || l.id !== a.where.id || l.token !== a.where.token || l.guardianConfirmedAt) return { count: 0 }
        db.lead = { ...l, ...a.data }
        return { count: 1 }
      }),
      create: vi.fn(),
    },
    outreachActivityLog: { create: vi.fn(async () => ({})) },
    cRMContact: { create: vi.fn(async () => { db.crm++; return {} }) },
  }
  return { prisma, default: prisma }
})

import { registerInterest } from './program-pages'
import { leadIdFromCode } from '@/lib/program-signup-confirm'

const DAY = 86400_000
const waiting = (daysAgo: number) => ({
  id: 'clead1234567890', token: 'pl_old', audience: 'CHILDREN', guardianConfirmedAt: null,
  registeredAt: new Date(Date.now() - daysAgo * DAY), children: [{ firstName: 'Mia', ageBand: '13_15' }],
  fullName: 'Pat Parent', profession: 'Nurse', phone: null,
})
const child = (over: Record<string, unknown> = {}) => ({ fullName: 'Pat Parent', email: 'pat@example.com', profession: 'Nurse', audience: 'CHILDREN', children: [{ firstName: 'Mia', ageBand: '16_17' }], guardianConfirmed: true, phone: '', ...over })
const adult = (selfAge = 'AGE_25_55') => ({ fullName: 'Pat Parent', email: 'pat@example.com', profession: 'Nurse', audience: 'SELF', selfAge, phone: '' })
const linkToken = () => (db.emails.at(-1)?.html.match(/\/confirm\/([^"]+)"/) ?? [])[1]

beforeEach(() => { db.lead = null; db.updates = []; db.emails = []; db.limited = false; db.crm = 0 })

describe('1: a waiting child sign-up past its 14 days restarts', () => {
  it('new token, clock restarted, newest details, a new email; the old link is dead', async () => {
    db.lead = waiting(15)
    const r = await registerInterest('teen-lead', child({ fullName: 'Pat Q Parent', children: [{ firstName: 'Mila', ageBand: '16_17' }] }))
    expect(r).toMatchObject({ checkEmail: true })
    expect(db.lead!.token).not.toBe('pl_old')
    expect(Date.now() - (db.lead!.registeredAt as Date).getTime()).toBeLessThan(5000)
    expect(db.lead).toMatchObject({ fullName: 'Pat Q Parent', children: [{ firstName: 'Mila', ageBand: '16_17' }] })
    expect(db.emails).toHaveLength(1)
    expect(db.emails[0].html).toContain('Someone signed up Mila for Teen Lead')
    // The emailed code is signed over the NEW token (the old one can no longer match).
    expect(leadIdFromCode(linkToken()!)).toBe('clead1234567890')
    const { codeMatches } = await import('@/lib/program-signup-confirm')
    expect(codeMatches(linkToken()!, 'clead1234567890', db.lead!.token as string)).toBe(true)
    expect(codeMatches(linkToken()!, 'clead1234567890', 'pl_old')).toBe(false)
    expect(db.crm).toBe(0)
  })
})

describe('4: an adult "Myself" replaces a waiting child sign-up', () => {
  it('new token, SELF, children cleared, straight to the private page; the coach gets the contact', async () => {
    db.lead = waiting(2)
    const r = await registerInterest('teen-lead', adult())
    expect(r).toMatchObject({ success: true })
    expect((r as { token: string }).token).toBe(db.lead!.token)
    expect(db.lead!.token).not.toBe('pl_old')
    expect(db.lead).toMatchObject({ audience: 'SELF', familyStage: null })
    expect(String(db.lead!.children)).toMatch(/DbNull/)
    expect(db.emails).toHaveLength(0)
    expect(db.crm).toBe(1)
  })
  it('an UNDER_18 "Myself" changes nothing on the existing row', async () => {
    db.lead = waiting(2)
    const before = { ...db.lead }
    const r = await registerInterest('teen-lead', adult('UNDER_18'))
    expect(r).toMatchObject({ underage: true })
    expect(db.updates).toHaveLength(0)
    expect(db.lead).toEqual(before)
    expect(db.emails).toHaveLength(0)
  })
  it('a confirmed or adult lead is never replaced', async () => {
    db.lead = { ...waiting(2), guardianConfirmedAt: new Date() }
    expect(await registerInterest('teen-lead', adult())).toMatchObject({ alreadyRegistered: true })
    db.lead = { ...waiting(2), audience: 'SELF', children: null }
    expect(await registerInterest('teen-lead', child())).toMatchObject({ alreadyRegistered: true })
    expect(db.updates).toHaveLength(0)
  })
})

describe('5: re-signing while waiting saves the newest details; only the email is limited', () => {
  it('corrected child name and age are saved and the same link is resent', async () => {
    db.lead = waiting(2)
    const r = await registerInterest('teen-lead', child({ children: [{ firstName: 'Mila', ageBand: '16_17' }], phone: '555 0100' }))
    expect(r).toMatchObject({ checkEmail: true })
    expect(db.lead).toMatchObject({ token: 'pl_old', children: [{ firstName: 'Mila', ageBand: '16_17' }], phone: '555 0100' })
    expect(db.emails).toHaveLength(1)
    expect(db.emails[0].html).toContain('Mila')
  })
  it('inside the 10 minutes: details still saved, no email', async () => {
    db.lead = waiting(2)
    db.limited = true
    await registerInterest('teen-lead', child({ children: [{ firstName: 'Mila', ageBand: '16_17' }] }))
    expect(db.lead).toMatchObject({ children: [{ firstName: 'Mila', ageBand: '16_17' }] })
    expect(db.emails).toHaveLength(0)
  })
})
