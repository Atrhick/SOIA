'use server'

/**
 * Practice nights (Package B). Admins (not while viewing as someone) make, change and cancel nights, swap the host,
 * add and remove coaches, and record results any time. The host marks Done / Second try for their night's coaches.
 * An invited coach can say "I can't make it". Rules in src/lib/coach-path/practice-nights.ts.
 */
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { auth } from '@/lib/auth'
import { refuseIfPaused } from '@/lib/coach-path/paused'
import { zonedInstant } from '@/lib/event-plans/dates'
import { ADMIN_PAGE, COACH_PAGE, HOST_PAGE, PracticeError, addCoaches, cancelNight, cantMakeIt, createNight, markResult, removeCoach, updateNight } from '@/lib/coach-path/practice-nights-server'
import { PACKAGE_B_OFF_LINE, PRACTICE_NIGHTS_ON } from '@/lib/package-b-switch'

type Result = { ok: true; message: string } | { ok: false; error: string }

async function admin(): Promise<{ id: string } | { error: string }> {
  if (!PRACTICE_NIGHTS_ON) return { error: PACKAGE_B_OFF_LINE }
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN') return { error: 'Only admins can set up practice nights.' }
  if (session.user.isImpersonating) return { error: 'Switch back to your own account first.' }
  return { id: session.user.id }
}

function refresh() {
  for (const p of [ADMIN_PAGE, HOST_PAGE, COACH_PAGE, '/coach', '/admin', '/admin/coach-path']) revalidatePath(p)
}

async function run(fn: () => Promise<string>): Promise<Result> {
  try {
    const message = await fn()
    refresh()
    return { ok: true, message }
  } catch (e) {
    if (e instanceof PracticeError) return { ok: false, error: e.message }
    console.error('[PRACTICE] action failed', e)
    return { ok: false, error: 'Something went wrong. Please try again.' }
  }
}

const zone = z.string().max(64).refine((t) => { try { new Intl.DateTimeFormat('en-US', { timeZone: t }); return true } catch { return false } }, 'Unknown time zone')
const nightSchema = z.object({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date'),
  time: z.string().regex(/^\d{2}:\d{2}$/, 'Pick a time'),
  minutes: z.number().int().min(30).max(240),
  timeZone: zone,
  place: z.string().trim().min(3, 'Add a meeting link or a place').max(300),
  hostUserId: z.string().min(1, 'Pick a host').max(64),
})
const toInput = (d: z.infer<typeof nightSchema>) => ({ startsAt: zonedInstant(d.day, d.time, d.timeZone), minutes: d.minutes, timeZone: d.timeZone, place: d.place, hostUserId: d.hostUserId })
const ids = z.array(z.string().min(1).max(64)).max(50)
const firstIssue = (e: z.ZodError) => e.issues[0]?.message ?? 'Check the form.'

export async function createPracticeNight(input: unknown, coachUserIds: unknown = []): Promise<Result> {
  const me = await admin(); if ('error' in me) return { ok: false, error: me.error }
  const p = nightSchema.safeParse(input); if (!p.success) return { ok: false, error: firstIssue(p.error) }
  const c = ids.safeParse(coachUserIds); if (!c.success) return { ok: false, error: 'Check the coaches.' }
  return run(async () => { await createNight(toInput(p.data), c.data, me.id); return 'Practice night saved. The host and the coaches have been told.' })
}

export async function updatePracticeNight(nightId: unknown, input: unknown): Promise<Result> {
  const me = await admin(); if ('error' in me) return { ok: false, error: me.error }
  const p = nightSchema.safeParse(input); if (!p.success) return { ok: false, error: firstIssue(p.error) }
  return run(async () => { await updateNight(String(nightId ?? ''), toInput(p.data), me.id); return 'Saved. Everyone on it has been told.' })
}

export async function addCoachesToNight(nightId: unknown, coachUserIds: unknown): Promise<Result> {
  const me = await admin(); if ('error' in me) return { ok: false, error: me.error }
  const c = ids.min(1, 'Pick a coach').safeParse(coachUserIds); if (!c.success) return { ok: false, error: firstIssue(c.error) }
  return run(async () => {
    const r = await addCoaches(String(nightId ?? ''), c.data, me.id)
    return r.moved.length ? `Added. ${r.moved.length} moved from another night (one email each).` : r.added.length ? 'Added. They’ve been told.' : 'They’re already on this night.'
  })
}

export async function removeCoachFromNight(nightId: unknown, coachUserId: unknown): Promise<Result> {
  const me = await admin(); if ('error' in me) return { ok: false, error: me.error }
  return run(async () => { await removeCoach(String(nightId ?? ''), String(coachUserId ?? ''), me.id); return 'Taken off. They’re back on the waiting list.' })
}

export async function cancelPracticeNight(nightId: unknown): Promise<Result> {
  const me = await admin(); if ('error' in me) return { ok: false, error: me.error }
  return run(async () => { const r = await cancelNight(String(nightId ?? ''), me.id); return r.told ? 'Cancelled. The host and the coaches have been told.' : 'Cancelled. It had already ended, so nobody was told.' })
}

/** Host (Ready coach or admin) or an admin: Done / Second try for one coach. */
export async function markPracticeResult(inviteId: unknown, result: unknown): Promise<Result> {
  if (!PRACTICE_NIGHTS_ON) return { ok: false, error: PACKAGE_B_OFF_LINE }
  const session = await auth()
  if (!session || (session.user.role !== 'ADMIN' && session.user.role !== 'COACH')) return { ok: false, error: 'Unauthorized' }
  if (session.user.isImpersonating) return { ok: false, error: 'Switch back to your own account first.' }
  const paused = await refuseIfPaused(); if (paused) return { ok: false, error: paused }
  const r = z.enum(['DONE', 'SECOND_TRY']).safeParse(result)
  if (!r.success) return { ok: false, error: 'Pick Done or Second try.' }
  return run(async () => {
    const out = await markResult(String(inviteId ?? ''), r.data, { userId: session.user.id, isAdmin: session.user.role === 'ADMIN' })
    const first = out.coachName.split(' ')[0]
    if (out.changed) return `Changed to ${r.data === 'DONE' ? 'Done' : 'Second try'} for ${first}.`
    if (r.data === 'SECOND_TRY') return `Saved. ${first} will be invited to another night.`
    return out.readyChange === 'GAINED' ? `Box 3 done for ${first}! They’re now Ready.` : `Box 3 done for ${first}!`
  })
}

/** The invited coach: "I can't make it". Allowed while paused (it only tells the team). */
export async function cantMakePracticeNight(nightId: unknown): Promise<Result> {
  if (!PRACTICE_NIGHTS_ON) return { ok: false, error: PACKAGE_B_OFF_LINE }
  const session = await auth()
  if (!session || session.user.role !== 'COACH') return { ok: false, error: 'Unauthorized' }
  if (session.user.isImpersonating) return { ok: false, error: 'Switch back to your own account first.' }
  return run(async () => { await cantMakeIt(String(nightId ?? ''), session.user.id); return 'Thanks for telling us. We’ll invite you to another night.' })
}
