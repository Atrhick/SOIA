'use server'

/**
 * Release C: "We've talked" on an ambassador's page. Only that ambassador's own coach (in their coach view) or an
 * admin, never while viewing as someone, never while the coach is paused. For 17 and under the button says
 * "We've talked, with their parent included". The audit row records who pressed it.
 */
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { refuseIfPaused } from '@/lib/coach-path/paused'
import { isMinor } from '@/lib/messaging/guardians'
import { recordCoachTalked } from '@/lib/ambassador-checklist/server'
import { RELEASE_C_ON } from '@/lib/release-c-switch'

type Result = { ok: true } | { ok: false; error: string }

export async function markCoachTalked(ambassadorId: string): Promise<Result> {
  if (!RELEASE_C_ON) return { ok: false, error: 'This is switched off for now.' }
  const paused = await refuseIfPaused()
  if (paused) return { ok: false, error: paused }
  const id = z.string().min(1).max(64).safeParse(ambassadorId)
  if (!id.success) return { ok: false, error: 'Something went wrong. Please try again.' }
  const session = await auth()
  if (!session || (session.user.role !== 'COACH' && session.user.role !== 'ADMIN')) return { ok: false, error: 'Only their coach or an admin can do this.' }
  if (session.user.isImpersonating) return { ok: false, error: 'Switch back to your own account first.' }
  const a = await prisma.ambassador.findUnique({
    where: { id: id.data },
    select: { id: true, userId: true, coach: { select: { userId: true } }, dateOfBirth: true, parentUserId: true, parentFirstName: true, parentLastName: true, parentEmail: true, parentPhone: true },
  })
  if (!a) return { ok: false, error: 'Ambassador not found.' }
  if (session.user.role === 'COACH' && a.coach.userId !== session.user.id) return { ok: false, error: 'Only their coach or an admin can do this.' }
  try {
    await recordCoachTalked(a.id, session.user.id, isMinor({ ...a, userId: a.userId ?? '' }))
  } catch (e) {
    console.error('markCoachTalked failed', e)
    return { ok: false, error: 'Could not save that. Please try again.' }
  }
  revalidatePath(`/coach/ambassadors/${a.id}`)
  revalidatePath('/ambassador')
  revalidatePath('/ambassador/onboarding')
  return { ok: true }
}
