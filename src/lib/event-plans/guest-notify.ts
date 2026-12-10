// Server-side only (not 'use server').
//
// Event plans Phase 3: sending guest emails (suppression respected, replies to the event lead) and the one
// in-app notice per plan per day about under-18 guests whose consent was declined or expired. Staff never get
// guest emails (SPEC P3-4). Every function swallows its own errors: an email must never undo the change.
import type { Prisma } from '@prisma/client'
import { prisma, withPushTag } from '@/lib/prisma'
import { sendEmail } from '@/lib/email'
import { primeEmailFooter } from '@/lib/get-involved/emails/footer-settings'
import { planPathFor } from './notify'
import { minorIdsAmong } from './safeguarding-server'
import { isGuestTeam, lapsedNoticeKey, planPromotionEmails, removeLapsedItem } from './guests'
import { placeTokenFor, releaseDayKey } from './guest-consent'
import { emailEventFor, suppressedAmong, type EmailEvent, type PromotedGuest } from './guests-server'
import { consentLink, firstOf, namesList, placeLink, placeOpenedEmail, placeCancelledEmail, signupLink, type Mail } from './guest-emails'

/** Sends unless the address is suppressed. True when handed to the provider. */
export async function sendGuestMail(to: string | null | undefined, mail: Mail, replyTo: string | null): Promise<boolean> {
  const addr = (to ?? '').trim().toLowerCase()
  if (!addr) return false
  try {
    if ((await suppressedAmong([addr])).size) return false
    await primeEmailFooter()
    const r = await sendEmail({ to: addr, subject: mail.subject, html: mail.html, replyTo: replyTo ?? undefined })
    return r.sent
  } catch (error) {
    console.error('[GUESTS] email failed', error)
    return false
  }
}

/** Where a guest's emails go: their own address, or the parent's for an under-18 (never the child's). */
export function guestMailbox(g: { isMinor: boolean; email: string | null; parentEmail: string | null; parentName: string | null; firstName: string }): { to: string | null; first: string } {
  if (g.isMinor) return { to: g.parentEmail, first: firstOf(g.parentName) }
  return { to: g.email, first: g.firstName }
}

/**
 * G7 after a promotion (after the transaction committed). Sign-up groups move up together (M3), so the emails
 * are planned per group by planPromotionEmails (guests.ts, tested): an adult with their own children gets one
 * email holding the confirm link for all of them; every other consent group one email to its parent, naming
 * every child (and the adult who signed them up, when that wasn't the parent); anyone else the plain email.
 */
export async function sendPromotionEmails(planId: string, promoted: PromotedGuest[]): Promise<void> {
  if (!promoted.length) return
  try {
    const ev = await emailEventFor(planId)
    if (!ev) return
    const rows = await prisma.eventGuest.findMany({ where: { id: { in: promoted.map((p) => p.id) } }, orderBy: { createdAt: 'asc' } })
    const byId = new Map(rows.map((r) => [r.id, r]))
    const bookerIds = Array.from(new Set(rows.map((r) => r.bookedById).filter((x): x is string => !!x)))
    const bookers = new Map(
      (bookerIds.length ? await prisma.eventGuest.findMany({ where: { id: { in: bookerIds } }, select: { id: true, firstName: true, lastName: true, email: true } }) : []).map((b) => [b.id, b])
    )
    const plan = planPromotionEmails(rows, new Map(promoted.map((p) => [p.id, p.consentToken])), bookers)
    const releaseOf = (id: string) => {
      const at = byId.get(id)?.consentRequestedAt ?? new Date()
      return releaseDayKey({ requestedAt: at, eventDay: ev.eventDay, zone: ev.zone })
    }
    for (const m of plan) {
      const g = byId.get(m.guestId)
      if (!g) continue
      const placeUrl = placeLink(placeTokenFor(g))
      if (m.kind === 'ADULT') {
        const children = m.children ? { childFirsts: m.children.firstNames, consentUrl: consentLink(m.children.token), releaseDay: releaseOf(m.children.ids[0]) } : null
        await sendGuestMail(g.email, placeOpenedEmail({ first: g.firstName, event: ev, placeUrl, minor: null, children }), ev.replyTo)
      } else if (m.kind === 'PARENT') {
        const minor = { childFirst: namesList(m.firstNames), count: m.ids.length, consentUrl: consentLink(m.token), releaseDay: releaseOf(m.guestId), bookedBy: m.bookedBy }
        await sendGuestMail(g.parentEmail, placeOpenedEmail({ first: firstOf(g.parentName), event: ev, placeUrl, minor }), ev.replyTo)
      } else {
        const box = guestMailbox(g)
        await sendGuestMail(box.to, placeOpenedEmail({ first: box.first, event: ev, placeUrl, minor: null }), ev.replyTo)
      }
    }
  } catch (error) {
    console.error('[GUESTS] promotion emails failed', error)
  }
}

/** G8 when staff remove someone. */
export async function sendCancelledByStaffEmail(guestId: string, ev: EmailEvent | null, alsoChildren: string[] = []): Promise<void> {
  try {
    const event = ev
    if (!event) return
    const g = await prisma.eventGuest.findUnique({ where: { id: guestId } })
    if (!g) return
    const box = guestMailbox(g)
    await sendGuestMail(box.to, placeCancelledEmail({ first: box.first, childFirst: g.isMinor ? g.firstName : null, event, alsoChildren: g.isMinor ? [] : alsoChildren }), event.replyTo)
  } catch (error) {
    console.error('[GUESTS] cancel email failed', error)
  }
}

