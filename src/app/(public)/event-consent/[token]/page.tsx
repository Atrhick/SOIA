import { NoBreak } from '@/components/ui/no-break'
import type { Metadata } from 'next'
import { prisma } from '@/lib/prisma'
import { eventPlanningOn } from '@/lib/event-plans/server'
import { planZone } from '@/lib/event-plans/dates'
import { TOKEN_RE, consentLinkState, hashToken, isLateRequest, releaseDayKey, releaseDayWords } from '@/lib/event-plans/guest-consent'
import { eventWhen } from '@/lib/event-plans/guests-server'
import { nbClock } from '@/lib/event-plans/guests'
import { ConsentThanks, GuestConsentForm } from '@/components/event-guests/consent-form'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Parent consent | NowTransformed', robots: { index: false } }

/**
 * QA B10. A link nobody's current hash matches: replaced by a newer link (a resend, a promotion, a staff resend),
 * or the details were removed (the row is deleted). The database keeps only the CURRENT link's hash and the
 * token is a one-way HMAC, so an old link can't be tied back to its guest without storing every old hash. So the
 * page says the likely thing generically, with no /event-place link (we can't build one without the guest, and
 * nothing here tells the holder of an old link anything about the guest or the place).
 */
function Gone() {
  return (
    <div className="mx-auto max-w-lg rounded-2xl border border-gray-200 bg-white p-8 text-center">
      <h1 className="text-2xl font-bold text-gray-900">This link is no longer valid</h1>
      <p className="mt-3 text-base text-gray-700">If a newer link was sent, use the latest email, or confirm from your place page (the link is in your emails from us). Reply to our email if you need help.</p>
    </div>
  )
}

/** The link IS the current one, but the place was cancelled or consent was declined: say so plainly. */
function Closed() {
  return (
    <div className="mx-auto max-w-lg rounded-2xl border border-gray-200 bg-white p-8 text-center">
      <h1 className="text-2xl font-bold text-gray-900">This link is no longer valid</h1>
      <p className="mt-3 text-base text-gray-700">This place was cancelled, so there is nothing to confirm. Reply to our email if you need help.</p>
    </div>
  )
}

/** /event-consent/[token]: a parent confirms or declines (SPEC P3-4 "Consent"). No session. */
export default async function GuestConsentPage({ params }: { params: { token: string } }) {
  if (!(await eventPlanningOn()) || !TOKEN_RE.test(params.token)) return <Gone />
  const g = await prisma.eventGuest.findUnique({
    where: { consentTokenHash: hashToken(params.token) },
    include: { plan: { select: { id: true, timeZone: true, archivedAt: true, event: { select: { name: true, startDate: true, location: true } } } } },
  })
  if (!g || g.plan.archivedAt) return <Gone />
  const zone = planZone(g.plan)
  const when = eventWhen(g.plan.event.startDate, zone)
  const state = consentLinkState(g, { now: new Date(), eventDay: when.eventDay, zone })
  if (state === 'GONE') return g.status === 'CANCELLED' || g.consent === 'DECLINED' ? <Closed /> : <Gone />
  if (state === 'ALREADY') {
    // Just confirmed (this page re-renders after the Confirm): thank them, as the form does.
    const justNow = g.consentConfirmedAt && Date.now() - g.consentConfirmedAt.getTime() < 30 * 60_000
    if (justNow) {
      const together = g.bookedById && g.parentEmail
        ? await prisma.eventGuest.findMany({
            where: { planId: g.planId, bookedById: g.bookedById, parentEmail: { equals: g.parentEmail, mode: 'insensitive' }, consent: 'CONFIRMED', consentConfirmedAt: g.consentConfirmedAt, id: { not: g.id } },
            select: { firstName: true },
          })
        : []
      // The same "Thank you" view (green check included) the form shows right after Confirm (QA F15).
      return <ConsentThanks names={[g.firstName, ...together.map((t) => t.firstName)]} pickupName={g.pickupName} />
    }
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-gray-200 bg-white p-8 text-center" role="status">
        <h1 className="text-2xl font-bold text-gray-900">Already confirmed</h1>
        <p className="mt-3 text-base text-gray-700">
          {g.firstName}&apos;s place at <NoBreak>{g.plan.event.name}</NoBreak> is confirmed. At the end of the day we&apos;ll hand {g.firstName} only to {g.pickupName ?? 'the adult you named'}.
        </p>
      </div>
    )
  }
  if (state === 'EXPIRED') {
    // S4: no address on the page; the reply goes to the event lead through the email's reply-to.
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-gray-200 bg-white p-8 text-center">
        <h1 className="text-2xl font-bold text-gray-900">This link has expired</h1>
        <p className="mt-3 text-base text-gray-700">Reply to the email we sent you, and the event team will send a new link.</p>
      </div>
    )
  }
  // The children this link covers: this one plus siblings signed up together (same booker and parent email).
  const siblings = g.bookedById && g.parentEmail
    ? await prisma.eventGuest.findMany({
        where: { planId: g.planId, bookedById: g.bookedById, parentEmail: { equals: g.parentEmail, mode: 'insensitive' }, consent: 'PENDING', status: 'REGISTERED', consentTokenHash: null, id: { not: g.id } },
        select: { firstName: true },
      })
    : []
  const names = [g.firstName, ...siblings.map((s) => s.firstName)]
  const release = g.consentRequestedAt ? releaseDayWords(releaseDayKey({ requestedAt: g.consentRequestedAt, eventDay: when.eventDay, zone })) : null
  const late = !!g.consentRequestedAt && isLateRequest({ requestedAt: g.consentRequestedAt, eventDay: when.eventDay, zone })
  return (
    <GuestConsentForm
      token={params.token}
      childNames={names}
      eventName={g.plan.event.name}
      whenText={nbClock(when.whenText)}
      location={g.plan.event.location}
      parentName={g.parentName ?? ''}
      parentPhone={g.parentPhone ?? ''}
      relationship={g.parentRelationship === 'Legal guardian' ? 'Legal guardian' : 'Parent'}
      releaseDay={release}
      late={late}
    />
  )
}
