'use server'

/**
 * Staff side of discovery calls: hosts, availability, outcomes, staff cancels.
 * Admins can do everything. A coach who is a host can manage their own availability and
 * days off, and record or cancel the calls they host. Choosing hosts and moving calls stay admin-only.
 */
import { refuseIfPaused } from '@/lib/coach-path/paused'
import { z } from 'zod'
import { revalidatePath } from 'next/cache'
import prisma from '@/lib/prisma'
import { auth } from '@/lib/auth'
import type { Session } from 'next-auth'
import { sendEmail } from '@/lib/email'
import { AgeRangeValue, CALL_MINUTES, GetInvolvedRoleValue, MAX_NO_SHOWS, coachAnswerErrors, coachQuestionsToAsk, dayKeyIn, generateSlots, isCoachRole, isDayKey, isGetInvolvedRole, pickHost, rolesForAge, AGE_ON_CALL_UNDER_18 } from '@/lib/get-involved/core'
import { validateCallRecord } from '@/lib/get-involved/call-record'
import { sendAssessmentInviteAfterCall, sendCoachJoinLinkAfterCall, sendGiveLinkAfterCall, tellInviterRoleChosen } from '@/lib/get-involved/call-outcome'
import * as mail from '@/lib/get-involved/emails'
import { afterNotAFitEmails, chooseRole, markNotAFit } from '@/lib/get-involved/journey'
import { listRoleConfigs } from '@/lib/get-involved/roles'
import { afterCancelEmails, busyBlocks, eligibleHosts, emailInviter, isStatusConflict, journeyUrl, mustTransition, notifyAdmins, upcomingCounts } from '@/lib/get-involved/server'
import { CHANGE_HOST_ERROR, changeHost, hostOptionsFor } from '@/lib/get-involved/change-host-server'
import { CHANGE_HOST_ON, PACKAGE_B_OFF_LINE } from '@/lib/package-b-switch'
import { afterStaffMoveEmails, blockedDaysByUser, bookedCallsOnDays, countWaitingProspects, hostsForSlots, lockBookings, notifyWaitingProspects, openSlotsWithBlocks } from '@/lib/get-involved/discovery-slots'

type Result = { success: true } | { error: string }

type Guard = { error: string; session?: never } | { session: Session; error?: never }

async function requireAdmin(): Promise<Guard> {
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN') return { error: 'Unauthorized' }
  if (session.user.isImpersonating) return { error: 'Switch back to your admin account first.' }
  return { session }
}

/** An admin, or a coach. Coaches are then limited to their own host record and their own calls. */
type StaffGuard = { error: string; session?: never; isAdmin?: never } | { session: Session; isAdmin: boolean; error?: never }
async function requireStaff(): Promise<StaffGuard> {
  const session = await auth()
  if (!session || (session.user.role !== 'ADMIN' && session.user.role !== 'COACH')) return { error: 'Unauthorized' }
  if (session.user.isImpersonating) return { error: 'Switch back to your own account first.' }
  return { session, isAdmin: session.user.role === 'ADMIN' }
}

/** Admins can act on any host; a coach only on their own host record. */
async function requireHostAccess(hostUserId: string): Promise<StaffGuard> {
  const g = await requireStaff()
  if (!g.session) return g
  if (!g.isAdmin && String(hostUserId ?? '') !== g.session.user.id) return { error: 'You can only change your own times.' }
  return g
}

/** Admins can act on any call; a coach only on calls they host. */
const canActOnCall = (g: { session: Session; isAdmin: boolean }, call: { hostId: string | null }) => g.isAdmin || (!!call.hostId && call.hostId === g.session.user.id)
const NOT_YOUR_CALL = 'Only the host or an admin can change this call.'

function refresh() {
  for (const base of ['/admin/discovery-calls', '/coach/discovery-calls']) {
    revalidatePath(base)
    revalidatePath(`${base}/availability`)
  }
  revalidatePath('/admin/discovery-calls/hosts')
}

const AGE = z.enum(['UNDER_18', 'AGE_18_24', 'AGE_25_55', 'AGE_56_PLUS'])
const tz = z.string().max(64).refine((t) => { try { new Intl.DateTimeFormat('en-US', { timeZone: t }); return true } catch { return false } }, 'Unknown time zone')

