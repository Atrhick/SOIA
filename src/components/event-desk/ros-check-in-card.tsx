// The run-of-show "Check-in" card (RunOfShow.dc.html, SPEC P3-6). Counts only, no names, so every adult on the
// plan sees the same figures; the "Open check-in" button only for FULL and DESK viewers (deskHref set). Minors never
// see the run of show. A full-page link (<a>, not <Link>), so the service worker sees a real navigation.
import { fmtPlanClock } from '@/lib/event-plans/dates'
import { minorGuestLine, registeredWords } from '@/lib/event-plans/guests'
import type { GuestCountsDTO } from '@/lib/event-plans/types'
import { cn } from '@/lib/utils'
import { NoBreak } from '@/components/ui/no-break'

type Row = { day: string; startTime: string; audiences: string[] }

/** The desk opens at the row printed for the check-in desk, else the earliest event-day row. */
export function deskOpensAt(rows: Row[], eventDay: string): string | null {
  const day = rows.filter((r) => r.day === eventDay).sort((a, b) => a.startTime.localeCompare(b.startTime))
  return (day.find((r) => r.audiences.includes('CHECK_IN')) ?? day[0])?.startTime ?? null
}

export function RosCheckInCard({
  counts,
  deskHref,
  rows,
  eventDay,
  zone,
  className,
}: {
  counts: GuestCountsDTO
  deskHref: string | null
  rows: Row[]
  eventDay: string
  zone: string
  className?: string
}) {
  const opens = deskOpensAt(rows, eventDay)
  const pct = counts.capacity ? Math.min(100, Math.round((counts.registered / counts.capacity) * 100)) : null
  return (
    <section aria-labelledby="ros-checkin" className={cn('flex min-w-0 flex-col gap-3 rounded-xl border border-gray-200 bg-white p-4', className)}>
      <h2 id="ros-checkin" className="text-base font-semibold text-gray-900">
        <NoBreak>Check-in</NoBreak>
      </h2>
      <p className="text-[26px] font-bold leading-tight text-gray-900">
        {counts.registered}{' '}
        <span className="text-[15px] font-medium text-gray-600"><NoBreak>{registeredWords(counts).replace(/^\d+\s*/, '')}</NoBreak></span>
      </p>
      {pct !== null && (
        <div
          className="h-1.5 rounded-full bg-gray-200"
          role="progressbar"
          aria-label="Places taken"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
        >
          <div className="h-1.5 rounded-full bg-primary-700" style={{ width: `${pct}%` }} />
        </div>
      )}
      {counts.minors > 0 && <p className="text-[13px] text-gray-700"><NoBreak>{minorGuestLine(counts)}</NoBreak></p>}
      <p className="text-[13px] text-gray-600">
        Guest list comes from the event <NoBreak>sign-up</NoBreak>.{opens ? ` The foyer desk opens at ${fmtPlanClock(opens, zone, eventDay)}.` : ''} Works offline, with a
        live count on every phone.
      </p>
      {deskHref && (
        <a
          href={deskHref}
          className="inline-flex h-11 items-center self-start rounded-lg bg-primary-700 px-4 text-sm font-semibold text-white hover:bg-primary-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 focus-visible:ring-offset-2"
        >
          <span>Open <NoBreak>check-in</NoBreak></span>
        </a>
      )}
    </section>
  )
}
