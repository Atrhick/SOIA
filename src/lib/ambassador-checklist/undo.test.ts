import { describe, expect, it, vi } from 'vitest'

/**
 * The undo (RELEASE_C_ON = false): nothing in Release C touches the database or tells anyone, so the old five steps
 * look exactly as before, and nobody already made Active is moved back (nothing here ever writes a status then).
 * The menu goes back to counting the active required tasks, as before.
 */
const calls = vi.hoisted(() => [] as string[])
vi.mock('@/lib/release-c-switch', () => ({ RELEASE_C_ON: false }))
vi.mock('@/lib/prisma', () => {
  const model = (name: string) => new Proxy({}, { get: (_t, op: string) => vi.fn(async () => { calls.push(`${name}.${op}`); return op === 'count' ? 5 : null }) })
  const db = new Proxy({}, { get: (_t, name: string) => model(name) })
  return { default: db, prisma: db }
})
vi.mock('@/lib/email', () => ({ sendEmail: vi.fn(async () => { calls.push('email'); return { sent: true } }) }))
vi.mock('@/lib/push', () => ({ sendPushToUser: vi.fn(async () => { calls.push('push'); return 0 }) }))

describe('undo: Release C switched off', () => {
  it('no hook, cron run, coach notice or display read touches the database', async () => {
    const s = await import('./server')
    await s.saveChecklist('a1')
    await s.coachAssigned('a1', { coachChanged: true })
    await s.afterDirectMessage('c1')
    await s.afterAttendance('a1', 'PRESENT')
    await s.afterLessonComplete('u1')
    expect(await s.runAmbassadorChecklist()).toEqual({ checked: 0, alerts: 0 })
    expect((await s.checklistViews(['a1'])).size).toBe(0)
    expect(calls).toEqual([])
  })
  it('the menu counts the old active required steps again', async () => {
    const { ambassadorOnboardingDone } = await import('@/lib/onboarding/ambassador')
    calls.length = 0
    expect(await ambassadorOnboardingDone('a1')).toBe(true)
    expect(calls.sort()).toEqual(['ambassadorOnboardingProgress.count', 'ambassadorOnboardingTask.count'])
  })
  it('the action refuses', async () => {
    vi.doMock('@/lib/auth', () => ({ auth: vi.fn() }))
    vi.doMock('next/cache', () => ({ revalidatePath: vi.fn() }))
    const { markCoachTalked } = await import('@/lib/actions/ambassador-checklist')
    expect(await markCoachTalked('a1')).toEqual({ ok: false, error: 'This is switched off for now.' })
  })
})