const hostSchema = z.object({
  userId: z.string().min(1),
  displayName: z.string().trim().min(1, 'Enter the name prospects will see').max(80),
  ageRanges: z.array(AGE).min(1, 'Pick at least one age range'),
  meetingUrl: z.string().trim().max(500).refine((v) => v === '' || /^https:\/\//i.test(v), 'The meeting link must start with https://'),
  timezone: tz,
  active: z.boolean(),
})

/**
 * Dry run before a save that can email waiting prospects (host save, weekly times, a day off removed, own host
 * settings): how many people it could email, so the screen can ask first. Nothing is changed or sent.
 * `ageRanges`/`active` = the host form's unsaved values (admins only); `windowCount` = unsaved weekly times.
 */
export async function previewWaitingEmails(input: {
  /** Left out = the signed-in host themselves (their own host settings). */
  hostUserId?: string
  ageRanges?: AgeRangeValue[]
  active?: boolean
  windowCount?: number
}): Promise<{ count: number } | { error: string }> {
  let hostUserId = input.hostUserId
  if (input.ageRanges !== undefined || input.active !== undefined) {
    const g = await requireAdmin()
    if (!g.session) return { error: g.error ?? 'Not allowed' }
  } else if (hostUserId === undefined) {
    const g = await requireStaff()
    if (!g.session) return { error: g.error ?? 'Not allowed' }
    hostUserId = g.session.user.id
  } else {
    const g = await requireHostAccess(hostUserId)
    if (!g.session) return { error: g.error ?? 'Not allowed' }
  }
  const host = await prisma.discoveryHost.findUnique({
    where: { userId: String(hostUserId ?? '') },
    select: { active: true, ageRanges: true, _count: { select: { availability: true } } },
  })
  const active = input.active ?? host?.active ?? false
  const windows = input.windowCount ?? host?._count.availability ?? 0
  const ranges = (input.ageRanges ?? host?.ageRanges ?? []).filter((r): r is AgeRangeValue => AGE.safeParse(r).success)
  if (!active || windows === 0) return { count: 0 }
  return { count: await countWaitingProspects(ranges) }
}

export async function saveDiscoveryHost(input: z.input<typeof hostSchema>): Promise<Result> {
  const g = await requireAdmin()
  if (!g.session) return { error: g.error }
  const parsed = hostSchema.safeParse(input)
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Please check the form' }
  const user = await prisma.user.findUnique({ where: { id: parsed.data.userId }, select: { role: true, status: true } })
  // Admins and coaches have a calls page (/admin or /coach/discovery-calls). Sub-admins don't, so they can't host.
  if (!user || (user.role !== 'ADMIN' && user.role !== 'COACH')) return { error: 'Only admin and coach accounts can host discovery calls.' }
  if (user.status !== 'ACTIVE') return { error: 'This account is not active.' }

  const { userId, ...rest } = parsed.data
  const data = { ...rest, meetingUrl: rest.meetingUrl || null }
  await prisma.$transaction(async (tx) => {
    await tx.discoveryHost.upsert({ where: { userId }, create: { userId, ...data }, update: data })
    await tx.auditLog.create({ data: { userId: g.session.user.id, action: 'SAVE_DISCOVERY_HOST', entityType: 'DiscoveryHost', entityId: userId, details: JSON.stringify({ ageRanges: data.ageRanges, active: data.active }) } })
  })
  await notifyWaitingProspects()
  refresh()
  return { success: true }
}

const mySettingsSchema = z.object({
  timezone: tz,
  meetingUrl: z.string().trim().max(500).refine((v) => v === '' || /^https:\/\//i.test(v), 'The meeting link must start with https://'),
})

/** A host (admin or coach) updates their own time zone and meeting link. Age ranges and on/off stay with admins. */
export async function saveMyHostSettings(input: z.input<typeof mySettingsSchema>): Promise<Result> {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const g = await requireStaff()
  if (!g.session) return { error: g.error }
  const parsed = mySettingsSchema.safeParse(input)
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Please check the form' }
  const r = await prisma.discoveryHost.updateMany({ where: { userId: g.session.user.id }, data: { timezone: parsed.data.timezone, meetingUrl: parsed.data.meetingUrl || null } })
  if (r.count === 0) return { error: 'You are not set up as a host yet.' }
  await notifyWaitingProspects()
  refresh()
  return { success: true }
}

export async function removeDiscoveryHost(userId: string): Promise<Result> {
  const g = await requireAdmin()
  if (!g.session) return { error: g.error }
  const upcoming = await prisma.discoveryCall.count({ where: { hostId: userId, status: 'BOOKED', startsAt: { gt: new Date() } } })
  if (upcoming > 0) return { error: `This host has ${upcoming} upcoming call${upcoming === 1 ? '' : 's'}. Turn them off instead (no new bookings), or cancel those calls first.` }
  await prisma.discoveryHost.deleteMany({ where: { userId } })
  await prisma.auditLog.create({ data: { userId: g.session.user.id, action: 'REMOVE_DISCOVERY_HOST', entityType: 'DiscoveryHost', entityId: userId } })
  refresh()
  return { success: true }
}

const windowSchema = z.object({
  dayOfWeek: z.number().int().min(0).max(6),
  startMinute: z.number().int().min(0).max(24 * 60),
  endMinute: z.number().int().min(0).max(24 * 60),
}).refine((w) => w.endMinute - w.startMinute >= 15, 'Each time block must be at least 15 minutes')

/** Replace a host's weekly availability. Admins can edit anyone's; a coach host edits their own. */
export async function saveAvailability(hostUserId: string, windows: z.input<typeof windowSchema>[]): Promise<Result> {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const g = await requireHostAccess(hostUserId)
  if (!g.session) return { error: g.error }
  const parsed = z.array(windowSchema).max(50).safeParse(windows)
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Please check the times' }
  const sorted = [...parsed.data].sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.startMinute - b.startMinute)
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].dayOfWeek === sorted[i - 1].dayOfWeek && sorted[i].startMinute < sorted[i - 1].endMinute) return { error: 'Two time blocks on the same day overlap.' }
  }
  const host = await prisma.discoveryHost.findUnique({ where: { userId: hostUserId }, select: { id: true } })
  if (!host) return { error: 'That person is not set up as a host yet.' }
  await prisma.$transaction([
    prisma.discoveryAvailability.deleteMany({ where: { hostId: host.id } }),
    prisma.discoveryAvailability.createMany({ data: sorted.map((w) => ({ ...w, hostId: host.id })) }),
  ])
  await notifyWaitingProspects()
  refresh()
  return { success: true }
}

