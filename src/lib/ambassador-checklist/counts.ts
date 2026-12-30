/**
 * Release C: the "Ambassador journey" counts card on /admin/ambassadors. Numbers only, no names. Reads only.
 * People are counted by sign-up date (the Get Involved form); accounts an admin made (no form) are a separate line
 * from "login created" onward. A count the app didn't record before a date shows "Not recorded" (QA change 9).
 */
import { Prisma } from '@prisma/client'
import prisma from '@/lib/prisma'
import { CHECKLIST_TYPES, type StepType } from './core'
import { checklistViews } from './server'

export type Period = 'month' | '90' | 'all'
export const PERIODS: { key: Period; label: string }[] = [
  { key: 'month', label: 'This month' },
  { key: '90', label: 'Last 90 days' },
  { key: 'all', label: 'All time' },
]
export const parsePeriod = (v: unknown): Period => (v === '90' || v === 'all' ? v : 'month')

/** When the app started recording each thing. Before it: "Not recorded". */
export const GET_INVOLVED_FROM = new Date('2026-11-10T00:00:00Z')
export const ROLE_APPROVAL_FROM = new Date('2026-12-25T00:00:00Z')

export interface CountRow { key: string; label: string; value: number | null; note?: string }

export function periodStart(p: Period, now = new Date()): Date | null {
  if (p === 'all') return null
  if (p === '90') return new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000)
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
}

const fmtDay = (d: Date) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(d)

/** The count, with a "Not recorded before <date>" note when the period reaches back before the app recorded it. */
export function recordedFrom(value: number, from: Date | null, since: Date): Pick<CountRow, 'value' | 'note'> {
  if (from && from >= since) return { value }
  return { value, note: `Not recorded before ${fmtDay(since)}` }
}

const withNote = (r: Pick<CountRow, 'value' | 'note'>, extra: string) => ({ value: r.value, note: r.note ? `${extra}. ${r.note}` : extra })

/** Older people whose parent approved the role before it was recorded count as not approved there, hence the note. */
const AMB_ROLES = ['AMBASSADOR', 'YOUTH_AMBASSADOR'] as const

export async function journeyCounts(p: Period, now = new Date()): Promise<{ rows: CountRow[]; adminMade: { total: number; steps: Record<StepType, number> }; covers: string }> {
  const from = periodStart(p, now)
  const made: Prisma.ProspectWhereInput = { journeyToken: { not: null }, ...(from ? { createdAt: { gte: from } } : {}) }
  const roleOk: Prisma.ProspectWhereInput = { ...made, journeyRole: { in: [...AMB_ROLES] }, OR: [{ ageRange: { not: 'UNDER_18' } }, { ageRange: null }, { roleApproval: { approvedAt: { not: null } } }] }
  const [forms, under18, parentYes, booked, kept, roleApproved, logins] = await Promise.all([
    prisma.prospect.count({ where: made }),
    prisma.prospect.count({ where: { ...made, ageRange: 'UNDER_18' } }),
    prisma.prospect.count({ where: { ...made, ageRange: 'UNDER_18', parentConsentAt: { not: null } } }),
    prisma.prospect.count({ where: { ...made, discoveryCalls: { some: {} } } }),
    prisma.prospect.count({ where: { ...made, discoveryCalls: { some: { status: 'KEPT' } } } }),
    prisma.prospect.count({ where: roleOk }),
    prisma.prospect.findMany({ where: { ...made, journeyRole: { in: [...AMB_ROLES] }, userId: { not: null } }, select: { userId: true } }),
  ])
  const ambs = await prisma.ambassador.findMany({ where: { userId: { in: logins.map((l) => l.userId!) } }, select: { id: true } })
  const adminAmbs = await prisma.ambassador.findMany({ where: { OR: [{ userId: null }, { user: { journeyProspect: null } }], ...(from ? { createdAt: { gte: from } } : {}) }, select: { id: true } })
  const views = await checklistViews([...ambs, ...adminAmbs].map((a) => a.id))
  const stepCount = (ids: { id: string }[], t: StepType) => ids.filter((a) => views.get(a.id)?.facts[t]).length

  const rows: CountRow[] = [
    { key: 'form', label: 'Form sent', ...recordedFrom(forms, from, GET_INVOLVED_FROM) },
    { key: 'parent', label: 'Parent said yes (17 and under)', ...withNote(recordedFrom(parentYes, from, GET_INVOLVED_FROM), `of ${under18} aged 17 and under`) },
    { key: 'booked', label: 'Call booked', ...recordedFrom(booked, from, GET_INVOLVED_FROM) },
    { key: 'kept', label: 'Call kept', ...recordedFrom(kept, from, GET_INVOLVED_FROM) },
    { key: 'role', label: 'Ambassador role approved', ...recordedFrom(roleApproved, from, ROLE_APPROVAL_FROM) },
    { key: 'login', label: 'Login created', ...recordedFrom(ambs.length, from, GET_INVOLVED_FROM) },
    { key: 'COACH_TALK', label: 'Talked to their coach', value: stepCount(ambs, 'COACH_TALK') },
    { key: 'FIRST_MEETING', label: 'First group meeting', value: stepCount(ambs, 'FIRST_MEETING') },
    { key: 'FIRST_LESSON', label: 'First lesson', value: stepCount(ambs, 'FIRST_LESSON') },
  ]
  const steps = Object.fromEntries(CHECKLIST_TYPES.map((t) => [t, stepCount(adminAmbs, t)])) as Record<StepType, number>
  const label = PERIODS.find((x) => x.key === p)!.label.toLowerCase()
  return {
    rows,
    adminMade: { total: adminAmbs.length, steps },
    covers: `People who filled in the Get Involved form ${p === 'all' ? 'at any time' : label === 'this month' ? 'this month' : 'in the last 90 days'}, counted by sign-up date. The first four rows count everyone who signed up; from "Ambassador role approved" on, ambassadors only. Steps are counted from messages, registers and lessons, so they're known for everyone.`,
  }
}
