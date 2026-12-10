import type { ReactNode } from 'react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getRunOfShowPrint } from '@/lib/event-plans/ros-server'
import { parsePrintView } from '@/lib/event-plans/run-of-show'
import { cn } from '@/lib/utils'
import { guardPlanPage, type PlanRouteRole } from './overview-page'
import { fmtDay } from './overview-format'
import { rosStateText, showDayFor } from './ros-format'
import { RosPrintButton } from './ros-print-button'
import { NoBreak } from '@/components/ui/no-break'

/**
 * /{role}/plans/[planId]/run-of-show/print?for=all|speakers|check-in|<userId>
 * The adults' printed copy. It sits inside the dashboard layout, so print CSS hides everything but
 * #ros-print (the sidebar, header and pop-ups are hidden when printing). Adults only: it holds the contacts'
 * phone numbers; under-18s appear by first name with their supervisor; consent is NEVER printed (sheets get
 * left on tables; it stays on screen for admin, the event lead, the safeguarding lead and the team lead). `?for=<another adult>` is for admin, the event
 * lead and team leads only (404 for everyone else; canPrintRowsFor).
 */

const PRINT_CSS = `
@media print {
  @page { margin: 12mm; }
  body { background: #fff !important; }
  body * { visibility: hidden !important; }
  #ros-print, #ros-print * { visibility: visible !important; }
  #ros-print { position: absolute; left: 0; top: 0; width: 100%; padding: 0; }
  #ros-print .ros-no-print { display: none !important; }
  #ros-print table { font-size: 11px; min-width: 0 !important; }
  /* Only small blocks stay whole: a schedule row, one "if something goes wrong" row, one contact. Whole sections
     may run over a page, or the schedule would be pushed to page 2 and leave page 1 mostly blank. */
  #ros-print tr, #ros-print li, #ros-print h2 { break-inside: avoid; }
  #ros-print h2 { break-after: avoid; }
  #ros-print thead { display: table-header-group; }
  #ros-print .ros-scroll { overflow: visible !important; }
  #ros-print .ros-cell-label { display: none !important; }
}
/* Phones (screen only, so paper keeps the table): each row becomes a card with a label in front of every value,
   so nothing is clipped and there is no hidden sideways scroll. */
@media screen and (max-width: 639.98px) {
  #ros-print .ros-stack table { min-width: 0 !important; display: block; }
  #ros-print .ros-stack thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
  #ros-print .ros-stack tbody { display: block; }
  #ros-print .ros-stack tr { display: block; border: 1px solid #d1d5db; border-radius: 0.5rem; padding: 0.5rem 0.75rem; margin-bottom: 0.75rem; }
  #ros-print .ros-stack tr > * { display: grid; grid-template-columns: 6.5rem minmax(0, 1fr); gap: 0.5rem; border: 0; padding: 0.25rem 0; white-space: normal; }
  #ros-print .ros-stack tr > [data-empty] { display: none; }
  #ros-print .ros-stack .ros-cell-label { display: block; }
}
`

const th = 'border-b border-gray-300 px-2 py-1.5 text-left text-xs font-semibold uppercase tracking-wide text-gray-700'
const td = 'border-b border-gray-200 px-2 py-1.5 align-top'
const cellLabel = 'ros-cell-label hidden text-xs font-semibold uppercase tracking-wide text-gray-700'

/** One table cell; on phones (see PRINT_CSS) it shows `label` in front of its value. Screen readers keep the column header. */
function Cell({ label, rowHeader, className, children }: { label: string; rowHeader?: boolean; className?: string; children?: ReactNode }) {
  const empty = children === null || children === undefined || children === '' || children === false
  const inner = (
    <>
      <span aria-hidden="true" className={cellLabel}>
        <NoBreak>{label}</NoBreak>
      </span>
      <div className="min-w-0">{children}</div>
    </>
  )
  return rowHeader ? (
    <th scope="row" className={cn(td, 'text-left font-semibold', className)} data-empty={empty ? '' : undefined}>
      {inner}
    </th>
  ) : (
    <td className={cn(td, className)} data-empty={empty ? '' : undefined}>
      {inner}
    </td>
  )
}