// ---------- call record: outcome, topics, parent, role ----------

const recordSchema = z.object({
  outcome: z.enum(['KEPT', 'NO_SHOW', 'NOT_A_FIT', 'RESCHEDULE']),
  role: z.string().max(40).nullable().optional().default(null),
  topics: z.array(z.string().max(80)).max(10).optional().default([]),
  notes: z.string().trim().max(4000).optional().default(''),
  parentAttended: z.boolean().nullable().optional().default(null),
  parentName: z.string().trim().max(200).optional().default(''),
  parentRelationship: z.string().trim().max(40).optional().default(''),
  /** Coach roles: the host's typed answers to the role's questions, in order (coach path, Release 2). */
  coachAnswers: z.array(z.string().max(4000)).max(10).optional().default([]),
})
export type CallRecordPayload = z.input<typeof recordSchema>
type RecordResult = { success: true; message: string } | { error: string; fieldErrors?: Record<string, string> }

function refreshCall(callId: string, prospectId: string) {
  refresh()
  revalidatePath(`/admin/discovery-calls/${callId}`)
  revalidatePath(`/coach/discovery-calls/${callId}`)
  revalidatePath(`/admin/prospects/${prospectId}`)
  revalidatePath('/admin/prospects')
}

/**
 * No age on file (QA 2026-12-27): the host asks on the call and saves it here; the roles then appear. Only
 * while the prospect has no age (never changes one), only adult ranges. "Under 18" saves nothing: the host is
 * told a parent must sign them up first, and admins get a notice (first name only).
 */
export async function setAgeOnCall(callId: string, ageRange: string): Promise<Result> {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const g = await requireStaff()
  if (!g.session) return { error: g.error }
  const call = await prisma.discoveryCall.findUnique({ where: { id: String(callId ?? '') }, select: { id: true, hostId: true, prospect: { select: { id: true, firstName: true, ageRange: true } } } })
  if (!call) return { error: 'Call not found.' }
  if (!canActOnCall(g, call)) return { error: NOT_YOUR_CALL }
  const p = AGE.safeParse(ageRange)
  if (!p.success) return { error: 'Choose their age.' }
  if (call.prospect.ageRange) return { error: 'Their age is already on file. Please reload.' }
  if (p.data === 'UNDER_18') {
    // Once per call: pressing it again tells the host again but never repeats the admins' notice.
    const told = await prisma.auditLog.count({ where: { action: 'PROSPECT_UNDER18_ON_CALL', entityType: 'DiscoveryCall', entityId: call.id } })
    if (told) return { error: AGE_ON_CALL_UNDER_18 }
    await prisma.auditLog.create({ data: { userId: g.session.user.id, action: 'PROSPECT_UNDER18_ON_CALL', entityType: 'DiscoveryCall', entityId: call.id, details: JSON.stringify({ prospectId: call.prospect.id }) } })
    await notifyAdmins('Under 18 on a discovery call', `${call.prospect.firstName} said on their call that they are under 18, but signed up without a parent. Nothing was saved; a parent needs to sign them up.`, call.prospect.id).catch(() => {})
    return { error: AGE_ON_CALL_UNDER_18 }
  }
  const r = await prisma.prospect.updateMany({ where: { id: call.prospect.id, ageRange: null }, data: { ageRange: p.data } })
  if (!r.count) return { error: 'Their age is already on file. Please reload.' }
  await prisma.auditLog.create({ data: { userId: g.session.user.id, action: 'PROSPECT_AGE_SET_ON_CALL', entityType: 'Prospect', entityId: call.prospect.id, details: JSON.stringify({ callId: call.id, ageRange: p.data }) } })
  refreshCall(call.id, call.prospect.id)
  return { success: true }
}

