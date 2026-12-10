import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getRunOfShowPrint } from '@/lib/event-plans/ros-server'
import { parsePrintView } from '@/lib/event-plans/run-of-show'
import { cn } from '@/lib/utils'
import { guardPlanPage, type PlanRouteRole } from './overview-page'
import { fmtDay } from './overview-format'
import { rosStateText, showDayFor } from './ros-format'
import { RosPrintButton } from './ros-print-button'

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
}
`

const th = 'border-b border-gray-300 px-2 py-1.5 text-left text-xs font-semibold uppercase tracking-wide text-gray-700'
const td = 'border-b border-gray-200 px-2 py-1.5 align-top'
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
              {v.label}
            </Link>
          ))}
        </nav>
        <RosPrintButton />
      </div>

      <header className="flex flex-col gap-1 border-b border-gray-300 pb-3">
        <h1 className="text-xl font-semibold">
          {plan.header.eventName} · Run of show · {data.viewLabel}
        </h1>
        <p className="text-sm text-gray-700">
          {fmtDay(ros.eventDay, { year: true })}
          {ros.range ? ` · ${ros.range}` : ''}
          {ros.location ? ` · ${ros.location}` : ''} · {ros.eventLead.name} runs the day (show caller)
        </p>
        <p className="text-sm text-gray-700">{rosStateText(ros)}</p>
        <p className="text-xs text-gray-600">For adults on the team only. Times are 24-hour.</p>
      </header>

      <section aria-labelledby="p-contacts">
        <h2 id="p-contacts" className="mb-2 text-base font-semibold">
          Contacts on the day
        </h2>
        <ul className={cn('grid grid-cols-1 gap-2 text-sm', firstAid.name ? 'sm:grid-cols-2 md:grid-cols-4' : 'sm:grid-cols-3')}>
          {contacts.map((c) => (
            <li key={c.label} className="min-w-0">
              <div className="text-xs text-gray-600">{c.label}</div>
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
          Schedule{view.kind === 'all' ? '' : ` · ${data.viewLabel}`}
        </h2>
        {rows.length === 0 ? (
          <p className="text-sm text-gray-700">No rows for this copy.</p>
        ) : (
          <div className="ros-scroll relative overflow-x-auto">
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
                    <td className={cn(td, 'whitespace-nowrap')}>
                      {showDayFor(rows, i, ros.eventDay) && <div className="text-gray-700">{fmtDay(r.day)}</div>}
                      <div className="font-semibold">
                        {r.startTime}–{r.endTime}
                      </div>
                    </td>
                    <td className={cn(td, 'whitespace-nowrap')}>{r.minutes} min</td>
                    <th scope="row" className={cn(td, 'text-left font-semibold')}>
                      {r.title}
                    </th>
                    <td className={td}>{r.place ?? ''}</td>
                    <td className={td}>{r.owner ? r.owner.name : <span className="font-semibold text-[#B91C1C]">▲ Not assigned</span>}</td>
                    <td className={td}>{r.support ?? ''}</td>
                    <td className={td}>
                      {r.notes}
                      {r.changedNote && <div className="font-medium text-[#0369A1]">■ Changed · {r.changedNote.toLowerCase()}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {minors.length > 0 && (
        <section aria-labelledby="p-safe">
          <h2 id="p-safe" className="mb-2 text-base font-semibold">
            Under-18s and their supervisors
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
          <div className="ros-scroll relative overflow-x-auto">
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
                    <th scope="row" className={cn(td, 'text-left font-semibold')}>
                      {w.situation}
                    </th>
                    <td className={td}>{w.response}</td>
                    <td className={td}>
                      {w.decider.name}
                      {w.deciderNote ? ` (${w.deciderNote})` : ''}
                      {w.deciderPhone && <div className="whitespace-nowrap text-gray-800">{w.deciderPhone}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  )
}
