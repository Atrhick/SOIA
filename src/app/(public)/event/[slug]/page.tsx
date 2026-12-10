import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { eventPlanningOn } from '@/lib/event-plans/server'
import { publicEventDTO, publicPlanBySlug } from '@/lib/event-plans/guests-server'
import { GuestSignupForm } from '@/components/event-guests/signup-form'
import { nbClock } from '@/lib/event-plans/guests'
import { NoBreak } from '@/components/ui/no-break'

export const dynamic = 'force-dynamic'

/** Public guest sign-up (SPEC P3-4). 404 with the flag off, an archived plan or an unknown slug. No session read. */
async function load(slug: string) {
  if (!(await eventPlanningOn())) return null
  const plan = await publicPlanBySlug(slug)
  return plan ? publicEventDTO(plan) : null
}

export async function generateMetadata({ params }: { params: { slug: string } }): Promise<Metadata> {
  const ev = await load(params.slug)
  return { title: ev ? `${ev.eventName} | NowTransformed` : 'Event | NowTransformed' }
}

export default async function EventSignupPage({ params }: { params: { slug: string } }) {
  const ev = await load(params.slug)
  if (!ev) notFound()
  return (
    <div className="mx-auto max-w-xl space-y-5">
      <header className="space-y-2">
        <h1 className="break-words text-2xl font-extrabold leading-snug text-gray-900 md:text-3xl">{ev.eventName}</h1>
        <p className="text-base font-semibold text-gray-800"><NoBreak>{nbClock(ev.whenText)}</NoBreak></p>
        {ev.location && <p className="break-words text-base text-gray-700"><NoBreak>{ev.location}</NoBreak></p>}
        {ev.intro && <p className="whitespace-pre-line break-words text-base text-gray-700">{ev.intro}</p>}
      </header>
      {ev.comingSoon ? (
        <p className="rounded-2xl border border-gray-200 bg-white p-5 text-base text-gray-800">Coming soon. <NoBreak>Sign-up</NoBreak> opens once it&apos;s ready.</p>
      ) : !ev.open ? (
        <p className="rounded-2xl border border-gray-200 bg-white p-5 text-base text-gray-800"><NoBreak>Sign-up</NoBreak> for this event is closed.</p>
      ) : (
        // The "N places left" / "Full" line lives in the form: it goes away once the thanks card shows (QA C7).
        <GuestSignupForm event={ev} />
      )}
    </div>
  )
}
