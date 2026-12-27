'use server'

/**
 * Coach path: staff record the steps (admins only, never while viewing as someone). Every change is
 * audit-logged and then refreshCoachReady decides Ready. The background check is status + date only.
 */
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { alertNotClear, refreshCoachReady } from '@/lib/coach-path/server'
import { overrideProblem, type CoachPathFacts } from '@/lib/coach-path/core'
import { COACH_PATH_FEATURE } from '@/lib/coach-path/coach-ready'
import { dropNotClearSecondAdult, failedLine } from '@/lib/groups/sync-server'

type Result = { ok: true; message: string } | { ok: false; error: string }

async function admin(): Promise<{ id: string } | { error: string }> {
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN') return { error: 'Only admins can record coach steps.' }
  if (session.user.isImpersonating) return { error: 'Switch back to your own account to record coach steps.' }
  return { id: session.user.id }
}

const coachIdSchema = z.string().trim().min(1).max(64)
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date').refine((s) => {
  const d = new Date(`${s}T12:00:00Z`)
  return !isNaN(d.getTime()) && d.getTime() <= Date.now() + 86400_000
}, 'The date can’t be in the future')
const toDate = (s: string) => new Date(`${s}T12:00:00Z`)

async function ensureRow(coachId: string) {
  const coach = await prisma.coachProfile.findUnique({ where: { id: coachId }, select: { id: true } })
  if (!coach) return null
  return prisma.coachPath.upsert({ where: { coachId }, create: { coachId }, update: {} })
}

async function done(coachId: string, adminId: string, action: string, details: Record<string, unknown>, message: string): Promise<Result> {
  await prisma.auditLog.create({ data: { userId: adminId, action, entityType: 'CoachProfile', entityId: coachId, details: JSON.stringify(details) } })
  const change = await refreshCoachReady(coachId)
  revalidatePath(`/admin/coaches/${coachId}`)
  revalidatePath('/admin/coach-path')
  return { ok: true, message: change === 'GAINED' ? `${message} They are now Ready.` : change === 'LOST' ? `${message} They are no longer Ready.` : message }
}

/** Step 1: the call was kept (date), or clear it. */
export async function recordCallKept(coachId: unknown, input: unknown): Promise<Result> {
  const me = await admin(); if ('error' in me) return { ok: false, error: me.error }
  const id = coachIdSchema.safeParse(coachId)
  const p = z.object({ date: dateSchema.nullable() }).safeParse(input)
  if (!id.success || !p.success) return { ok: false, error: p.success ? 'Unknown coach.' : p.error.issues[0]?.message ?? 'Check the date.' }
  if (!(await ensureRow(id.data))) return { ok: false, error: 'Coach not found.' }
  await prisma.coachPath.update({ where: { coachId: id.data }, data: p.data.date ? { callKeptAt: toDate(p.data.date), callKeptById: me.id } : { callKeptAt: null, callKeptById: null } })
  return done(id.data, me.id, 'COACH_PATH_CALL', { date: p.data.date }, p.data.date ? 'Call recorded.' : 'Call cleared.')
}

/** Step 1: a reference was spoken to (who), or clear it. Names only; no notes. */
export async function recordReference(coachId: unknown, input: unknown): Promise<Result> {
  const me = await admin(); if ('error' in me) return { ok: false, error: me.error }
  const id = coachIdSchema.safeParse(coachId)
  const p = z.object({ slot: z.union([z.literal(1), z.literal(2)]), name: z.string().trim().max(120).nullable() }).safeParse(input)
  if (!id.success || !p.success) return { ok: false, error: 'Check the reference.' }
  const name = p.data.name?.trim() || null
  if (p.data.name !== null && !name) return { ok: false, error: 'Type the name of the person you spoke to.' }
  if (!(await ensureRow(id.data))) return { ok: false, error: 'Coach not found.' }
  const k = p.data.slot === 1 ? 'ref1' : 'ref2'
  await prisma.coachPath.update({ where: { coachId: id.data }, data: name ? { [`${k}Name`]: name, [`${k}At`]: new Date(), [`${k}ById`]: me.id } : { [`${k}Name`]: null, [`${k}At`]: null, [`${k}ById`]: null } })
  return done(id.data, me.id, 'COACH_PATH_REFERENCE', { slot: p.data.slot, recorded: !!name }, name ? `Reference ${p.data.slot} recorded.` : `Reference ${p.data.slot} cleared.`)
}

