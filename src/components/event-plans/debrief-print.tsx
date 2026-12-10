import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getDebriefForViewer } from '@/lib/event-plans/debrief-server'
import { GOAL_STATUS_META, LATENESS_META, funderSummary, latenessWords } from '@/lib/event-plans/debrief'
import { formatMoney } from '@/lib/event-plans/budget'
import { cn } from '@/lib/utils'
import { guardPlanPage, type PlanRouteRole } from './overview-page'
import { fmtDay, plural } from './overview-format'
import { RosPrintButton } from './ros-print-button'
import { NoBreak } from '@/components/ui/no-break'

/**
 * /{role}/plans/[planId]/debrief/print: "Share summary with funders (PDF)". It may leave the organization, so it
 * holds only what funderSummary lets through (SPEC P3-8): goals, the timeline summary, budget TOTALS and the
 * lessons. No team answers, no decisions, no budget lines, no names except the event lead's (free text is
 * scrubbed of every plan person's and guest's name, emails and phones). Built on the server: the names used
 * for scrubbing never reach the browser. Adults on the plan only.
 */

const PRINT_CSS = `
@media print {
  @page { margin: 14mm; }
  body { background: #fff !important; }
  body * { visibility: hidden !important; }
  #debrief-print, #debrief-print * { visibility: visible !important; }
  #debrief-print { position: absolute; left: 0; top: 0; width: 100%; padding: 0; }
  #debrief-print .no-print { display: none !important; }
  #debrief-print tr, #debrief-print li, #debrief-print h2 { break-inside: avoid; }
  #debrief-print h2 { break-after: avoid; }
  #debrief-print .print-scroll { overflow: visible !important; }
}
`

const th = 'border-b border-gray-300 px-2 py-1.5 text-left text-xs font-semibold uppercase tracking-wide text-gray-700'
const td = 'border-b border-gray-200 px-2 py-1.5 align-top'
const num = 'text-right tabular-nums'