/** Scrollable on tablets; keyboard users can reach and scroll it (axe scrollable-region-focusable). */
function ScrollRegion({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="ros-scroll ros-stack relative overflow-x-auto" tabIndex={0} role="region" aria-label={label}>
      {children}
    </div>
  )
}
const link =
  'inline-flex min-h-[44px] items-center rounded-lg border border-gray-300 bg-white px-3 text-sm font-medium text-gray-800 hover:bg-gray-50 aria-[current=page]:border-primary-700 aria-[current=page]:bg-primary-50 aria-[current=page]:text-primary-900'

export async function RosPrintPage({ planId, role, forParam }: { planId: string; role: PlanRouteRole; forParam?: string | string[] }) {
  const { viewer, plan } = await guardPlanPage(role, planId, { sub: '/run-of-show/print' })
  if (plan.kind === 'minor') return null
  const view = parsePrintView(forParam)
  const data = await getRunOfShowPrint(planId, viewer, view)
  if (!data) notFound()
  const { ros, rows, contacts, minors, firstAid, whatIfs } = data
  const base = `${plan.header.basePath}/run-of-show`
  const current = view.kind === 'person' ? view.userId : view.kind
  const views: { key: string; label: string }[] = [
    { key: 'all', label: 'Full team' },
    { key: 'speakers', label: 'Speakers' },
    { key: 'check-in', label: 'Check-in desk' },
    { key: viewer.userId, label: 'My rows' },
  ]

  return (
    <div id="ros-print" className="mx-auto flex max-w-5xl min-w-0 flex-col gap-5 bg-white p-4 text-gray-900 sm:p-6">
      <style dangerouslySetInnerHTML={{ __html: PRINT_CSS }} />

      <div className="ros-no-print flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link href={base} className="inline-flex min-h-[44px] items-center text-sm font-semibold text-primary-700 hover:underline">
          ← Back to the run of show
        </Link>
        <nav aria-label="Which copy" className="flex flex-wrap gap-2">
          {views.map((v) => (
            <Link key={v.key} href={`${base}/print?for=${encodeURIComponent(v.key)}`} aria-current={current === v.key ? 'page' : undefined} className={link}>
              <NoBreak>{v.label}</NoBreak>
            </Link>
          ))}
        </nav>
        <RosPrintButton />
      </div>

      <header className="flex flex-col gap-1 border-b border-gray-300 pb-3">
        <h1 className="text-xl font-semibold">
          <NoBreak>{plan.header.eventName}</NoBreak>{'\u00a0· '}Run of show{'\u00a0· '}<NoBreak>{data.viewLabel}</NoBreak>
        </h1>
        <p className="text-sm text-gray-700">
          {fmtDay(ros.eventDay, { year: true })}
          {ros.range ? `\u00a0· ${ros.range}` : ''}
          <NoBreak>{ros.location ? `\u00a0· ${ros.location}` : ''}</NoBreak>
          {'\u00a0· '}
          {ros.eventLead.name} runs the day (show caller)
        </p>
        <p className="text-sm text-gray-700">{rosStateText(ros)}</p>
        <p className="text-xs text-gray-600">For adults on the team only. Times are in the event&apos;s time zone.</p>
      </header>

      <section aria-labelledby="p-contacts">
        <h2 id="p-contacts" className="mb-2 text-base font-semibold">
          Contacts on the day
        </h2>
        <ul className={cn('grid grid-cols-1 gap-2 text-sm', firstAid.name ? 'sm:grid-cols-2 md:grid-cols-4' : 'sm:grid-cols-3')}>
          {contacts.map((c) => (
            <li key={c.label} className="min-w-0">
              <div className="text-xs text-gray-600"><NoBreak>{c.label}</NoBreak></div>
              <div className="font-medium">{c.person ? c.person.name : 'Not set yet'}</div>
              {c.person && <div className="text-gray-800">{c.phone ? c.phone : 'No phone number on file'}</div>}
            </li>
          ))}
          {firstAid.name && (
            <li className="min-w-0">
              <div className="text-xs text-gray-600">First aid</div>
              <div className="font-medium">{firstAid.name}</div>
              <div className="text-gray-800">{firstAid.phone ? firstAid.phone : 'No phone number on file'}</div>
            </li>
          )}
        </ul>
      </section>

      <section aria-labelledby="p-schedule">
        <h2 id="p-schedule" className="mb-2 text-base font-semibold">
          Schedule{view.kind === 'all' ? '' : `\u00a0· ${data.viewLabel}`}
        </h2>
        {rows.length === 0 ? (
          <p className="text-sm text-gray-700">No rows for this copy.</p>
        ) : (
          <ScrollRegion label="Schedule">
            <table className="w-full min-w-[760px] border-collapse text-sm">
              <thead>
                <tr>
                  <th scope="col" className={th}>Time</th>
                  <th scope="col" className={th}>Length</th>
                  <th scope="col" className={th}>What happens</th>
                  <th scope="col" className={th}>Where</th>
                  <th scope="col" className={th}>On point</th>
                  <th scope="col" className={th}>Support</th>
                  <th scope="col" className={th}>Notes</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r.id}>
                    <Cell label="Time" className="whitespace-nowrap">
                      {showDayFor(rows, i, ros.eventDay) && <div className="text-gray-700">{fmtDay(r.day)}</div>}
                      <div className="font-semibold">{r.rangeLabel}</div>
                    </Cell>
                    <Cell label="Length" className="whitespace-nowrap">
                      {r.minutes} min
                    </Cell>
                    <Cell label="What happens" rowHeader>
                      <NoBreak>{r.title}</NoBreak>
                    </Cell>
                    <Cell label="Where"><NoBreak>{r.place || null}</NoBreak></Cell>
                    <Cell label="On point">{r.owner ? r.owner.name : <span className="font-semibold text-[#B91C1C]">▲ Not assigned</span>}</Cell>
                    <Cell label="Support"><NoBreak>{r.support || null}</NoBreak></Cell>
                    <Cell label="Notes">
                      {r.notes || r.changedNote ? (
                        <>
                          <NoBreak>{r.notes}</NoBreak>
                          {r.changedNote && <div className="font-medium text-[#0369A1]">■ Changed · <NoBreak>{r.changedNote.charAt(0).toLowerCase() + r.changedNote.slice(1)}</NoBreak></div>}
                        </>
                      ) : null}
                    </Cell>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollRegion>
        )}
      </section>

      {minors.length > 0 && (
        <section aria-labelledby="p-safe">
          <h2 id="p-safe" className="mb-2 text-base font-semibold">
            <NoBreak>Under-18s</NoBreak> and their supervisors
          </h2>
          <ul className="grid grid-cols-1 gap-1 text-sm sm:grid-cols-2">
            {minors.map((m, i) => (
              <li key={`${m.firstName}-${i}`}>
                <span className="font-medium">{m.firstName}</span>: with {m.supervisor ?? 'supervisor not named yet'} all day
              </li>
            ))}
          </ul>
        </section>
      )}

      {whatIfs.length > 0 && (
        <section aria-labelledby="p-whatif">
          <h2 id="p-whatif" className="mb-2 text-base font-semibold">
            If something goes wrong
          </h2>
          <ScrollRegion label="If something goes wrong">
            <table className="w-full min-w-[560px] border-collapse text-sm">
              <thead>
                <tr>
                  <th scope="col" className={th}>If</th>
                  <th scope="col" className={th}>Do this</th>
                  <th scope="col" className={th}>Who decides</th>
                </tr>
              </thead>
              <tbody>
                {whatIfs.map((w) => (
                  <tr key={w.id}>
                    <Cell label="If" rowHeader>
                      <NoBreak>{w.situation}</NoBreak>
                    </Cell>
                    <Cell label="Do this">{w.response}</Cell>
                    <Cell label="Who decides">
                      {w.decider.name}
                      {w.deciderNote ? ` (${w.deciderNote})` : ''}
                      {w.deciderPhone && <div className="whitespace-nowrap text-gray-800">{w.deciderPhone}</div>}
                    </Cell>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollRegion>
        </section>
      )}
    </div>
  )
}
