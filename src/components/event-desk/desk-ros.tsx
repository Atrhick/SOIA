'use client'

// The desk's "Run of show" tab (PhoneDay.dc.html bottom bar, QA F10): the event day's rows, read-only. The rows
// come from the downloaded snapshot (built from the run-of-show page's own loader for this viewer, contact
// details stripped), so the tab also works offline.
import { dayKeyInZone } from '@/lib/event-plans/dates'
import { jobStates, minutesInZone, type DeskRosRow, type JobState } from '@/lib/event-plans/desk'
import { rosTimeRange } from '@/lib/event-plans/run-of-show'
import { kit } from '@/components/ui/kit/styles'
import { cn } from '@/lib/utils'
import { nb, NoBreak } from '@/components/ui/no-break'

const STATE: Partial<Record<JobState, { word: string; shape: string; className: string }>> = {
  DONE: { word: 'Done', shape: '✓', className: 'text-green-700' },
  NOW: { word: 'Now', shape: '■', className: 'text-primary-700' },
  NEXT: { word: 'Next', shape: '●', className: 'text-amber-700' },
}

export function DeskRunOfShow({
  rows,
  eventDay,
  timeZone,
  now,
}: {
  rows: DeskRosRow[] | undefined
  eventDay: string
  timeZone: string
  now: Date
}) {
  const list = rows ?? []
  const today = dayKeyInZone(timeZone, now)
  const nowMinutes = minutesInZone(timeZone, now)
  const states = new Map(
    jobStates(
      list.map((r) => ({ id: r.id, day: eventDay, startTime: r.startTime, minutes: r.minutes, title: r.title, place: r.place })),
      { today, eventDay, nowMinutes }
    ).map((s) => [s.job.id, s.state])
  )
  // QA B14: the zone once, as on the run-of-show page ("8 am – 8:30 am CT").
  const range = (r: DeskRosRow) => rosTimeRange(r.startTime, r.endTime, timeZone, eventDay)

  return (
    <section aria-labelledby="desk-ros-h" className={kit.card}>
      <h2 id="desk-ros-h" className="text-base font-semibold text-gray-900">
        Run of show
      </h2>
      <p className="mb-2 text-sm text-gray-700">The event day, in running order. To change a row, ask the event lead.</p>
      {list.length === 0 ? (
        <p className="text-base text-gray-800">
          {rows === undefined ? 'The run of show downloads with the guest list. Open the desk once with a connection.' : nb('There are no run-of-show rows for the event day yet.')}
        </p>
      ) : (
        <ol className="flex flex-col">
          {list.map((r, i) => {
            const st = STATE[states.get(r.id) ?? 'LATER']
            return (
              <li
                key={r.id}
                aria-current={states.get(r.id) === 'NOW' ? 'step' : undefined}
                className={cn('flex gap-3 py-2.5', i < list.length - 1 && 'border-b border-gray-100', r.mine && 'bg-primary-50/40')}
              >
                {/* QA B17: from 640px the time sits in its own column, wide enough for "12:30 pm – 1:30 pm CT";
                    on phones it goes above the title so the title gets the whole width. Never wraps, so "CT"
                    can't end up alone on a line. Only one of the two is ever displayed. */}
                <span className="hidden w-[9.5rem] shrink-0 whitespace-nowrap text-sm text-gray-700 sm:block">{range(r)}</span>
                <div className="min-w-0 flex-1">
                  <p className="whitespace-nowrap text-sm text-gray-700 sm:hidden">{range(r)}</p>
                  <p className="hyphens-manual break-words text-base font-semibold text-gray-900">
                    <NoBreak>{r.title}</NoBreak>
                    {r.place ? <span className="font-normal text-gray-700"> · <NoBreak>{r.place}</NoBreak></span> : null}
                  </p>
                  <p className="text-sm text-gray-700">
                    On point: {r.mine ? <span className="font-semibold text-gray-900">you</span> : (r.onPoint ?? 'nobody yet')}
                  </p>
                  {r.support && <p className="break-words text-sm text-gray-700">With: <NoBreak>{r.support}</NoBreak></p>}
                  {r.notes && <p className="whitespace-pre-line break-words text-sm text-gray-700"><NoBreak>{r.notes}</NoBreak></p>}
                </div>
                {st && (
                  <span className={cn('shrink-0 text-sm font-semibold', st.className)}>
                    <span aria-hidden="true">{st.shape} </span>
                    <NoBreak>{st.word}</NoBreak>
                  </span>
                )}
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}