async function allowedRolesFor(ageRange: string | null) {
  return rolesForAge(await listRoleConfigs(), ageRange)
}

/** After the transaction: email the next step for the role and tell the inviter. */
/** Returns false only when a coach's link to Join could not be emailed (the host is told). */
async function afterRoleChosen(p: { id: string; firstName: string; lastName: string; invitedById: string | null }, chosen: { status: string; config: { label: string } }, hostId: string): Promise<boolean> {
  const sponsor = chosen.status === 'DONATION_HANDOFF'
  const coach = chosen.status === 'ORIENTATION_COMPLETED'
  let sent = true
  if (sponsor) await sendGiveLinkAfterCall(p.id)
  else if (coach) sent = await sendCoachJoinLinkAfterCall(p.id)
  else await sendAssessmentInviteAfterCall(p.id, hostId)
  await tellInviterRoleChosen(p, chosen.config.label, sponsor, coach)
  return sent
}

/** "Saved. We emailed ..." for the chosen role. */
function roleSavedMessage(firstName: string, chosen: { status: string; config: { label: string } }, minor: boolean, sent = true): string {
  if (chosen.status === 'DONATION_HANDOFF') return `Saved. We sent ${firstName} the giving page.`
  if (chosen.status === 'ORIENTATION_COMPLETED') return sent
    ? `Saved. We emailed ${firstName} the link to join as ${chosen.config.label}.`
    : `Saved as ${chosen.config.label}, but the email with the link to join didn't go out. An admin can send it again with "Resend the link to join" on their record.`
  return `Saved. We emailed ${firstName} the ${chosen.config.label} questions${minor ? ' and copied their parent' : ''}.`
}

/**
 * Record a discovery call from the call record page: Kept (with topics, notes, the parent for 17 and
 * under, and the role, which sends the assessment), No-show, Not a fit, or Reschedule.
 */
