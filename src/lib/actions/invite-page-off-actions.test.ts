import { describe, expect, it, vi } from 'vitest'
// Pause (Release 3) is tested in pause-policy.test.ts and collaboration-minor.test.ts; nobody here is paused.
vi.mock('@/lib/coach-path/paused', () => ({ refuseIfPaused: async () => null, pausedRefusalFor: async () => null }))

// Release B, QA round 1: a teen whose invite page is off can't reach any outreach write by hand.
const { db } = vi.hoisted(() => {
  const any = () => vi.fn(async () => ({ count: 1 }))
  const db: Record<string, unknown> = {
    user: { update: any(), findUnique: vi.fn(async () => ({ invitePageOffAt: new Date() })) },
    outreachShare: { updateMany: any(), create: any(), count: vi.fn(async () => 0), findFirst: vi.fn(async () => null) },
    prospect: { create: any(), findFirst: vi.fn(async () => null) },
  }
  db.$transaction = async (fn: (tx: unknown) => unknown) => fn(db)
  return { db }
})
vi.mock('@/lib/prisma', () => ({ prisma: db, default: db }))
vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => ({ user: { id: 'teen1', role: 'AMBASSADOR' } })) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/headers', () => ({ headers: vi.fn(async () => new Map()) }))
vi.mock('@/lib/email', () => ({ sendEmail: vi.fn(async () => ({ sent: true })) }))
vi.mock('@/lib/push', () => ({ sendPushToUser: vi.fn() }))

import { addPersonAsInviter } from './get-involved'
import { removeInvitePhoto, saveInvitePhoto, saveInviteProfile } from './invite-profile'
import { markClosed, markFormFollowUpDone, markNudged, recordShare, setShareOutcome } from './outreach-share'
import { undoFormFollowUpDone, undoShareOutcome } from './follow-up-undo'

const OFF = /invite page is turned off/

describe('invite page off: outreach writes are refused on the server', () => {
  it('addPersonAsInviter refuses before reading the form, and creates no prospect', async () => {
    const fd = new FormData()
    for (const [k, v] of Object.entries({ firstName: 'Friend', lastName: 'Handmade', email: 'friend@example.com', ageRange: 'AGE_18_24', phone: '+1 555 0100' })) fd.set(k, v)
    expect(await addPersonAsInviter(fd)).toEqual({ error: expect.stringMatching(OFF) })
    expect((db.prospect as { create: ReturnType<typeof vi.fn> }).create).not.toHaveBeenCalled()
  })
  it('share kit and follow-ups refuse', async () => {
    for (const r of [
      await recordShare({ kind: 'FIRST', channel: 'TEXT', firstName: 'Sam' }),
      await markNudged({ id: 's1' }),
      await markClosed({ id: 's1' }),
      await setShareOutcome({ id: 's1', outcome: 'YES' }),
      await markFormFollowUpDone({ prospectId: 'p1' }),
      await undoShareOutcome({ id: 's1' }),
      await undoFormFollowUpDone({ id: 's1' }),
    ]) expect(r).toEqual({ ok: false, error: expect.stringMatching(OFF) })
  })
  it('invite profile saves refuse; removing the photo is still allowed', async () => {
    expect(await saveInviteProfile({ why: 'hi', programId: '' })).toEqual({ ok: false, error: expect.stringMatching(OFF) })
    expect(await saveInvitePhoto('data:image/jpeg;base64,AAAA')).toEqual({ ok: false, error: expect.stringMatching(OFF) })
    const update = (db.user as { update: ReturnType<typeof vi.fn> }).update
    update.mockClear()
    expect(await removeInvitePhoto()).toEqual({ ok: true })
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ data: { invitePhoto: null } }))
  })
})
