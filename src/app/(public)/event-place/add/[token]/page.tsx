import { NoBreak } from '@/components/ui/no-break'
import type { Metadata } from 'next'
import { prisma } from '@/lib/prisma'
import { eventPlanningOn } from '@/lib/event-plans/server'
import { planZone } from '@/lib/event-plans/dates'
import { ADD_TOKEN_RE } from '@/lib/event-plans/guest-consent'
import { addRequestFor, eventWhen, publicPlanById, registeredCount, waitlistRows } from '@/lib/event-plans/guests-server'
import { addedChildrenPlacement, listWords, nbClock, placesOpenWords, plural, waitGroupSize, waitlistNumbers } from '@/lib/event-plans/guests'
import { AddChildrenForm } from '@/components/event-guests/add-children-form'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Add to my sign-up | NowTransformed', robots: { index: false } }

function Box({ title, text }: { title: string; text: string }) {
  return (
    <div className="mx-auto max-w-lg rounded-2xl border border-gray-200 bg-white p-8 text-center">
      <h1 className="text-2xl font-bold text-gray-900"><NoBreak>{title}</NoBreak></h1>
      <p className="mt-3 text-base text-gray-700"><NoBreak>{text}</NoBreak></p>
    </div>
  )
}

/**
 * /event-place/add/[token] (QA A1): someone signed up with this email and asked to bring under-18s. Loading the
 * page changes nothing; only the "Add" button attaches them (confirmAddChildren). The link works once, 7 days.
 */
export default async function AddChildrenPage({ params }: { params: { token: string } }) {
  const gone = <Box title="This link is no longer valid" text="It may have been used already, or a newer request replaced it. Reply to our email if you need help." />
  if (!(await eventPlanningOn()) || !ADD_TOKEN_RE.test(params.token)) return gone
  const found = await addRequestFor(params.token)
  if (found.state === 'EXPIRED') {
    return <Box title="This link has expired" text="To add them, sign up again on the event page with the same email, and we'll send a new link." />
  }
  if (found.state !== 'OK') return gone
  const plan = await publicPlanById(found.req.planId)
  if (!plan) return gone
  const zone = planZone(plan)
  const when = eventWhen(plan.event.startDate, zone)
  const names = found.req.kids.map((k) => k.firstName)
  const n = names.length
  const who = listWords(names)
  // What would happen if they click now (the action decides again at the click).
  const [registered, waiting] = await Promise.all([
    registeredCount(prisma, plan.id),
    prisma.eventGuest.count({ where: { planId: plan.id, status: 'WAITLISTED' } }),
  ])
  let outcome: string
  if (found.adult.status === 'WAITLISTED') {
    const rows = await waitlistRows(prisma, plan.id)
    const pos = waitlistNumbers(rows).get(found.adult.id) ?? null
    // QA B7: sized by the whole group they would wait as (the adult's waiting group plus these children).
    const size = Math.max(1, waitGroupSize(rows, found.adult.id)) + n
    outcome = `You're on the waiting list${pos ? ` (number ${pos})` : ''}, so ${who} ${plural(n, 'waits', 'wait')} with you, at your place in the queue. We'll email you when ${placesOpenWords(size, 'IN_GROUP')}.`
  } else if (addedChildrenPlacement({ adultStatus: found.adult.status, capacity: plan.guestCapacity, registered, waiting, size: n }) === 'REGISTERED') {
    outcome = `There's room right now, so ${who} ${n > 1 ? 'get places' : 'gets a place'}. Because ${n > 1 ? 'they are' : `${who} is`} under 18, a parent or guardian then confirms by email.`
  } else {
    outcome = `The event is full right now, so ${who} ${n > 1 ? 'go' : 'goes'} on the waiting list. We'll email you when ${placesOpenWords(n, 'NOT_IN_GROUP')}.`
  }
  return (
    <AddChildrenForm
      token={params.token}
      eventName={plan.event.name}
      whenText={nbClock(when.whenText)}
      location={plan.event.location}
      childNames={names}
      outcome={outcome}
    />
  )
}
