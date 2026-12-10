// Server-side only (not 'use server').
//
// Event plans Phase 3: the guest jobs, run from /api/cron/discovery-reminders (one line there, same CRON_SECRET).
// - G5 consent reminders on day 3 and day 10 while still PENDING;
// - expiry: PENDING past its release time -> EXPIRED + CANCELLED ("Consent expired"), G6 once, the waiting list
//   moves up (G7), and the guest-team leads and safeguarding lead get the daily notice;
// - 180 days after the event day, guest names, emails and phones are erased (counts and check-in times stay),
//   with the in-app notices that name them and the upload file names. This part runs whether or not
//   EVENT_PLANNING is on: personal data must go on time even if the feature is switched off (S7a).
// Every claim is a conditional updateMany, so two runs at once never send twice. With the flag off only the
// erase runs (no reminders, no releases).
import { prisma } from '@/lib/prisma'
import { eventPlanningOn } from './server'
import { planZone } from './dates'
import { CANCEL_REASON, ERASED_FIRST, ERASED_LAST, GUEST_ERASE_AFTER_DAYS } from './guests'
import { consentExpiryDue, consentReminderDue, consentTokenFor, hashToken, releaseDayKey } from './guest-consent'
import { bumpGuestSeq, eventWhen, promoteWaitlist, promotedWithTokens } from './guests-server'
import { consentExpiredEmail, consentLink, consentReminderEmail, firstOf, signupLink } from './guest-emails'
import { eraseGuestNotices, noticeConsentLapsed, sendGuestMail, sendPromotionEmails } from './guest-notify'

const DAY_MS = 86_400_000

export type GuestJobResult = { reminded: number; expired: number; promoted: number; erasedPlans: number; erasedNotices: number }

export async function runGuestJobs(now: Date = new Date()): Promise<GuestJobResult> {
  const result: GuestJobResult = { reminded: 0, expired: 0, promoted: 0, erasedPlans: 0, erasedNotices: 0 }
  // Reminders and releases only while the feature is on; the erase always runs (S7a).
  if (await eventPlanningOn()) await runConsentJobs(now, result)
  await runEraseJob(now, result)
  return result
}

async function runConsentJobs(now: Date, result: GuestJobResult): Promise<void> {
  // ---- Pending consent: reminders and expiry
  const pending = await prisma.eventGuest.findMany({
    where: { status: 'REGISTERED', consent: 'PENDING', consentRequestedAt: { not: null }, plan: { archivedAt: null } },
    include: {
      plan: { select: { id: true, timeZone: true, signupSlug: true, guestPriceNote: true, eventLeadId: true, event: { select: { name: true, startDate: true, location: true } } } },
    },
    take: 500,
    orderBy: { consentRequestedAt: 'asc' },
  })
  const leadEmails = new Map<string, string | null>()
  async function replyTo(userId: string) {
    if (!leadEmails.has(userId)) leadEmails.set(userId, (await prisma.user.findUnique({ where: { id: userId }, select: { email: true } }))?.email ?? null)
    return leadEmails.get(userId) ?? null
  }

  for (const g of pending) {
    const zone = planZone(g.plan)
    const when = eventWhen(g.plan.event.startDate, zone)
    const ctx = { now, eventDay: when.eventDay, zone }
    const event = { eventName: g.plan.event.name, whenText: when.whenText, location: g.plan.event.location, priceNote: g.plan.guestPriceNote, eventDay: when.eventDay }
    const requestedAt = g.consentRequestedAt as Date
    try {
      if (consentExpiryDue(g, ctx)) {
        let promoted: string[] = []
        const claimed = await prisma.$transaction(async (tx) => {
          const seq = await bumpGuestSeq(tx, g.planId)
          const r = await tx.eventGuest.updateMany({
            where: { id: g.id, status: 'REGISTERED', consent: 'PENDING', consentRequestedAt: requestedAt },
            data: { consent: 'EXPIRED', status: 'CANCELLED', cancelledAt: now, cancelledReason: CANCEL_REASON.EXPIRED, consentTokenHash: null, dedupeKey: null, changeSeq: seq },
          })
          if (!r.count) return false
          promoted = await promoteWaitlist(tx, g.planId)
          await tx.auditLog.create({ data: { userId: null, action: 'GUEST_CONSENT_EXPIRED', entityType: 'EventGuest', entityId: g.id, details: JSON.stringify({ planId: g.planId }) } })
          return true
        })
        if (!claimed) continue
        result.expired++
        result.promoted += promoted.length
        await sendGuestMail(
          g.parentEmail,
          consentExpiredEmail({ parentFirst: firstOf(g.parentName), childFirst: g.firstName, event, signupUrl: g.plan.signupSlug ? signupLink(g.plan.signupSlug) : null }),
          await replyTo(g.plan.eventLeadId)
        )
        await noticeConsentLapsed(g.planId, [{ id: g.id, firstName: g.firstName }], 'expired')
        await sendPromotionEmails(g.planId, promotedWithTokens(promoted))
        continue
      }
      const due = consentReminderDue(g, ctx)
      if (!due) continue
      // The link in the reminder is the one already sent (same request), so it only goes to a guest whose own
      // link it is; a child signed up with siblings is covered by the sibling holding the shared link.
      const token = consentTokenFor({ id: g.id, consentRequestCount: g.consentRequestCount, consentRequestedAt: requestedAt })
      if (!g.consentTokenHash || g.consentTokenHash !== hashToken(token)) continue
      const claim = await prisma.eventGuest.updateMany({
        where: { id: g.id, consent: 'PENDING', consentRequestedAt: requestedAt, consentRemindedAt: g.consentRemindedAt },
        data: { consentRemindedAt: now },
      })
      if (!claim.count) continue
      result.reminded++
      await sendGuestMail(
        g.parentEmail,
        consentReminderEmail({
          parentFirst: firstOf(g.parentName),
          childFirst: g.firstName,
          event,
          consentUrl: consentLink(token),
          releaseDay: releaseDayKey({ requestedAt, eventDay: when.eventDay, zone }),
        }),
        await replyTo(g.plan.eventLeadId)
      )
    } catch (error) {
      console.error('[GUESTS] consent job failed for one guest', error)
    }
  }

}