export { signupLink }

export const LAPSED_NOTICE_TITLE = 'Under-18 guests to follow up'

/**
 * One in-app notice per under-18 per plan-zone day to the guest-team leads and the safeguarding lead: "<Event>:
 * parent consent not given for Jordan (declined)". The notice's entityId is the guest id, so a staff erase of
 * that one guest (eraseGuestNotices with planWide: false) takes it too (QA N7).
 *
 * Race-safe like the desk's consent notice (QA N7): AdminNotification has no column for a unique key, so each
 * notice is written in its own transaction under pg_advisory_xact_lock(hashtext('guest-lapsed-<guestId>-<day>')),
 * then findFirst-then-create: two runs at once queue on the lock and the second finds the first one's notice.
 */
export async function noticeConsentLapsed(planId: string, children: { id: string; firstName: string }[], why: 'declined' | 'expired'): Promise<void> {
  if (!children.length) return
  try {
    const plan = await prisma.eventPlan.findUnique({
      where: { id: planId },
      select: { safeguardingLeadId: true, timeZone: true, event: { select: { name: true } }, teams: { select: { name: true, handlesGuests: true, leadId: true } } },
    })
    if (!plan) return
    const ids = Array.from(new Set([...(plan.safeguardingLeadId ? [plan.safeguardingLeadId] : []), ...plan.teams.filter((t) => isGuestTeam(t)).map((t) => t.leadId)]))
    const minors = await minorIdsAmong(ids)
    const users = await prisma.user.findMany({ where: { id: { in: ids.filter((id) => !minors.has(id)) } }, select: { id: true, role: true, extraRoles: true } })
    const zone = plan.timeZone || 'America/Chicago'
    const now = new Date()
    const seen = new Set<string>()
    for (const child of children) {
      if (seen.has(child.id)) continue
      seen.add(child.id)
      const { key, dayStart } = lapsedNoticeKey(child.id, zone, now)
      for (const u of users) {
        const data = {
          userId: u.id,
          type: 'TASK' as const,
          title: LAPSED_NOTICE_TITLE,
          message: `${plan.event.name}: parent consent not given for ${child.firstName} (${why})`,
          entityType: 'EventPlanGuests',
          entityId: child.id,
          actionUrl: `${planPathFor(u, planId)}/guests`,
        }
        await withPushTag(key, () =>
          prisma.$transaction(async (tx) => {
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${key}-${u.id}`}))`
            const existing = await tx.adminNotification.findFirst({
              where: { userId: u.id, type: 'TASK', entityType: 'EventPlanGuests', entityId: child.id, title: LAPSED_NOTICE_TITLE, createdAt: { gte: dayStart } },
              select: { id: true },
            })
            if (existing) return
            await tx.adminNotification.create({ data })
          })
        )
      }
    }
  } catch (error) {
    console.error('[GUESTS] consent notice failed', error)
  }
}

/**
 * S7b: deletes the in-app notices that name a plan's guests, for the 180-day erase (and a staff erase, with
 * `planWide: false`, only the notices about those guests). Found by what they point at, since the push "key"
 * (e.g. desk-consent-<guestId>-<day>) isn't stored: notices about one guest carry entityId = the guest id; the
 * daily consent notice carries entityType EventPlanGuests + the plan id; both link to the plan's Guests tab or desk.
 */
export async function eraseGuestNotices(planId: string, guestIds: string[], opts: { planWide?: boolean } = {}): Promise<number> {
  const planWide = opts.planWide !== false
  const or: Prisma.AdminNotificationWhereInput[] = []
  if (guestIds.length) or.push({ entityId: { in: guestIds } })
  if (planWide) {
    or.push(
      { entityType: 'EventPlanGuests', entityId: planId },
      { actionUrl: { endsWith: `/plans/${planId}/guests` } },
      { actionUrl: { contains: `/plans/${planId}/guests?` } },
      { actionUrl: { startsWith: `/desk/${planId}` } }
    )
  }
  if (!or.length) return 0
  const r = await prisma.adminNotification.deleteMany({ where: { OR: or } })
  return r.count
}

/**
 * QA N7, for a staff erase of one guest: notices written before the per-guest notice (one per plan per day,
 * entityId = the plan, "<Event>: parent consent not given for Kit (expired), Sam (declined)") lose that guest's
 * entry, and go when nobody else is named in them.
 */
export async function scrubLegacyLapsedNotices(planId: string, firstName: string): Promise<number> {
  const rows = await prisma.adminNotification.findMany({
    where: { entityType: 'EventPlanGuests', entityId: planId, message: { contains: `${firstName} (` } },
    select: { id: true, message: true },
  })
  let changed = 0
  for (const n of rows) {
    const next = removeLapsedItem(n.message, firstName)
    if (next === n.message) continue
    if (next === null) await prisma.adminNotification.deleteMany({ where: { id: n.id } })
    else await prisma.adminNotification.update({ where: { id: n.id }, data: { message: next } })
    changed++
  }
  return changed
}