/** Step 1: background check status and the result date. Never the report. NOT_CLEAR alerts admins. */
export async function recordBackgroundCheck(coachId: unknown, input: unknown): Promise<Result> {
  const me = await admin(); if ('error' in me) return { ok: false, error: me.error }
  const id = coachIdSchema.safeParse(coachId)
  const p = z.object({ status: z.enum(['NOT_RECORDED', 'PENDING', 'CLEAR', 'NOT_CLEAR']), date: dateSchema.nullable() }).safeParse(input)
  if (!id.success || !p.success) return { ok: false, error: p.success ? 'Unknown coach.' : p.error.issues[0]?.message ?? 'Check the form.' }
  if ((p.data.status === 'CLEAR' || p.data.status === 'NOT_CLEAR') && !p.data.date) return { ok: false, error: 'Add the date of the result.' }
  const row = await ensureRow(id.data)
  if (!row) return { ok: false, error: 'Coach not found.' }
  const wasReady = !!row.readyAt
  await prisma.coachPath.update({
    where: { coachId: id.data },
    data: {
      bgStatus: p.data.status, bgDate: p.data.date ? toDate(p.data.date) : null, bgById: me.id, bgRecordedAt: new Date(),
      // A not-clear result also ends any override, so a later CLEAR never brings it back by itself.
      ...(p.data.status === 'NOT_CLEAR' ? { readyOverrideAt: null, readyOverrideById: null, readyOverrideReason: null } : {}),
    },
  })
  const r = await done(id.data, me.id, 'COACH_PATH_BACKGROUND', { status: p.data.status, date: p.data.date }, 'Background check saved.')
  if (p.data.status === 'NOT_CLEAR') {
    await alertNotClear(id.data, wasReady).catch((e) => console.error('[COACH-PATH] not-clear alert failed', e))
    // Second adult in anyone's group: out of the chat and future invites at once, admins told (the groups carry on).
    const c = await prisma.coachProfile.findUnique({ where: { id: id.data }, select: { userId: true, firstName: true, lastName: true } })
    if (c) {
      const drop = await dropNotClearSecondAdult(c.userId, `${c.firstName} ${c.lastName}`.trim()).catch((e) => {
        console.error('[COACH-PATH] second adult removal failed', e)
        return { removed: [] as string[], failed: ['their groups (we could not check which)'] }
      })
      // The admin who saved the check sees it too, not just "Background check saved."
      if (drop.failed.length && r.ok) return { ...r, message: `${r.message} ${failedLine(drop.failed)}` }
      if (drop.removed.length && r.ok) return { ...r, message: `${r.message} We took them out as second adult of: ${drop.removed.join(', ')}.` }
    }
  }
  return r
}

/** Step 3: practice night Done or Second try (or back to Not yet). */
export async function recordPracticeNight(coachId: unknown, input: unknown): Promise<Result> {
  const me = await admin(); if ('error' in me) return { ok: false, error: me.error }
  const id = coachIdSchema.safeParse(coachId)
  const p = z.object({ status: z.enum(['NOT_YET', 'DONE', 'SECOND_TRY']) }).safeParse(input)
  if (!id.success || !p.success) return { ok: false, error: 'Check the form.' }
  if (!(await ensureRow(id.data))) return { ok: false, error: 'Coach not found.' }
  await prisma.coachPath.update({
    where: { coachId: id.data },
    data: p.data.status === 'NOT_YET' ? { practiceStatus: 'NOT_YET', practiceAt: null, practiceById: null } : { practiceStatus: p.data.status, practiceAt: new Date(), practiceById: me.id },
  })
  return done(id.data, me.id, 'COACH_PATH_PRACTICE', { status: p.data.status }, 'Practice night saved.')
}

/** Admin override: Ready without the other steps. Refused without a CLEAR check; needs a reason. */
export async function setReadyOverride(coachId: unknown, input: unknown): Promise<Result> {
  const me = await admin(); if ('error' in me) return { ok: false, error: me.error }
  const id = coachIdSchema.safeParse(coachId)
  const p = z.object({ on: z.boolean(), reason: z.string().max(1000).default('') }).safeParse(input)
  if (!id.success || !p.success) return { ok: false, error: 'Check the form.' }
  const row = await ensureRow(id.data)
  if (!row) return { ok: false, error: 'Coach not found.' }
  if (p.data.on) {
    const problem = overrideProblem(row as unknown as CoachPathFacts, p.data.reason)
    if (problem) return { ok: false, error: problem }
    await prisma.coachPath.update({ where: { coachId: id.data }, data: { readyOverrideAt: new Date(), readyOverrideById: me.id, readyOverrideReason: p.data.reason.trim() } })
    return done(id.data, me.id, 'COACH_PATH_OVERRIDE_ON', { reason: p.data.reason.trim() }, 'Override saved.')
  }
  await prisma.coachPath.update({ where: { coachId: id.data }, data: { readyOverrideAt: null, readyOverrideById: null, readyOverrideReason: null } })
  return done(id.data, me.id, 'COACH_PATH_OVERRIDE_OFF', {}, 'Override removed.')
}

