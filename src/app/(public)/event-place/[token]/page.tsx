import type { Metadata } from 'next'
import { prisma } from '@/lib/prisma'
import { eventPlanningOn } from '@/lib/event-plans/server'
import { planZone } from '@/lib/event-plans/dates'
import { TOKEN_RE, consentExpiresAt, hashToken, isLateRequest, ownChildConsentLinks, releaseDayKey, releaseDayWords } from '@/lib/event-plans/guest-consent'
import { eventWhen, waitlistRows } from '@/lib/event-plans/guests-server'
import { CONSENT_META, GUEST_STATUS_META, isOwnChild, listWords, nbClock, possessive, signupGroupKey, waitGroupSize, waitlistNumbers } from '@/lib/event-plans/guests'
import { GuestPlaceView } from '@/components/event-guests/place-view'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'My place | NowTransformed', robots: { index: false } }

function Gone() {
  return (
    <div className="mx-auto max-w-lg rounded-2xl border border-gray-200 bg-white p-8 text-center">
      <h1 className="text-2xl font-bold text-gray-900">This link is no longer valid</h1>
      <p className="mt-3 text-base text-gray-700">Reply to our email if you need help.</p>
    </div>
  )
}

/** /event-place/[token]: "My place" (status, date and place, cancel). For an under-18 it is the parent's view. */
export default async function GuestPlacePage({ params }: { params: { token: string } }) {
  if (!(await eventPlanningOn()) || !TOKEN_RE.test(params.token)) return <Gone />
  const g = await prisma.eventGuest.findUnique({
    where: { manageTokenHash: hashToken(params.token) },
    include: { plan: { select: { id: true, timeZone: true, archivedAt: true, event: { select: { name: true, startDate: true, location: true } } } } },
  })
  if (!g || g.plan.archivedAt) return <Gone />
  const zone = planZone(g.plan)
  const when = eventWhen(g.plan.event.startDate, zone)
  const now = new Date()
  // QA A4: the sign-up group's one number in the queue; QA B12: the children waiting with an adult show it too.
  const waitRows = g.status === 'WAITLISTED' || !g.isMinor ? await waitlistRows(prisma, g.planId) : []
  const numbers = waitlistNumbers(waitRows)
  const position = g.status === 'WAITLISTED' ? numbers.get(g.id) ?? null : null
  // QA B6/B7: the group is everyone on the sign-up form; its size says how many places must open.
  const groupSize = g.status === 'WAITLISTED' ? Math.max(1, waitGroupSize(waitRows, g.id)) : 0
  // An adult sees the under-18s they signed up with them (first names and consent only).
  const brought = g.isMinor
    ? []
    : await prisma.eventGuest.findMany({
        where: { planId: g.planId, bookedById: g.id, status: { not: 'CANCELLED' } },
        select: {
          id: true, firstName: true, consent: true, status: true, parentEmail: true, consentTokenHash: true, consentRequestCount: true,
          consentRequestedAt: true,
        },
        orderBy: { createdAt: 'asc' },
      })
  const late = !!g.consentRequestedAt && isLateRequest({ requestedAt: g.consentRequestedAt, eventDay: when.eventDay, zone })
  // QA C1: "your child" = the child's parent email is this adult's email. Never parentRelationship (another family's
  // parent sets that when they confirm consent).
  const yoursOf = (b: { parentEmail: string | null }) => isOwnChild(g, b)
  // QA B6: everyone on an adult's form waits with them (Pia on Ned's form too); they confirm only for their own.
  const waitingChildren = g.status === 'WAITLISTED' && !g.isMinor ? brought.filter((b) => b.status === 'WAITLISTED').map((b) => b.firstName) : []
  const confirmLater = g.status === 'WAITLISTED' && !g.isMinor ? brought.filter((b) => b.status === 'WAITLISTED' && yoursOf(b)).map((b) => b.firstName) : []
  /**
   * A waiting under-18 brought on someone else's form: who waits with them. The person holding this link is the
   * child's parent: when the adult who filled the form IS that parent, the group is named; otherwise only as
   * "everyone on Ned's sign-up", so another family's children's names never reach this page.
   */
  let minorWith: string | null = null
  if (g.isMinor && g.status === 'WAITLISTED' && groupSize > 1) {
    const key = signupGroupKey(g)
    const otherIds = waitRows.filter((r) => r.id !== g.id && signupGroupKey(r) === key).map((r) => r.id)
    const others = await prisma.eventGuest.findMany({ where: { id: { in: otherIds } }, select: { id: true, firstName: true, isMinor: true, email: true }, orderBy: { createdAt: 'asc' } })
    const booker = others.find((o) => o.id === g.bookedById)
    if (booker && isOwnChild(booker, g)) {
      minorWith = `with ${listWords([...others.filter((o) => !o.isMinor), ...others.filter((o) => o.isMinor)].map((o) => o.firstName))}`
    } else if (booker) {
      minorWith = `with everyone on ${possessive(booker.firstName)} sign-up`
    }
  }
  // QA F1: the adult is these children's parent, so their page offers the same confirm link as the email.
  const confirmLinks = g.isMinor || g.status === 'CANCELLED'
    ? []
    : ownChildConsentLinks(g, brought, { now, eventDay: when.eventDay, zone }).map((l) => ({ names: l.names, href: `/event-consent/${l.token}` }))
  /**
   * Consent in words for whoever holds this link (QA A15): the parent reads "Waiting for you to confirm", not
   * "Waiting for parent"; another parent's child on an adult's page reads "Waiting for their parent".
   */
  const consentFor = (c: keyof typeof CONSENT_META, yours: boolean) =>
    c === 'PENDING' ? { ...CONSENT_META.PENDING, word: yours ? 'Waiting for you to confirm' : 'Waiting for their parent' } : CONSENT_META[c]
  const pending = g.isMinor && g.status === 'REGISTERED' && g.consent === 'PENDING' && g.consentRequestedAt && now < consentExpiresAt({ requestedAt: g.consentRequestedAt, eventDay: when.eventDay, zone })
  return (
    <GuestPlaceView
      token={params.token}
      eventName={g.plan.event.name}
      whenText={nbClock(when.whenText)}
      location={g.plan.event.location}
      firstName={g.firstName}
      isMinor={g.isMinor}
      status={{ value: g.status, ...GUEST_STATUS_META[g.status] }}
      // While waiting, the status is "Waiting list" only: nobody has been asked for consent yet (M3).
      // A cancelled place shows no consent state (QA A12).
      consent={g.isMinor && g.status === 'REGISTERED' ? { value: g.consent, ...consentFor(g.consent, true) } : null}
      position={position}
      heldUntil={pending ? releaseDayWords(releaseDayKey({ requestedAt: g.consentRequestedAt as Date, eventDay: when.eventDay, zone })) : null}
      parentEmail={pending ? g.parentEmail : null}
      late={late}
      waitingChildren={waitingChildren}
      confirmLater={confirmLater}
      groupSize={groupSize}
      minorWith={minorWith}
      confirmLinks={confirmLinks}
      pickupName={g.isMinor && g.consent === 'CONFIRMED' && g.status !== 'CANCELLED' ? g.pickupName : null}
      brought={brought.map((b) => {
        const meta = b.status === 'REGISTERED' ? consentFor(b.consent, yoursOf(b)) : null
        // QA B12: "Waiting list #3", the group's one number.
        const num = b.status === 'WAITLISTED' ? numbers.get(b.id) : undefined
        return { firstName: b.firstName, consent: meta?.word ?? '', shape: meta?.shape ?? '', status: `${GUEST_STATUS_META[b.status].word}${num ? ` #${num}` : ''}` }
      })}
      eventPassed={now >= when.startsAt}
    />
  )
}