export async function saveCallRecord(callId: string, input: CallRecordPayload): Promise<RecordResult> {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const g = await requireStaff()
  if (!g.session) return { error: g.error }
  const parsed = recordSchema.safeParse(input)
  if (!parsed.success) return { error: 'Please check the form.' }
  const call = await prisma.discoveryCall.findUnique({ where: { id: String(callId ?? '') }, include: { prospect: true } })
  if (call && !canActOnCall(g, call)) return { error: NOT_YOUR_CALL }
  if (!call || call.status !== 'BOOKED') return { error: 'This call is not waiting for an outcome.' }
  const p = call.prospect
  const minor = p.ageRange === 'UNDER_18'
  const now = new Date()
  const d = parsed.data
  const allowed = await allowedRolesFor(p.ageRange)
  const fieldErrors = validateCallRecord(
    { outcome: d.outcome, role: (d.role || null) as GetInvolvedRoleValue | null, topics: d.topics, notes: d.notes, parentAttended: d.parentAttended, parentName: d.parentName, parentRelationship: d.parentRelationship },
    { minor, started: call.startsAt <= now, allowedRoles: allowed.map((c) => c.role) },
  )
  // Coach roles: the host types the answers to the role's questions here (no assessment email).
  if (d.outcome === 'KEPT' && d.role && isCoachRole(d.role)) {
    const cfg = allowed.find((c) => c.role === d.role)
    const problem = cfg ? coachAnswerErrors(coachQuestionsToAsk(cfg.questions).length, d.coachAnswers) : null
    if (problem) fieldErrors.coachAnswers = problem
  }
  if (Object.keys(fieldErrors).length) return { error: Object.values(fieldErrors)[0], fieldErrors }
  const by = g.session.user.id
  const name = `${p.firstName} ${p.lastName}`
  const role = d.outcome === 'KEPT' && d.role && isGetInvolvedRole(d.role) ? d.role : null
  const kept = {
    status: 'KEPT' as const, outcomeAt: now, outcomeById: by, notes: d.notes || null, topicsCovered: d.topics,
    parentAttended: minor ? d.parentAttended : null,
    parentAttendeeName: minor && d.parentName ? d.parentName : null,
    parentAttendeeRelationship: minor && d.parentRelationship ? d.parentRelationship : null,
  }

  if (d.outcome === 'RESCHEDULE') {
    const r = await staffCancelCall(call.id, { reason: d.notes.slice(0, 300), noParent: minor && d.parentAttended === false })
    if ('error' in r) return { error: r.error }
    refreshCall(call.id, p.id)
    return { success: true, message: `Call cancelled. We emailed ${p.firstName} a link to pick a new time.` }
  }

  if (d.outcome === 'NO_SHOW') {
    let res: { paused: boolean } | null
    try {
    res = await prisma.$transaction(async (tx) => {
      const r = await tx.discoveryCall.updateMany({ where: { id: call.id, status: 'BOOKED' }, data: { status: 'NO_SHOW', outcomeAt: now, outcomeById: by, notes: d.notes || null } })
      if (r.count === 0) return null
      const up = await tx.prospect.update({ where: { id: p.id }, data: { noShowCount: { increment: 1 }, journeyTokenIssuedAt: now }, select: { noShowCount: true, status: true } })
      const paused = up.noShowCount >= MAX_NO_SHOWS
      await mustTransition(tx, p.id, up.status, paused ? 'PAUSED' : 'FORM_SUBMITTED', by, `Missed call (${up.noShowCount})`)
      return { paused }
    })
    } catch (e) {
      if (isStatusConflict(e)) return { error: 'This prospect was just changed by someone else. Reload and try again.' }
      throw e
    }
    if (!res) return { error: 'Someone already recorded this call.' }
    if (!res.paused && p.journeyToken) {
      const m = mail.noShowEmail({ firstName: p.firstName, bookUrl: journeyUrl(p.journeyToken) })
      await sendEmail({ to: p.email, ...m })
      if (minor && p.parentEmail) await sendEmail({ to: p.parentEmail, ...m })
    }
    await emailInviter(p.invitedById, name, res.paused ? 'missed two calls and is paused. A personal call from you could help' : 'missed their discovery call. We sent them a link to rebook')
    refreshCall(call.id, p.id)
    return { success: true, message: res.paused ? `Saved. ${p.firstName} has missed two calls and is now paused.` : `Saved. We emailed ${p.firstName} a link to rebook.` }
  }

  if (d.outcome === 'NOT_A_FIT') {
    try {
      await prisma.$transaction(async (tx) => {
        // A call that already happened is recorded as kept; one that hasn't started is cancelled by markNotAFit.
        if (call.startsAt <= now) {
          const r = await tx.discoveryCall.updateMany({ where: { id: call.id, status: 'BOOKED' }, data: kept })
          if (r.count === 0) throw new Error('STALE')
        }
        if (!(await markNotAFit(tx, p.id, by, d.notes))) throw new Error('CLOSED')
      })
    } catch (e) {
      if (e instanceof Error && e.message === 'STALE') return { error: 'Someone already recorded this call.' }
      if (e instanceof Error && e.message === 'CLOSED') return { error: 'This prospect can no longer be closed from here. Open their record.' }
      throw e
    }
    await afterNotAFitEmails(p)
    refreshCall(call.id, p.id)
    return { success: true, message: `Closed as not a fit. We sent ${p.firstName} a kind email.` }
  }

  // KEPT
  let chosen: Awaited<ReturnType<typeof chooseRole>> | null = null
  try {
    chosen = await prisma.$transaction(async (tx) => {
      const r = await tx.discoveryCall.updateMany({ where: { id: call.id, status: 'BOOKED' }, data: kept })
      if (r.count === 0) throw new Error('STALE')
      if (role) {
        const c = await chooseRole(tx, p.id, role, by, isCoachRole(role) ? d.coachAnswers : null)
        if (!c.ok) throw new Error(`ROLE:${c.error}`)
        return c
      }
      await mustTransition(tx, p.id, p.status, 'DISCOVERY_COMPLETED', by, 'Discovery call kept')
      return null
    })
  } catch (e) {
    if (e instanceof Error && e.message === 'STALE') return { error: 'Someone already recorded this call.' }
    if (isStatusConflict(e)) return { error: 'This prospect was just changed by someone else. Reload and try again.' }
    if (e instanceof Error && e.message.startsWith('ROLE:')) return { error: e.message.slice(5), fieldErrors: { role: e.message.slice(5) } }
    throw e
  }
  if (chosen?.ok) {
    const sent = await afterRoleChosen(p, chosen, by)
    refreshCall(call.id, p.id)
    return { success: true, message: roleSavedMessage(p.firstName, chosen, minor, sent) }
  }
  await emailInviter(p.invitedById, name, 'had their discovery call')
  refreshCall(call.id, p.id)
  return { success: true, message: 'Saved as kept. Choose the role below when you are ready.' }
}

const afterCallSchema = z.object({
  decision: z.string().min(1).max(40),
  notes: z.string().trim().max(4000).optional().default(''),
  coachAnswers: z.array(z.string().max(4000)).max(10).optional().default([]),
})

/**
 * For a call already recorded Kept with no role yet (for example from phase 1): choose the role
 * (sends the assessment) or close as Not a fit. Changing an existing role is done on the prospect record.
 */
