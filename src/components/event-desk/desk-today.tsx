'use client'

// The desk's "Today" view (PhoneDay.dc.html, SPEC P3-7): Now / Next from the viewer's event-day run-of-show rows,
// the check-in panel (count, progress bar, search; passed in as `checkIn`), "My jobs today", who they supervise,
// and "Report an issue". Everything comes from the downloaded snapshot,
// so it works offline (the issue link needs a network and says so).
import { AlertTriangle } from 'lucide-react'
import { dayKeyInZone, fmtPlanClock } from '@/lib/event-plans/dates'
import { inWords, jobStates, minutesInZone, type JobState } from '@/lib/event-plans/desk'
import { rosTimeRange } from '@/lib/event-plans/run-of-show'
import type { DeskJob } from '@/lib/event-plans/types'
import { kit } from '@/components/ui/kit/styles'
import { cn } from '@/lib/utils'
import { nb, NoBreak } from '@/components/ui/no-break'

const STATE_WORD: Record<JobState, { word: string; shape: string; className: string }> = {
  DONE: { word: 'Done', shape: '✓', className: 'text-green-700' },
  NOW: { word: 'Now', shape: '■', className: 'text-primary-700' },
  NEXT: { word: 'Next', shape: '●', className: 'text-amber-700' },
  LATER: { word: 'Later', shape: '○', className: 'text-gray-600' },
}

export function DeskToday({
  jobs,
  eventDay,
  timeZone,
  now,
  supervises,
  safeguardingLead,
  eventLead,
  issueHref,
  online,
  checkIn,
}: {
  jobs: DeskJob[]
  eventDay: string
  timeZone: string
  now: Date
  supervises: { firstName: string }[]
  safeguardingLead: string | null
  eventLead: string
  issueHref: string | null
  online: boolean
  /** The check-in panel, shown under Now/Next as in the mock-up. */
  checkIn?: React.ReactNode
}) {
  const today = dayKeyInZone(timeZone, now)
  const states = jobStates(jobs, { today, eventDay, nowMinutes: minutesInZone(timeZone, now) })
  const current = states.find((s) => s.state === 'NOW')
  const next = states.find((s) => s.state === 'NEXT')
  const clock = (t: string) => fmtPlanClock(t, timeZone, eventDay)
  // QA B14: a range shows the zone once, as on the run-of-show page ("8 am – 8:30 am CT").
  const range = (j: DeskJob) => rosTimeRange(j.startTime, toHhmm(toMin(j.startTime) + j.minutes), timeZone, eventDay)
  const eventLeadFirst = eventLead.split(/\s+/)[0] || eventLead

  return (
    <div className="flex flex-col gap-4">
      <section aria-labelledby="desk-now" className="rounded-xl bg-sky-900 px-4 py-3 text-white">
        <h2 id="desk-now" className="sr-only">
          Now and next
        </h2>
        {current ? (
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-sky-200">
              Now · <span className="whitespace-nowrap">{range(current.job)}</span>
            </p>
            <p className="mt-0.5 hyphens-manual break-words text-lg font-semibold text-white">
              <NoBreak>{current.job.title}</NoBreak>
              <NoBreak>{current.job.place ? ` · ${current.job.place}` : ''}</NoBreak>
            </p>
            <p className="text-sm text-sky-100">On point: you</p>
          </div>
        ) : (
          <p className="text-base text-sky-100">{jobs.length ? 'Nothing on right now.' : nb('You have no run-of-show jobs on the event day.')}</p>
        )}
        {next && (
          <p className="mt-2 flex flex-wrap items-center justify-between gap-x-2 border-t border-sky-700 pt-2 text-sm text-white">
            <span className="min-w-0 hyphens-manual break-words">
              <span className="whitespace-nowrap font-semibold text-sky-200">Next <NoBreak>{clock(next.job.startTime)}</NoBreak></span> · <NoBreak>{next.job.title}</NoBreak>
            </span>
            {next.startsInMinutes !== null && <span className="shrink-0 font-semibold"><NoBreak>{inWords(next.startsInMinutes)}</NoBreak></span>}
          </p>
        )}
      </section>

      {checkIn}

      {states.length > 0 && (
        <section aria-labelledby="desk-jobs" className={kit.card}>
          <h2 id="desk-jobs" className="mb-2 text-base font-semibold text-gray-900">
            My jobs today
          </h2>
          <ul className="flex flex-col">
            {states.map(({ job, state }, i) => {
              const meta = STATE_WORD[state]
              return (
                <li key={job.id} className={cn('flex min-h-[48px] items-center gap-3 py-2 text-base', i < states.length - 1 && 'border-b border-gray-100')}>
                  {/* QA B17: the range in its own column from 640px; on phones above the title, so the title gets the
                      whole width. Never wraps, so "CT" can't end up alone. Only one of the two is ever displayed. */}
                  <span className="hidden w-[9.5rem] shrink-0 whitespace-nowrap text-sm text-gray-700 sm:block">{range(job)}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block whitespace-nowrap text-sm text-gray-700 sm:hidden">{range(job)}</span>
                    <span className="block hyphens-manual break-words text-gray-900">
                      <NoBreak>{job.title}</NoBreak>
                      {job.place ? <span className="text-gray-600"> · <NoBreak>{job.place}</NoBreak></span> : null}
                    </span>
                  </span>
                  <span className={cn('shrink-0 text-sm font-semibold', meta.className)}>
                    <span aria-hidden="true">{meta.shape} </span>
                    <NoBreak>{meta.word}</NoBreak>
                  </span>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {(supervises.length > 0 || safeguardingLead) && (
        <section aria-labelledby="desk-safe" className={kit.card}>
          <h2 id="desk-safe" className="sr-only">
            Safeguarding
          </h2>
          <p className="text-base text-gray-800">
            {supervises.length > 0 && <>You supervise {names(supervises.map((s) => s.firstName))} all day</>}
            {supervises.length > 0 && safeguardingLead && ' · '}
            {safeguardingLead && <>Safeguarding: {safeguardingLead}</>}
          </p>
        </section>
      )}

      <div>
        {/* PhoneDay: red, with a warning icon (QA F10). */}
        {issueHref && online ? (
          <a href={issueHref} className={cn(kit.secondary, 'w-full text-red-700 hover:bg-red-50')}>
            <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" />
            Report an issue to {eventLeadFirst}
          </a>
        ) : (
          <p className="flex items-start gap-2 text-sm text-gray-800">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
            <span>
              <span className="font-semibold text-red-700">Report an issue to {eventLeadFirst}:</span>{' '}
              <NoBreak>{issueHref ? 'this needs a connection. Call or find them in person until you are back online.' : 'find them in person.'}</NoBreak>
            </span>
          </p>
        )}
      </div>
    </div>
  )
}

function names(list: string[]): string {
  if (list.length <= 1) return list[0] ?? ''
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`
}

function toMin(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number)
  return (h || 0) * 60 + (m || 0)
}

function toHhmm(total: number): string {
  const t = ((total % 1440) + 1440) % 1440
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`
}
