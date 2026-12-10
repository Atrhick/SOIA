'use server'

// Event plans Phase 3: the one Check-in desk action that is not a queued op (it needs a network anyway).
// "Add them anyway" (SPEC P3-7): a FULL viewer lets in a guest on the waiting list or cancelled, over the place
// limit. Check-ins themselves go through the sync route (/api/event-plans/[planId]/desk/sync), not actions.
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { deskGate } from '@/lib/event-plans/desk-server'
import { bumpGuestSeq, lockPlanGuests } from '@/lib/event-plans/guests-server'
import type { ActionResult } from '@/lib/event-plans/types'

const input = z.object({ planId: z.string().min(1).max(64), guestId: z.string().min(1).max(64) })

export async function deskAddAnyway(planId: string, guestId: string): Promise<ActionResult> {
  const parsed = input.safeParse({ planId, guestId })
  if (!parsed.success) return { ok: false, error: 'That guest is no longer on the list.' }
  const gate = await deskGate(parsed.data.planId)
  if (gate.kind !== 'ok') return { ok: false, error: 'The check-in desk isn’t available for this event.' }
  const { ctx } = gate
  if (ctx.access !== 'FULL') return { ok: false, error: 'Only a Registration lead or the event lead can add someone who isn’t on the list.' }
  if (ctx.purge) return { ok: false, error: 'The guest list for this event has closed.' }

  const changed = await prisma.$transaction(async (tx) => {
    await lockPlanGuests(tx, ctx.plan.id)
    const g = await tx.eventGuest.findFirst({ where: { id: parsed.data.guestId, planId: ctx.plan.id }, select: { id: true, status: true } })
    if (!g || g.status === 'REGISTERED') return g ? 'same' : null
    const seq = await bumpGuestSeq(tx, ctx.plan.id)
    await tx.eventGuest.update({
      where: { id: g.id },
      data: { status: 'REGISTERED', promotedAt: new Date(), cancelledAt: null, cancelledReason: null, changeSeq: seq },
    })
    return g.status
  })
  if (!changed) return { ok: false, error: 'That guest is no longer on the list.' }
  if (changed !== 'same') {
    await prisma.auditLog.create({
      data: {
        userId: ctx.viewer.userId,
        action: 'GUEST_ADDED_AT_DESK',
        entityType: 'EventGuest',
        entityId: parsed.data.guestId,
        details: JSON.stringify({ planId: ctx.plan.id, from: changed, overLimit: true }),
      },
    })
    for (const r of ['admin', 'coach', 'ambassador']) revalidatePath(`/${r}/plans/${ctx.plan.id}`, 'layout')
  }
  return { ok: true }
}