export async function decideAfterCall(callId: string, input: z.input<typeof afterCallSchema>): Promise<RecordResult> {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const g = await requireStaff()
  if (!g.session) return { error: g.error }
  const parsed = afterCallSchema.safeParse(input)
  if (!parsed.success) return { error: 'Please choose a role or Not a fit.' }
  const call = await prisma.discoveryCall.findUnique({ where: { id: String(callId ?? '') }, include: { prospect: true } })
  if (call && !canActOnCall(g, call)) return { error: NOT_YOUR_CALL }
  if (!call || call.status !== 'KEPT') return { error: 'This call has not been recorded as kept.' }
  const p = call.prospect
  if (p.journeyRole) return { error: 'A role is already chosen. Change it on the prospect record.' }
  const by = g.session.user.id
  const { decision, notes } = parsed.data

  if (decision === 'NOT_A_FIT') {
    const ok = await prisma.$transaction((tx) => markNotAFit(tx, p.id, by, notes))
    if (!ok) return { error: 'This prospect can no longer be closed from here.' }
    await afterNotAFitEmails(p)
    refreshCall(call.id, p.id)
    return { success: true, message: `Closed as not a fit. We sent ${p.firstName} a kind email.` }
  }

  const allowed = (await allowedRolesFor(p.ageRange)).map((c) => c.role as string)
  if (!isGetInvolvedRole(decision) || !allowed.includes(decision)) return { error: 'That role is not open to this age range.', fieldErrors: { role: 'That role is not open to this age range.' } }
  const coachRole = isCoachRole(decision)
  if (coachRole) {
    const cfg = (await allowedRolesFor(p.ageRange)).find((c) => c.role === decision)
    const problem = cfg ? coachAnswerErrors(coachQuestionsToAsk(cfg.questions).length, parsed.data.coachAnswers) : null
    if (problem) return { error: problem, fieldErrors: { coachAnswers: problem } }
  }
  const chosen = await prisma.$transaction(async (tx) => {
    const c = await chooseRole(tx, p.id, decision, by, coachRole ? parsed.data.coachAnswers : null)
    if (c.ok && notes) await tx.prospectNote.create({ data: { prospectId: p.id, authorId: by, body: notes } })
    return c
  })
  if (!chosen.ok) return { error: chosen.error }
  const sent = await afterRoleChosen(p, chosen, by)
  refreshCall(call.id, p.id)
  return { success: true, message: roleSavedMessage(p.firstName, chosen, p.ageRange === 'UNDER_18', sent) }
}

const staffCancelSchema = z.object({ reason: z.string().trim().max(300).optional().default(''), noParent: z.boolean().optional().default(false) })

/** Staff cancel (including "no parent joined, reschedule"). The prospect gets a link to pick a new time. */
export async function staffCancelCall(callId: string, input: z.input<typeof staffCancelSchema>): Promise<Result> {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const g = await requireStaff()
  if (!g.session) return { error: g.error }
  const parsed = staffCancelSchema.safeParse(input)
  if (!parsed.success) return { error: 'Please check the form' }
  const call = await prisma.discoveryCall.findUnique({ where: { id: String(callId ?? '') }, include: { prospect: true } })
  if (call && !canActOnCall(g, call)) return { error: NOT_YOUR_CALL }
  if (!call || call.status !== 'BOOKED') return { error: 'This call is not booked.' }
  const now = new Date()
  let ok: boolean
  try {
  ok = await prisma.$transaction(async (tx) => {
    const r = await tx.discoveryCall.updateMany({ where: { id: call.id, status: 'BOOKED' }, data: { status: 'CANCELLED', cancelledAt: now, cancelledBy: 'HOST', cancelReason: parsed.data.noParent ? 'No parent or guardian on the call' : parsed.data.reason || null } })
    if (r.count === 0) return false
    await tx.prospect.update({ where: { id: call.prospectId }, data: { journeyTokenIssuedAt: now } })
    await mustTransition(tx, call.prospectId, call.prospect.status, 'FORM_SUBMITTED', g.session.user.id, parsed.data.noParent ? 'Rescheduling: no parent on the call' : 'Call cancelled by staff')
    return true
  })
  } catch (e) {
    if (isStatusConflict(e)) return { error: 'This prospect was just changed by someone else. Reload and try again.' }
    throw e
  }
  if (!ok) return { error: 'This call was already changed.' }
  await afterCancelEmails(call.prospect, call, { byHost: true, noParent: parsed.data.noParent })
  refresh()
  return { success: true }
}

// ---------- blocked dates (a host's day off) ----------

const blockSchema = z.object({
  day: z.string().refine(isDayKey, 'Pick a date'),
  note: z.string().trim().max(120).optional().default(''),
})

type MessageResult = { success: true; message: string } | { error: string }