/**
 * 180 days after the event: erase guest names, emails and phones (P3-13 Q3), the desk notes, the upload file
 * names, and the in-app notices that name a guest (S7b; e.g. "Finn (under 18) was not checked in ..." and
 * "parent consent not given for ..."). The debrief text is left alone.
 */
async function runEraseJob(now: Date, result: GuestJobResult): Promise<void> {
  const cutoff = new Date(now.getTime() - (GUEST_ERASE_AFTER_DAYS + 1) * DAY_MS)
  const old = await prisma.eventPlan.findMany({
    where: {
      event: { startDate: { lt: cutoff } },
      OR: [{ guests: { some: { NOT: { lastName: ERASED_LAST } } } }, { guestImports: { some: { NOT: { fileName: '' } } } }],
    },
    select: { id: true },
    take: 50,
  })
  for (const p of old) {
    try {
      const r = await prisma.eventGuest.updateMany({
        where: { planId: p.id, NOT: { lastName: ERASED_LAST } },
        data: {
          firstName: ERASED_FIRST, lastName: ERASED_LAST, email: null, phone: null, needs: null, parentName: null, parentEmail: null, parentPhone: null,
          parentRelationship: null, consentSignature: null, pickupName: null, pickupPhone: null, dedupeKey: null, consentTokenHash: null,
          manageTokenHash: null, cancelledReason: null,
        },
      })
      await prisma.guestDeskEvent.updateMany({ where: { planId: p.id, note: { not: null } }, data: { note: null } })
      await prisma.guestImportBatch.updateMany({ where: { planId: p.id, NOT: { fileName: '' } }, data: { fileName: '' } })
      const ids = (await prisma.eventGuest.findMany({ where: { planId: p.id }, select: { id: true } })).map((g) => g.id)
      const notices = await eraseGuestNotices(p.id, ids)
      result.erasedNotices += notices
      if (r.count || notices) {
        result.erasedPlans++
        await prisma.auditLog.create({ data: { userId: null, action: 'GUEST_DETAILS_ERASED', entityType: 'EventPlan', entityId: p.id, details: JSON.stringify({ guests: r.count, notices, afterDays: GUEST_ERASE_AFTER_DAYS }) } })
      }
    } catch (error) {
      console.error('[GUESTS] erase job failed for one plan', error)
    }
  }
}