export async function DebriefPrintPage({ planId, role }: { planId: string; role: PlanRouteRole }) {
  const { viewer, plan } = await guardPlanPage(role, planId, { sub: '/debrief/print' })
  if (plan.kind === 'minor') return null
  const loaded = await getDebriefForViewer(planId, viewer)
  if (!loaded) notFound()
  const s = funderSummary(loaded.debrief, loaded.names)
  const t = s.totals
  const done = s.timeline.filter((x) => x.status !== 'OPEN')
  const onTime = done.filter((x) => x.status === 'ON_TIME').length

  return (
    <div id="debrief-print" className="mx-auto flex max-w-4xl min-w-0 flex-col gap-5 bg-white p-4 text-gray-900 sm:p-6">
      <style dangerouslySetInnerHTML={{ __html: PRINT_CSS }} />
      <div className="no-print flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link href={`${plan.header.basePath}/debrief`} className="inline-flex min-h-[44px] items-center text-sm font-semibold text-primary-700 hover:underline">
          ← Back to the debrief
        </Link>
        <RosPrintButton />
      </div>
      <p className="no-print rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm text-gray-700 print:hidden">
        This summary is safe to share outside the team: it leaves out team answers, decisions, budget lines and people&apos;s names.
      </p>

      <header className="flex flex-col gap-1 border-b border-gray-300 pb-3">
        <h1 className="text-xl font-semibold">{s.eventName} · Summary</h1>
        <p className="text-sm text-gray-700">
          {fmtDay(s.eventDay, { year: true })} · Event lead: {s.eventLeadName}
        </p>
        <p className="text-sm text-gray-700">{s.closed ? 'Final figures.' : 'Figures as of today; the debrief is not closed yet.'}</p>
      </header>

      <section aria-labelledby="fp-goals">
        <h2 id="fp-goals" className="mb-2 text-base font-semibold">
          Goals and results
        </h2>
        <div className="print-scroll relative overflow-x-auto">
          <table className="w-full min-w-[520px] border-collapse text-sm">
            <thead>
              <tr>
                <th scope="col" className={th}>Measure</th>
                <th scope="col" className={cn(th, num)}>Goal</th>
                <th scope="col" className={cn(th, num)}>Result</th>
                <th scope="col" className={th}>vs goal</th>
                <th scope="col" className={th}>Note</th>
              </tr>
            </thead>
            <tbody>
              {s.goals.map((g, i) => (
                <tr key={i}>
                  <th scope="row" className={cn(td, 'text-left font-semibold')}><NoBreak>{g.measure}</NoBreak></th>
                  <td className={cn(td, num)}>{g.goal || '—'}</td>
                  <td className={cn(td, num)}>{g.result || '—'}</td>
                  <td className={cn(td, 'whitespace-nowrap')}>
                    <span aria-hidden="true"><NoBreak>{GOAL_STATUS_META[g.status].shape}</NoBreak> </span>
                    <NoBreak>{GOAL_STATUS_META[g.status].word}</NoBreak>
                  </td>
                  <td className={td}><NoBreak>{g.note ?? ''}</NoBreak></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="fp-time">
        <h2 id="fp-time" className="mb-2 text-base font-semibold">
          Timeline
        </h2>
        <p className="mb-2 text-sm text-gray-800">
          {s.tasksDone} of {plural(s.tasksTotal, 'task')} done · {onTime} of {plural(done.length, 'milestone')} done on time.
        </p>
        <ul className="flex flex-col gap-1 text-sm">
          {s.timeline.map((x, i) => (
            <li key={i}>
              <span className="font-medium">{x.name}</span> · due {fmtDay(x.dueDay)} ·{' '}
              <span aria-hidden="true"><NoBreak>{LATENESS_META[x.status].shape}</NoBreak> </span>
              <NoBreak>{latenessWords(x.status, x.lateDays)}</NoBreak>
            </li>
          ))}
        </ul>
      </section>

      {t && (
        <section aria-labelledby="fp-budget">
          <h2 id="fp-budget" className="mb-2 text-base font-semibold">
            Budget
          </h2>
          <div className="print-scroll relative overflow-x-auto">
            <table className="w-full min-w-[420px] border-collapse text-sm">
              <thead>
                <tr>
                  <th scope="col" className={th}></th>
                  <th scope="col" className={cn(th, num)}>Planned</th>
                  <th scope="col" className={cn(th, num)}>Actual</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row" className={cn(td, 'text-left font-semibold')}>Costs</th>
                  <td className={cn(td, num)}>{formatMoney(t.plannedCostCents)}</td>
                  <td className={cn(td, num)}>{formatMoney(t.actualCostCents)}</td>
                </tr>
                <tr>
                  <th scope="row" className={cn(td, 'text-left font-semibold')}>Income</th>
                  <td className={cn(td, num)}>{formatMoney(t.plannedIncomeCents)}</td>
                  <td className={cn(td, num)}>{formatMoney(t.actualIncomeCents)}</td>
                </tr>
                <tr>
                  <th scope="row" className={cn(td, 'text-left font-semibold')}>Balance</th>
                  <td className={cn(td, num)}>{formatMoney(t.plannedIncomeCents - t.plannedCostCents, { sign: true })}</td>
                  <td className={cn(td, num, 'font-semibold')}>{formatMoney(t.actualIncomeCents - t.actualCostCents, { sign: true })}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section aria-labelledby="fp-lessons">
        <h2 id="fp-lessons" className="mb-2 text-base font-semibold">
          What we will change next time
        </h2>
        {s.lessons.length === 0 ? (
          <p className="text-sm text-gray-700">No lessons recorded yet.</p>
        ) : (
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {s.lessons.map((l, i) => (
              <li key={i}>
                <NoBreak>{l.text}</NoBreak>
                {l.teamName ? <span className="text-gray-700"> · {l.teamName}</span> : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