/** Block off one whole day for a host. No new slots that day; calls already booked stay and are listed. */
export async function blockDiscoveryDate(hostUserId: string, input: z.input<typeof blockSchema>): Promise<MessageResult> {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const g = await requireHostAccess(hostUserId)
  if (!g.session) return { error: g.error }
  const parsed = blockSchema.safeParse(input)
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Pick a date' }
  const host = await prisma.discoveryHost.findUnique({ where: { userId: String(hostUserId ?? '') }, select: { id: true, userId: true, timezone: true } })
  if (!host) return { error: 'That person is not set up as a host yet.' }
  const { day, note } = parsed.data
  const now = new Date()
  if (day < dayKeyIn(now, host.timezone)) return { error: 'That date has already passed.' }
  if (day > dayKeyIn(new Date(now.getTime() + 366 * 86400_000), host.timezone)) return { error: 'Pick a date within the next year.' }
  await prisma.$transaction(async (tx) => {
    await tx.discoveryBlockedDate.upsert({
      where: { hostId_day: { hostId: host.id, day } },
      create: { hostId: host.id, day, note: note || null, createdById: g.session.user.id },
      update: { note: note || null },
    })
    await tx.auditLog.create({ data: { userId: g.session.user.id, action: 'BLOCK_DISCOVERY_DATE', entityType: 'DiscoveryHost', entityId: host.userId, details: JSON.stringify({ day }) } })
  })
  const booked = await bookedCallsOnDays(host, [day])
  refresh()
  const n = booked.length
  const fix = g.isAdmin ? `move ${n === 1 ? 'it' : 'them'} below` : `open ${n === 1 ? 'it' : 'each one'} below to cancel, or ask an admin to move ${n === 1 ? 'it' : 'them'}`
  return { success: true, message: n ? `Blocked. ${n} call${n === 1 ? ' is' : 's are'} still booked that day: ${fix}.` : 'Blocked. No one can book that day.' }
}

export async function unblockDiscoveryDate(hostUserId: string, day: string): Promise<Result> {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const g = await requireHostAccess(hostUserId)
  if (!g.session) return { error: g.error }
  if (typeof day !== 'string' || !isDayKey(day)) return { error: 'Pick a date' }
  const host = await prisma.discoveryHost.findUnique({ where: { userId: String(hostUserId ?? '') }, select: { id: true, userId: true } })
  if (!host) return { error: 'That person is not set up as a host yet.' }
  await prisma.$transaction([
    prisma.discoveryBlockedDate.deleteMany({ where: { hostId: host.id, day } }),
    prisma.auditLog.create({ data: { userId: g.session.user.id, action: 'UNBLOCK_DISCOVERY_DATE', entityType: 'DiscoveryHost', entityId: host.userId, details: JSON.stringify({ day }) } }),
  ])
  await notifyWaitingProspects()
  refresh()
  return { success: true }
}

// ---------- move an upcoming call (staff) ----------

export type MoveSlot = { startsAt: string; hosts: string[] }

/** Times this call can move to: the prospect's own booking rules (age range, hours, blocked days, 12 h notice). */
export async function slotsForMove(callId: string): Promise<{ slots: MoveSlot[] } | { error: string }> {
  const g = await requireAdmin()
  if (!g.session) return { error: g.error }
  const call = await prisma.discoveryCall.findUnique({ where: { id: String(callId ?? '') }, select: { id: true, status: true, startsAt: true, prospect: { select: { ageRange: true } } } })
  const now = new Date()
  if (!call || call.status !== 'BOOKED' || call.startsAt <= now) return { error: 'Only upcoming booked calls can be moved.' }
  const { slots, hosts } = await openSlotsWithBlocks(call.prospect.ageRange as AgeRangeValue | null, now, call.id)
  const names = new Map(hosts.map((h) => [h.userId, h.displayName]))
  return {
    slots: slots
      .filter((s) => s.startsAt.getTime() !== call.startsAt.getTime())
      .slice(0, 400)
      .map((s) => ({ startsAt: s.startsAt.toISOString(), hosts: s.hostIds.map((id) => names.get(id) ?? 'Host') })),
  }
}

const moveSchema = z.object({ startsAt: z.string().datetime() })

/**
 * Move an upcoming call to another open slot. Same checks as the prospect's own move in
 * bookDiscoveryCall (advisory lock, slot still open, keep the host when free) and the same emails.
 */