/**
 * Release 2: which LMS course is Coach Ready (FeatureConfig COACH_PATH, settings.courseId), or none. Choosing a
 * draft is fine: the coach's box stays "Coming soon" until the course is published for coaches with quiz questions.
 * Choosing never publishes or changes the course.
 */
export async function setCoachReadyCourse(courseId: unknown): Promise<Result> {
  const me = await admin(); if ('error' in me) return { ok: false, error: me.error.replace('record coach steps', 'change this') }
  const p = z.string().trim().max(64).nullable().safeParse(courseId === '' ? null : courseId)
  if (!p.success) return { ok: false, error: 'Pick a course.' }
  if (p.data) {
    const c = await prisma.lMSCourse.findUnique({ where: { id: p.data }, select: { id: true } })
    if (!c) return { ok: false, error: 'That course no longer exists.' }
  }
  const row = await prisma.featureConfig.findUnique({ where: { feature: COACH_PATH_FEATURE }, select: { settings: true } })
  const settings = { ...((row?.settings as Record<string, unknown> | null) ?? {}), courseId: p.data }
  await prisma.featureConfig.upsert({
    where: { feature: COACH_PATH_FEATURE },
    create: { feature: COACH_PATH_FEATURE, isEnabled: true, enabledForCoaches: true, enabledForAmbassadors: false, settings },
    update: { settings },
  })
  await prisma.auditLog.create({ data: { userId: me.id, action: 'COACH_PATH_COURSE_SET', entityType: 'FeatureConfig', entityId: COACH_PATH_FEATURE, details: JSON.stringify({ courseId: p.data }) } })
  revalidatePath('/admin/coach-path')
  revalidatePath('/coach/onboarding')
  return { ok: true, message: p.data ? 'Coach Ready course saved.' : 'Coach Ready course cleared.' }
}

/**
 * Pause a coach (Release 3): admins only, no finding needed, an optional staff-only note. While paused they count
 * as not Ready everywhere, host nothing and can't post or message in the collaboration area. Nothing is cancelled
 * or moved; admins get the list of calls and groups. Unpause puts everything back.
 */
export async function pauseCoach(coachId: unknown, input: unknown): Promise<Result> {
  const me = await admin(); if ('error' in me) return { ok: false, error: me.error }
  const id = coachIdSchema.safeParse(coachId)
  const p = z.object({ reason: z.string().trim().max(500).optional().default('') }).safeParse(input ?? {})
  if (!id.success || !p.success) return { ok: false, error: p.success ? 'Unknown coach.' : 'Keep the note under 500 characters.' }
  if (!(await ensureRow(id.data))) return { ok: false, error: 'Coach not found.' }
  const reason = p.data.reason || null
  const r = await prisma.coachPath.updateMany({ where: { coachId: id.data, pausedAt: null }, data: { pausedAt: new Date(), pausedById: me.id, pauseReason: reason } })
  if (!r.count) return { ok: false, error: 'They are already paused.' }
  await prisma.auditLog.create({ data: { userId: me.id, action: 'COACH_PAUSED', entityType: 'CoachProfile', entityId: id.data, details: JSON.stringify({ reason }) } })
  const { notifyPaused } = await import('@/lib/coach-path/pause-notify')
  await notifyPaused(id.data, reason)
  revalidatePath(`/admin/coaches/${id.data}`)
  revalidatePath('/admin/coach-path')
  return { ok: true, message: 'Paused. Nothing was cancelled or moved: the admin notice lists their calls and groups.' }
}

export async function unpauseCoach(coachId: unknown): Promise<Result> {
  const me = await admin(); if ('error' in me) return { ok: false, error: me.error }
  const id = coachIdSchema.safeParse(coachId)
  if (!id.success) return { ok: false, error: 'Unknown coach.' }
  const r = await prisma.coachPath.updateMany({ where: { coachId: id.data, pausedAt: { not: null } }, data: { pausedAt: null, pausedById: null, pauseReason: null } })
  if (!r.count) return { ok: false, error: 'They are not paused.' }
  await prisma.auditLog.create({ data: { userId: me.id, action: 'COACH_UNPAUSED', entityType: 'CoachProfile', entityId: id.data } })
  const { notifyUnpaused } = await import('@/lib/coach-path/pause-notify')
  await notifyUnpaused(id.data)
  revalidatePath(`/admin/coaches/${id.data}`)
  revalidatePath('/admin/coach-path')
  return { ok: true, message: 'Pause ended. Everything is back as it was.' }
}
