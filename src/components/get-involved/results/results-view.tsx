import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { channelLabel } from '@/lib/get-involved/outreach-stats'
import { WeeklyProgress } from '@/components/get-involved/weekly-progress'
import { ofTarget } from '@/lib/get-involved/weekly-outreach'
import { TaskHeader } from '@/components/ui/kit/task-header'
import { HelpTip } from '@/components/ui/kit/help-tip'
import { kit } from '@/components/ui/kit/styles'
import { OneADayNav } from '@/components/get-involved/share-kit/one-a-day-nav'
import { PeopleList } from '@/components/get-involved/one-a-day-client'
import type { ResultsData } from './results-data'

/**
 * "Your results" (One-A-Day v2), shared by /coach and /ambassador one-a-day/results. One job: "Am I doing
 * OK, and what should I do next?" One sentence + one suggested step first, then the detail.
 */

export function ResultsView({ data, role }: { data: ResultsData; role: 'COACH' | 'AMBASSADOR' }) {
  const base = role === 'COACH' ? '/coach' : '/ambassador'
  const hrefs = { invite: `${base}/one-a-day`, 'follow-ups': `${base}/one-a-day/follow-ups`, playbook: `${base}/one-a-day/playbook` }
  const { week, funnel, next } = data
  const steps: [string, number][] = [
    ['Invited', funnel.sent], ['Signed up', funnel.forms], ['Booked a call', funnel.booked], ['Came to the call', funnel.attended], ['Joined', funnel.joined],
  ]

  return (
    <div className="max-w-4xl space-y-6">
      <OneADayNav role={role} current="results" followUpsDue={data.followUpsDue} />
      <TaskHeader title="Your results" doThis={`How your invites are going in ${data.monthLabel}, and what to do next.`} />

      <section aria-label="Your next step" className="rounded-2xl border border-primary-200 bg-primary-50 p-4 sm:p-5 space-y-3">
        <p className="text-lg font-semibold leading-snug text-gray-900">{next.sentence}</p>
        <Link href={hrefs[next.to]} className={kit.primary}>{next.button}<ArrowRight className="h-5 w-5" aria-hidden /></Link>
      </section>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <WeeklyProgress w={week} />

        <section aria-labelledby="steps-h" className={kit.card}>
          <h2 id="steps-h" className="flex items-center gap-1 text-lg font-bold text-gray-900">
            Where your invites got to
            <HelpTip label="How these are counted">
              <p>&ldquo;Invited&rdquo; is every invite you sent this month. The next steps follow the people who signed up this month, so each number is part of the one above it.</p>
            </HelpTip>
          </h2>
          <ol className="mt-3 space-y-2">
            {steps.map(([label, v], i) => (
              <li key={label} className="flex items-center gap-3 rounded-xl bg-gray-50 px-3.5 py-2.5">
                <span aria-hidden className="flex h-7 w-7 flex-none items-center justify-center rounded-full bg-white text-sm font-bold text-gray-700 ring-1 ring-gray-300">{i + 1}</span>
                <span className="flex-1 text-base text-gray-800">{label}</span>
                <span className="text-xl font-bold text-gray-900">{v}</span>
              </li>
            ))}
          </ol>
        </section>
      </div>

      {data.channels.length > 0 && (
        <section aria-labelledby="channel-h" className={kit.card}>
          <h2 id="channel-h" className="text-lg font-bold text-gray-900">How you reached people</h2>
          <ul className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {data.channels.map((r) => (
              <li key={r.channel} className="rounded-xl border border-gray-200 px-3.5 py-3">
                <p className="text-base font-semibold text-gray-900">{channelLabel(r.channel)}</p>
                <p className="text-base text-gray-700">{r.sent} invited · {r.forms} signed up · {r.calls} booked a call</p>
              </li>
            ))}
          </ul>
          {data.takeaway && <p className="mt-3 text-base font-semibold text-gray-900">{data.takeaway}</p>}
        </section>
      )}

      <section aria-labelledby="people-h" className={kit.card}>
        <h2 id="people-h" className="mb-1 text-lg font-bold text-gray-900">My people</h2>
        <PeopleList people={data.people} emptyHref={hrefs.invite} />
      </section>

      {data.team.length > 0 && (
        <section aria-labelledby="team-h" className={kit.card}>
          <h2 id="team-h" className="text-lg font-bold text-gray-900">My team <span className="font-semibold text-gray-600">({data.team.length})</span></h2>
          <p className="text-base text-gray-700">People you invited who have joined.</p>
          <ul className="mt-2 divide-y divide-gray-100">{data.team.slice(0, 5).map((p) => <li key={p.id} className="py-2.5 text-base font-semibold text-gray-900">{p.name}</li>)}</ul>
          <Link href={`${base}/my-team`} className={`${kit.quiet} mt-1`}>{data.team.length > 5 ? `See all ${data.team.length} on My team` : 'Open My team'}<ArrowRight className="h-4 w-4" aria-hidden /></Link>
        </section>
      )}

      <section aria-labelledby="group-h" className={kit.card}>
        <h2 id="group-h" className="flex items-center gap-1 text-lg font-bold text-gray-900">
          Your group this month
          <HelpTip label="What is my group?"><p>Each month you&apos;re in a small group of up to 5 people who invite too, so you can cheer each other on. Only your group sees this. New groups start each month.</p><p>&ldquo;3 of 7 this week&rdquo; means 3 invitations so far this week, out of that person&apos;s weekly goal (coaches 7, ambassadors 1).</p></HelpTip>
        </h2>
        {!data.group ? (
          <p className="mt-1 text-base text-gray-700">You&apos;re not in a group this month. New groups start on the 1st, and you&apos;ll be in next month&apos;s.</p>
        ) : (
          <>
            <ul className="mt-2 divide-y divide-gray-100">
              {data.group.rows.map((r, i) => (
                <li key={i} className={`flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-2.5 ${r.me ? '-mx-2 rounded-lg bg-sky-50 px-2' : ''}`} aria-current={r.me ? 'true' : undefined}>
                  <span className={`text-base ${r.me ? 'font-bold text-primary-800' : 'font-semibold text-gray-900'}`}>{r.label}</span>
                  <span className="text-base text-gray-700">{ofTarget({ count: r.thisWeek, target: r.target })} this week{r.thisWeek >= r.target ? ' (reached)' : ''} · {r.callsBooked} {r.callsBooked === 1 ? 'call' : 'calls'} booked</span>
                </li>
              ))}
            </ul>
            {data.group.encouragement && <p className="mt-3 text-base font-semibold text-gray-900">{data.group.encouragement}</p>}
          </>
        )}
      </section>
    </div>
  )
}