export async function moveDiscoveryCall(callId: string, input: z.input<typeof moveSchema>): Promise<Result> {
  const g = await requireAdmin()
  if (!g.session) return { error: g.error }
  const parsed = moveSchema.safeParse(input)
  if (!parsed.success) return { error: 'Pick a new time.' }
  const call = await prisma.discoveryCall.findUnique({ where: { id: String(callId ?? '') }, include: { prospect: true } })
  const now = new Date()
  if (!call || call.status !== 'BOOKED' || call.startsAt <= now) return { error: 'Only upcoming booked calls can be moved.' }
  const startsAt = new Date(parsed.data.startsAt)
  if (startsAt.getTime() === call.startsAt.getTime()) return { error: 'That is the current time. Pick a different one.' }
  const hosts = await eligibleHosts(call.prospect.ageRange as AgeRangeValue | null)
  if (hosts.length === 0) return { error: 'No active host covers this age range.' }
  const old = { startsAt: call.startsAt, hostId: call.hostId }
  let moved: { startsAt: Date; hostId: string | null; meetingUrl: string | null; timezone: string }
  try {
    moved = await prisma.$transaction(async (tx) => {
      await lockBookings(tx)
      const cur = await tx.discoveryCall.findUnique({ where: { id: call.id }, select: { status: true, startsAt: true } })
      if (!cur || cur.status !== 'BOOKED' || cur.startsAt.getTime() !== call.startsAt.getTime()) throw new Error('CHANGED')
      const [busy, blocked] = await Promise.all([busyBlocks(hosts.map((h) => h.userId), now, call.id, tx), blockedDaysByUser(hosts, now, tx)])
      const slot = generateSlots(hostsForSlots(hosts, blocked), busy, now).find((s) => s.startsAt.getTime() === startsAt.getTime())
      if (!slot) throw new Error('SLOT_TAKEN')
      const hostId = call.hostId && slot.hostIds.includes(call.hostId) ? call.hostId : pickHost(slot.hostIds, await upcomingCounts(slot.hostIds, now))
      const host = hosts.find((h) => h.userId === hostId)!
      const c = await tx.discoveryCall.update({
        where: { id: call.id },
        data: { hostId, startsAt, endsAt: new Date(startsAt.getTime() + CALL_MINUTES * 60_000), meetingUrl: host.meetingUrl, reminder24hSentAt: null, reminder1hSentAt: null, reminder3dSentAt: null, attendanceConfirmedAt: null, rescheduleCount: { increment: 1 }, calendarSequence: { increment: 1 } },
      })
      await tx.auditLog.create({ data: { userId: g.session.user.id, action: 'MOVE_DISCOVERY_CALL', entityType: 'DiscoveryCall', entityId: call.id, details: JSON.stringify({ from: old.startsAt.toISOString(), to: startsAt.toISOString(), hostId }) } })
      return c
    })
  } catch (e) {
    if (e instanceof Error && e.message === 'SLOT_TAKEN') return { error: 'That time is no longer open. Pick another.' }
    if (e instanceof Error && e.message === 'CHANGED') return { error: 'This call just changed. Reload the page.' }
    console.error('[GET-INVOLVED] staff move failed', e)
    return { error: 'Something went wrong. Please try again.' }
  }
  await afterStaffMoveEmails(call.prospect, moved, old)
  refresh()
  revalidatePath(`/admin/discovery-calls/${call.id}`)
  return { success: true }
}

// ---------- change the host of a booked call (Package B, admins only) ----------

export type HostChoice = { userId: string; name: string; fit: import('@/lib/get-involved/change-host').HostFit }

/** Hosts this call can move to, with how each fits the time (free, day off, outside times, busy, no link). */
export async function hostOptionsForCall(callId: string): Promise<{ options: HostChoice[]; currentHostId: string | null } | { error: string }> {
  const g = await requireAdmin()
  if (!g.session) return { error: g.error }
  if (!CHANGE_HOST_ON) return { error: PACKAGE_B_OFF_LINE }
  const r = await hostOptionsFor(String(callId ?? ''))
  if (!r) return { error: CHANGE_HOST_ERROR.GONE }
  return r
}

const changeHostSchema = z.object({ hostUserId: z.string().min(1).max(64), checked: z.boolean(), expectedHostId: z.string().max(64).nullable() })

export async function changeCallHost(callId: string, input: z.input<typeof changeHostSchema>): Promise<Result> {
  const g = await requireAdmin()
  if (!g.session) return { error: g.error }
  if (!CHANGE_HOST_ON) return { error: PACKAGE_B_OFF_LINE }
  const parsed = changeHostSchema.safeParse(input)
  if (!parsed.success) return { error: 'Pick a host.' }
  try {
    const r = await changeHost(String(callId ?? ''), parsed.data, g.session.user.id)
    if (!r.ok) return { error: CHANGE_HOST_ERROR[r.error] }
  } catch (e) {
    console.error('[GET-INVOLVED] change host failed', e)
    return { error: 'Something went wrong. Please try again.' }
  }
  refresh()
  revalidatePath(`/admin/discovery-calls/${callId}`)
  return { success: true }
}
