'use client'

import { useRef, useState, useTransition } from 'react'
import Link from 'next/link'
import { Pencil, Trash2 } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { ConfirmDialog } from '@/components/tasks/confirm-dialog'
import { kit } from '@/components/ui/kit/styles'
import {
  askTeamsForDebrief, closeDebrief, deleteLesson, lessonToDecision, lessonToTask, remindTeamDebrief, reopenDebrief, setLessonInTemplate,
} from '@/lib/actions/event-plan-debrief'
import { formatMoney } from '@/lib/event-plans/budget'
import { fmtPlanClock, offsetLabel } from '@/lib/event-plans/dates'
import {
  GOAL_STATUS_META, LATENESS_META, LESSON_KIND_LABEL, latenessWords, saveTemplateNote,
  type DebriefBudgetLine, type DebriefLessonRow, type DebriefPageDTO,
} from '@/lib/event-plans/debrief'
import type { TeamDebriefAnswerDTO, TeamDebriefDTO } from '@/lib/event-plans/types'
import { cn } from '@/lib/utils'
import { firstName, fmtDay, fmtIsoDay, plural } from './overview-format'
import { DebriefDetailsDialog, DebriefGoalsDialog, LessonDialog, TeamDebriefDialog } from './debrief-forms'
import { NoBreak } from '@/components/ui/no-break'

const card = 'min-w-0 rounded-xl border border-gray-200 bg-white'
const h2 = 'text-lg font-semibold text-gray-900'
const th = 'border-b border-gray-200 bg-gray-50 px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-gray-600 first:pl-4 last:pr-4'
const td = 'border-b border-gray-100 px-3 py-3 align-middle first:pl-4 last:pr-4'
const num = 'text-right tabular-nums'
const btnPrimary = cn(kit.primary, 'h-11 rounded-lg px-4 text-sm')
const btnSecondary = cn(kit.secondary, 'h-11 rounded-lg px-4 text-sm')
const smallBtn =
  'inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium text-gray-700 hover:bg-gray-100 hover:text-gray-900 disabled:opacity-60'
const linkBtn = 'inline-flex min-h-[44px] items-center text-sm font-semibold text-primary-700 underline underline-offset-2 hover:text-primary-900'

function Pill({ meta, word }: { meta: { shape: string; word: string; className: string }; word?: string }) {
  return (
    <span className={cn('inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-1 text-[13px] font-semibold', meta.className)}>
      <span aria-hidden="true">{meta.shape}{' '}</span>
      <NoBreak>{word ?? meta.word}</NoBreak>
    </span>
  )
}

function Banner({ error, onClose }: { error: string | null; onClose: () => void }) {
  if (!error) return null
  return (
    <div role="alert" className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-semibold text-red-700">
      <span className="min-w-0"><NoBreak>{error}</NoBreak></span>
      <button type="button" onClick={onClose} className="inline-flex min-h-[44px] items-center px-2 underline">
        Dismiss
      </button>
    </div>
  )
}

/** Runs a plan action, refreshes on success, puts its error in the page banner. */
function useRun() {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, after?: () => void) => {
    setError(null)
    startTransition(async () => {
      const r = await fn()
      if (!r.ok) {
        setError((r as { error: string }).error)
        return
      }
      after?.()
      router.refresh()
    })
  }
  return { error, setError, pending, run }
}

type Props = { d: DebriefPageDTO; basePath: string; zone: string; templateSlot: React.ReactNode }

export function DebriefClient({ d, basePath, zone, templateSlot }: Props) {
  const [detailsOpen, setDetailsOpen] = useState(0)
  if (!d.isOpen) return <BeforeEvent d={d} zone={zone} detailsOpen={detailsOpen} setDetailsOpen={setDetailsOpen} />
  // Debrief.dc.html: one column on phones and tablets; two from xl (goals + decisions, timeline + budget, lessons + template).
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <Intro d={d} basePath={basePath} zone={zone} detailsOpen={detailsOpen} setDetailsOpen={setDetailsOpen} />
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <GoalsSection d={d} />
        <DecisionsSection d={d} basePath={basePath} />
      </div>
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-2">
        <TimelineSection d={d} />
        <BudgetSection d={d} basePath={basePath} />
      </div>
      {d.budget && <BudgetLinesSection budget={d.budget} />}
      <TeamsSection d={d} zone={zone} />
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <LessonsSection d={d} />
        {d.canSaveTemplate && templateSlot ? (
          templateSlot
        ) : (
          <section id="save-template" aria-labelledby="dbf-template-h" className="flex min-w-0 scroll-mt-24 flex-col gap-2 rounded-xl border border-sky-200 bg-sky-50 p-4">
            <h2 id="dbf-template-h" className="text-base font-semibold text-sky-900">
              Save as template
            </h2>
            <p className="text-sm text-gray-700">{saveTemplateNote(d)}</p>
          </section>
        )}
      </div>
    </div>
  )
}

/** "Mon 26 Apr 2027, 6 pm CT": the meeting time always carries the plan's zone label. */
function meetingWords(d: DebriefPageDTO, zone: string): string {
  const day = d.heldOn ?? d.meetingDay
  if (!day) return 'Day not set yet'
  return `${fmtDay(day, { year: true })}${d.heldAt ? `, ${fmtPlanClock(d.heldAt, zone, day)}` : ''}`
}

function BeforeEvent({ d, zone, detailsOpen, setDetailsOpen }: { d: DebriefPageDTO; zone: string; detailsOpen: number; setDetailsOpen: (n: number) => void }) {
  return (
    <section aria-labelledby="dbf-before-h" className={cn(card, 'flex flex-col gap-3 p-4 sm:p-5')}>
      <h2 id="dbf-before-h" className={h2}>
        Debrief
      </h2>
      <p className="text-[15px] text-gray-800">
        The debrief opens on {fmtDay(d.opensOn, { year: true })}.
        {d.meetingDay ? ` It's held on ${fmtDay(d.heldOn ?? d.meetingDay, { year: true })}${d.heldAt ? ` at ${fmtPlanClock(d.heldAt, zone, d.heldOn ?? d.meetingDay)}` : ''}.` : ''}
      </p>
      <p className="text-sm text-gray-700">Facilitator: {d.facilitator ? d.facilitator.name : 'not chosen yet'}</p>
      {d.canSetDetails && (
        <>
          <button type="button" onClick={() => setDetailsOpen(detailsOpen + 1)} className={cn(btnSecondary, 'self-start')}>
            Set the facilitator and date
          </button>
          <DebriefDetailsDialog key={detailsOpen} d={d} open={detailsOpen > 0} onClose={() => setDetailsOpen(0)} />
        </>
      )}
    </section>
  )
}

function Intro({ d, basePath, zone, detailsOpen, setDetailsOpen }: { d: DebriefPageDTO; basePath: string; zone: string; detailsOpen: number; setDetailsOpen: (n: number) => void }) {
  const { error, setError, pending, run } = useRun()
  const [confirm, setConfirm] = useState<'close' | 'reopen' | null>(null)
  const facilitator = d.facilitator
    ? `Facilitated by ${d.facilitator.name}${d.facilitator.id === d.eventLead.id ? ' (the event lead)' : ', not the event lead'}`
    : 'No facilitator chosen yet'
  return (
    <section aria-labelledby="dbf-intro-h" className={cn(card, 'flex flex-col gap-3 p-4 sm:p-5')}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id="dbf-intro-h" className={h2}>
            Debrief · <NoBreak>{meetingWords(d, zone)}</NoBreak>
          </h2>
          <p className="text-sm text-gray-700">{facilitator} · team leads and volunteers invited</p>
          <p className="text-sm text-gray-700"><NoBreak>Blame-free</NoBreak>: we look at what happened and what to change, not at who.</p>
          {d.closedAt ? (
            <p className="text-sm font-semibold text-gray-800">
              Closed {fmtIsoDay(d.closedAt, zone)}. The numbers are frozen and the forms are <NoBreak>read-only</NoBreak>.
            </p>
          ) : (
            <p className="text-sm text-gray-700">The numbers below are live until the debrief is closed.</p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href={`${basePath}/debrief/print`} className={btnSecondary}>
            Share summary with funders (PDF)
          </Link>
          {d.canSaveTemplate && (
            <a href="#save-template" className={btnSecondary}>
              Go to Save as template
            </a>
          )}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {d.canSetDetails && (
          <button type="button" onClick={() => setDetailsOpen(detailsOpen + 1)} className={btnSecondary}>
            Edit meeting details
          </button>
        )}
        {d.canClose && (
          <button type="button" onClick={() => setConfirm('close')} className={btnPrimary}>
            Close the debrief
          </button>
        )}
        {d.canReopen && (
          <button type="button" onClick={() => setConfirm('reopen')} className={btnSecondary}>
            Reopen
          </button>
        )}
      </div>
      <Banner error={confirm ? null : error} onClose={() => setError(null)} />
      {d.canSetDetails && <DebriefDetailsDialog key={detailsOpen} d={d} open={detailsOpen > 0} onClose={() => setDetailsOpen(0)} />}
      <ConfirmDialog
        open={confirm === 'close'}
        title="Close the debrief?"
        confirmLabel="Yes, close it"
        pending={pending}
        error={error}
        onCancel={() => setConfirm(null)}
        onConfirm={() => run(() => closeDebrief({ planId: d.planId }), () => setConfirm(null))}
      >
        <ul className="list-disc space-y-1.5 pl-5 text-[15px] text-gray-700">
          <li>The guest and budget numbers are frozen as they are now.</li>
          <li>The Debrief milestone is marked done.</li>
          <li>Team forms, goals and lessons can no longer be changed. Only an admin can reopen it.</li>
        </ul>
      </ConfirmDialog>
      <ConfirmDialog
        open={confirm === 'reopen'}
        title="Reopen the debrief?"
        description="The numbers go live again and the forms, goals and lessons can be changed. The Debrief milestone stays done."
        confirmLabel="Yes, reopen it"
        pending={pending}
        error={error}
        onCancel={() => setConfirm(null)}
        onConfirm={() => run(() => reopenDebrief({ planId: d.planId }), () => setConfirm(null))}
      />
    </section>
  )
}

// ============================================
// 1 · Goals vs results
// ============================================

function GoalsSection({ d }: { d: DebriefPageDTO }) {
  const [open, setOpen] = useState(0)
  return (
    <section aria-labelledby="dbf-goals-h" className={cn(card, 'overflow-hidden')}>
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:px-5">
        <h2 id="dbf-goals-h" className={h2}>
          1 · Goals vs results
        </h2>
        {d.canEditPlanLevel && (
          <button type="button" onClick={() => setOpen(open + 1)} className={btnSecondary}>
            Edit goals
          </button>
        )}
      </div>
      {d.numbers.frozen && <p className="px-4 pb-3 text-sm text-gray-700 sm:px-5">Results frozen when the debrief was closed.</p>}
      <div className="relative hidden xl:block">
        <table className="w-full border-collapse text-sm">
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
            {d.goals.map((g) => (
              <tr key={g.id}>
                <th scope="row" className={cn(td, 'text-left font-semibold text-gray-900')}><NoBreak>{g.measure}</NoBreak></th>
                <td className={cn(td, num)}>{g.goal || '—'}</td>
                <td className={cn(td, num, 'font-semibold')}>{g.result || '—'}</td>
                <td className={td}><Pill meta={GOAL_STATUS_META[g.status]} /></td>
                <td className={cn(td, 'text-gray-700')}><NoBreak>{g.note ?? ''}</NoBreak></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="flex flex-col border-t border-gray-100 xl:hidden">
        {d.goals.map((g) => (
          <li key={g.id} className="flex flex-col gap-1.5 border-b border-gray-100 px-4 py-3 last:border-b-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-gray-900"><NoBreak>{g.measure}</NoBreak></span>
              <Pill meta={GOAL_STATUS_META[g.status]} />
            </div>
            <div className="text-sm text-gray-800">
              Goal {g.goal || '—'} · Result <span className="font-semibold">{g.result || '—'}</span>
            </div>
            {g.note && <div className="text-sm text-gray-700"><NoBreak>{g.note}</NoBreak></div>}
          </li>
        ))}
      </ul>
      {d.canEditPlanLevel && <DebriefGoalsDialog key={open} d={d} open={open > 0} onClose={() => setOpen(0)} />}
    </section>
  )
}

function DecisionsSection({ d, basePath }: { d: DebriefPageDTO; basePath: string }) {
  return (
    <section aria-labelledby="dbf-dec-h" className={cn(card, 'flex flex-col gap-2 p-4 sm:p-5')}>
        <h2 id="dbf-dec-h" className="text-base font-semibold text-gray-900">
          Decisions log <span className="text-sm font-normal text-gray-600">· carried from planning</span>
        </h2>
        {d.decisions.length === 0 ? (
          <p className="text-sm text-gray-700">No decisions were logged.</p>
        ) : (
          <ul className="flex flex-col gap-2 text-sm">
            {d.decisions.map((x) => (
              <li key={x.id} className="min-w-0">
                <span className="font-medium text-gray-900"><NoBreak>{x.decision}</NoBreak></span>
                <span className="text-gray-700"> · {fmtDay(x.decidedOn, { short: true })} · decided by {firstName(x.decidedBy)}</span>
              </li>
            ))}
          </ul>
        )}
        {d.decisionsTotal > 0 && (
          <Link href={`${basePath}/check-in#decisions`} className={linkBtn}>
            <span>Open the full log<NoBreak>{d.decisionsTotal > d.decisions.length ? ` (${d.decisionsTotal})` : ''}</NoBreak> →</span>
          </Link>
        )}
    </section>
  )
}

// ============================================
// 2 · Timeline & logistics
// ============================================

function TimelineSection({ d }: { d: DebriefPageDTO }) {
  return (
    <section aria-labelledby="dbf-time-h" className={cn(card, 'p-4 sm:p-5')}>
      <h2 id="dbf-time-h" className={h2}>
        2 · Timeline &amp; logistics
      </h2>
      {d.timeline.length === 0 ? (
        <p className="mt-2 text-sm text-gray-700">This plan has no dated milestones.</p>
      ) : (
        <ul className="mt-3 flex flex-col">
          {d.timeline.map((t, i) => (
            <li key={`${t.name}-${i}`} className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 py-2.5 last:border-b-0">
              <div className="min-w-0">
                <div className="font-semibold text-gray-900">{t.name}</div>
                <div className="text-sm text-gray-700">
                  Due {fmtDay(t.dueDay)}
                  <NoBreak>{t.doneDay ? ` · done ${fmtDay(t.doneDay)}` : ''}</NoBreak>
                </div>
              </div>
              <Pill meta={LATENESS_META[t.status]} word={latenessWords(t.status, t.lateDays)} />
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-sm font-semibold text-gray-800">
        {d.tasksDone} of {plural(d.tasksTotal, 'task')} done
        {d.tasksClosed > 0 ? ` · ${d.tasksClosed} closed as not needed` : ''}
      </p>
    </section>
  )
}

// ============================================
// 3 · Budget
// ============================================

function diff(planned: number, actual: number) {
  return formatMoney(actual - planned, { sign: true })
}

type MoneyRow = { key: string; label: string; note?: string | null; planned: number; actual: number; sign?: boolean; total?: boolean }

/**
 * Planned / Actual / Difference rows. From sm up: a table (it scrolls inside its own box if the column is narrow).
 * Below sm (phones, 360-412px): stacked cards, the three amounts side by side under the line name, so Actual is
 * never off-screen.
 */
function MoneyTable({ caption, rows, minWidth }: { caption?: string; rows: MoneyRow[]; minWidth: string }) {
  const money = (cents: number, sign?: boolean) => formatMoney(cents, { sign: Boolean(sign) })
  return (
    <div className="min-w-0">
      {caption && <h3 className="px-1 pb-2 text-sm font-semibold text-gray-900 sm:hidden"><NoBreak>{caption}</NoBreak></h3>}
      <ul className="flex flex-col rounded-lg border border-gray-200 sm:hidden" aria-label={caption}>
        {rows.map((r) => (
          <li key={r.key} className={cn('flex flex-col gap-1.5 border-b border-gray-100 px-3 py-2.5 last:border-b-0', r.total && 'bg-gray-50')}>
            <div className="min-w-0">
              <div className="break-words font-semibold text-gray-900"><NoBreak>{r.label}</NoBreak></div>
              {r.note && <div className="break-words text-xs text-gray-700"><NoBreak>{r.note}</NoBreak></div>}
            </div>
            <dl className="grid grid-cols-3 gap-2 text-sm">
              {(
                [
                  ['Planned', money(r.planned, r.sign)],
                  ['Actual', money(r.actual, r.sign)],
                  ['Difference', diff(r.planned, r.actual)],
                ] as const
              ).map(([k, v]) => (
                <div key={k} className="min-w-0">
                  <dt className="text-xs text-gray-600">{k}</dt>
                  <dd className={cn('tabular-nums text-gray-900', (k === 'Actual' || r.total) && 'font-semibold')}>{v}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
      <div className="ros-scroll relative hidden overflow-x-auto rounded-lg border border-gray-200 sm:block">
        <table className={cn('w-full border-collapse text-sm', minWidth)}>
          {caption && <caption className="bg-white px-4 py-2 text-left text-sm font-semibold text-gray-900"><NoBreak>{caption}</NoBreak></caption>}
          <thead>
            <tr>
              <th scope="col" className={th}>Line</th>
              <th scope="col" className={cn(th, num)}>Planned</th>
              <th scope="col" className={cn(th, num)}>Actual</th>
              <th scope="col" className={cn(th, num)}>Difference</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <th scope="row" className={cn(td, 'text-left font-semibold text-gray-900', r.total && 'bg-gray-50')}>
                  <NoBreak>{r.label}</NoBreak>
                  {r.note && <div className="text-xs font-normal text-gray-700"><NoBreak>{r.note}</NoBreak></div>}
                </th>
                <td className={cn(td, num, r.total && 'bg-gray-50 font-semibold')}>{money(r.planned, r.sign)}</td>
                <td className={cn(td, num, r.total && 'bg-gray-50 font-semibold')}>{money(r.actual, r.sign)}</td>
                <td className={cn(td, num, r.total && 'bg-gray-50 font-semibold')}>{diff(r.planned, r.actual)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function lineRows(lines: DebriefBudgetLine[], totalLabel: string): MoneyRow[] {
  const p = lines.reduce((s, l) => s + l.plannedCents, 0)
  const a = lines.reduce((s, l) => s + l.actualCents, 0)
  return [
    ...lines.map((l) => ({ key: l.id, label: l.name, note: l.note, planned: l.plannedCents, actual: l.actualCents })),
    { key: 'total', label: totalLabel, planned: p, actual: a, total: true },
  ]
}

function BudgetSection({ d, basePath }: { d: DebriefPageDTO; basePath: string }) {
  const n = d.numbers
  const has = n.plannedCostCents !== null && n.actualCostCents !== null && n.plannedIncomeCents !== null && n.actualIncomeCents !== null
  return (
    <section aria-labelledby="dbf-budget-h" className={cn(card, 'flex flex-col gap-4 p-4 sm:p-5')}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="dbf-budget-h" className={h2}>
          3 · Budget
        </h2>
        <Link href={`${basePath}/budget`} className={linkBtn}>
          Open the Budget page →
        </Link>
      </div>
      {!has ? (
        <p className="text-sm text-gray-700">Admins, the event lead, the budget approver and team leads see the budget here.</p>
      ) : (
        <>
          <MoneyTable
            minWidth="min-w-[400px]"
            rows={[
              { key: 'costs', label: 'Costs', planned: n.plannedCostCents!, actual: n.actualCostCents! },
              { key: 'income', label: 'Income', planned: n.plannedIncomeCents!, actual: n.actualIncomeCents! },
              {
                key: 'balance',
                label: 'Balance',
                planned: n.plannedIncomeCents! - n.plannedCostCents!,
                actual: n.actualIncomeCents! - n.actualCostCents!,
                sign: true,
              },
            ]}
          />
          <p className="text-xs text-gray-600">Actual = spent for costs and received for income<NoBreak>{n.frozen ? ', as frozen when the debrief closed' : ''}</NoBreak>.</p>
          {d.budget && d.budget.biggest.length > 0 && (
            <div>
              <h3 className="text-base font-semibold text-gray-900">Biggest differences</h3>
              <ul className="mt-2 flex flex-col gap-1.5 text-sm">
                {d.budget.biggest.map((l) => {
                  const over = l.actualCents - l.plannedCents
                  return (
                    <li key={l.id} className="min-w-0 break-words text-gray-800">
                      <span className="font-semibold text-gray-900">{l.name}</span> {formatMoney(Math.abs(over))} {over > 0 ? 'over' : 'under'}
                      <NoBreak>{l.note ? `: ${l.note}` : ''}</NoBreak>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  )
}

/** "Budget by line": its own full-width card, open by default (Debrief.dc.html), costs and income side by side from xl. */
function BudgetLinesSection({ budget }: { budget: NonNullable<DebriefPageDTO['budget']> }) {
  const [open, setOpen] = useState(true)
  return (
    <section aria-labelledby="dbf-lines-h" className={cn(card, 'flex flex-col gap-3 p-4 sm:p-5')}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 id="dbf-lines-h" className="text-base font-semibold text-gray-900">
            Budget by line
          </h2>
          <p className="text-sm text-gray-700">The same lines as the Budget page.</p>
        </div>
        <button type="button" aria-expanded={open} aria-controls="dbf-lines-body" onClick={() => setOpen(!open)} className={linkBtn}>
          <NoBreak>{open ? 'Hide the lines' : 'Show the lines'}</NoBreak>
        </button>
      </div>
      <div id="dbf-lines-body" className={cn('grid-cols-1 items-start gap-4 xl:grid-cols-2', open ? 'grid' : 'hidden')}>
        <MoneyTable caption="Costs" rows={lineRows(budget.costs, 'Total costs')} minWidth="min-w-[440px]" />
        <MoneyTable caption="Income" rows={lineRows(budget.income, 'Total income')} minWidth="min-w-[440px]" />
      </div>
    </section>
  )
}

// ============================================
// 4 · Feedback from each team
// ============================================

function Answers({ a }: { a: Pick<TeamDebriefAnswerDTO, 'wentWell' | 'toChange' | 'toKeep' | 'numbersNote'> | null }) {
  const rows: [string, string | null | undefined][] = [
    ['What went well', a?.wentWell],
    ['What to change', a?.toChange],
    ['What to keep', a?.toKeep],
  ]
  if (a?.numbersNote) rows.push(['A number worth noting', a.numbersNote])
  return (
    <dl className="flex flex-col gap-2 text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="min-w-0">
          <dt className="font-semibold text-gray-900">{k}</dt>
          <dd className={cn('whitespace-pre-line break-words', v ? 'text-gray-800' : 'text-gray-600')}><NoBreak>{v || 'Not answered yet'}</NoBreak></dd>
        </div>
      ))}
    </dl>
  )
}

function TeamCard({ d, t, zone, onRun }: { d: DebriefPageDTO; t: TeamDebriefDTO; zone: string; onRun: ReturnType<typeof useRun> }) {
  const [open, setOpen] = useState(0)
  const btnRef = useRef<HTMLButtonElement>(null)
  const mine = d.mine[t.teamId] ?? null
  const isLead = t.lead.id === d.viewerId
  const leadFirst = firstName(t.lead.name)
  return (
    <li id={`team-${t.teamId}`} className="scroll-mt-24 rounded-xl border border-gray-200 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-gray-900">{t.teamName}</h3>
          <p className="text-sm text-gray-700">
            {t.lead.name}
            {t.state === 'IN' && t.leadAnswer?.submittedAt ? ` · sent ${fmtIsoDay(t.leadAnswer.submittedAt, zone)}` : ''}
            {t.state === 'WAITING' && d.askedAt ? ` · form sent ${fmtIsoDay(d.askedAt, zone)}` : ''}
          </p>
        </div>
        {t.state === 'IN' ? (
          <Pill meta={{ shape: '✓', word: 'In', className: 'bg-[#F0FDF4] text-[#15803D]' }} />
        ) : (
          <Pill meta={{ shape: '◷', word: `Waiting on ${leadFirst}`, className: 'bg-[#FFFBEB] text-[#B45309]' }} />
        )}
      </div>
      <div className="mt-3">
        <Answers a={t.leadAnswer} />
      </div>
      {t.others.length > 0 && (
        <div className="mt-3 border-t border-gray-100 pt-3">
          <h4 className="text-sm font-semibold text-gray-900">Also from the team</h4>
          <ul className="mt-2 flex flex-col gap-3">
            {t.others.map((o) => (
              <li key={o.userId} className="min-w-0">
                <p className="text-sm font-medium text-gray-800">{o.name}</p>
                <Answers a={o} />
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {t.canAnswer && (
          <button ref={btnRef} type="button" onClick={() => setOpen(open + 1)} className={mine?.submittedAt ? btnSecondary : btnPrimary}>
            <NoBreak>{mine?.submittedAt ? 'Edit your answer' : mine ? 'Finish your answer' : 'Fill in your answer'}</NoBreak>
          </button>
        )}
        {mine && !mine.submittedAt && t.canAnswer && <span className="text-sm text-gray-700">Draft saved, not sent yet.</span>}
        {t.canRemind && (
          <button type="button" disabled={onRun.pending} onClick={() => onRun.run(() => remindTeamDebrief({ teamId: t.teamId }))} className={btnSecondary}>
            Send {leadFirst} a reminder
          </button>
        )}
        {t.state === 'WAITING' && t.lastReminderAt && <span className="text-sm text-gray-700">Last reminder {fmtIsoDay(t.lastReminderAt, zone)}</span>}
      </div>
      {t.canAnswer && (
        <TeamDebriefDialog
          key={open}
          teamId={t.teamId}
          teamName={t.teamName}
          eventName={d.eventName}
          isLead={isLead}
          answer={mine}
          open={open > 0}
          onClose={() => setOpen(0)}
        />
      )}
    </li>
  )
}

function TeamsSection({ d, zone }: { d: DebriefPageDTO; zone: string }) {
  const onRun = useRun()
  const inCount = d.teams.filter((t) => t.state === 'IN').length
  return (
    <section aria-labelledby="dbf-teams-h" className={cn(card, 'flex flex-col gap-3 p-4 sm:p-5')}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="dbf-teams-h" className={h2}>
          4 · Feedback from each team
        </h2>
        {d.canAsk && (
          <button type="button" disabled={onRun.pending} onClick={() => onRun.run(() => askTeamsForDebrief({ planId: d.planId }))} className={btnPrimary}>
            Ask teams for feedback
          </button>
        )}
      </div>
      <p className="text-sm text-gray-700">
        Each lead fills in a short form with 3 questions. Adults on the team can answer the same form. {inCount} of {plural(d.teams.length, 'team')} in.
        {d.askedAt ? ` Teams asked ${fmtIsoDay(d.askedAt, zone)}.` : ''}
      </p>
      <Banner error={onRun.error} onClose={() => onRun.setError(null)} />
      {d.teams.length === 0 ? (
        <p className="text-sm text-gray-700">This plan has no teams.</p>
      ) : (
        <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {d.teams.map((t) => (
            <TeamCard key={t.teamId} d={d} t={t} zone={zone} onRun={onRun} />
          ))}
        </ul>
      )}
    </section>
  )
}

// ============================================
// 5 · Lessons
// ============================================

function lessonLine(l: DebriefLessonRow): string {
  const team = l.teamName ? ` · ${l.teamName}` : ''
  if (l.kind === 'TASK_NOTE') return `Note on "${l.taskTitle ?? 'a task'}"${team}`
  if (l.kind === 'NEW_TASK') return `New task for ${l.offsetDays !== null ? offsetLabel(l.offsetDays).toLowerCase() : 'later'}${team}`
  return `Decision${team}`
}

function LessonsSection({ d }: { d: DebriefPageDTO }) {
  const onRun = useRun()
  // n remounts the form fresh for each opening; the dialog stays mounted while closing so focus goes back.
  const [edit, setEdit] = useState<{ n: number; open: boolean; lesson?: DebriefLessonRow }>({ n: 0, open: false })
  const [del, setDel] = useState<DebriefLessonRow | null>(null)
  // The tick shows at once; it goes back if the save fails (the error is in the banner).
  const [ticks, setTicks] = useState<Record<string, boolean>>({})
  const tick = (l: DebriefLessonRow, on: boolean) => {
    setTicks((t) => ({ ...t, [l.id]: on }))
    onRun.run(async () => {
      const r = await setLessonInTemplate({ lessonId: l.id, includeInTemplate: on })
      if (!r.ok) setTicks((t) => ({ ...t, [l.id]: !on }))
      return r
    })
  }
  return (
    <section aria-labelledby="dbf-lessons-h" className={cn(card, 'flex flex-col gap-3 p-4 sm:p-5')}>
      <h2 id="dbf-lessons-h" className={h2}>
        5 · What to change: lessons for next time
      </h2>
      <p className="text-sm text-gray-700">Ticked lessons become notes on the template, next to the task they belong to.</p>
      <Banner error={del ? null : onRun.error} onClose={() => onRun.setError(null)} />
      {d.lessons.length === 0 ? (
        <p className="text-sm text-gray-700">No lessons yet.</p>
      ) : (
        <ul className="flex flex-col">
          {d.lessons.map((l) => {
            const ticked = ticks[l.id] ?? l.includeInTemplate
            const boxId = `dbf-lesson-${l.id}`
            return (
              <li key={l.id} className="flex flex-col gap-1 border-b border-gray-100 py-3 last:border-b-0">
                <label htmlFor={boxId} className={cn('flex min-h-[44px] items-start gap-3', l.canEdit && 'cursor-pointer')}>
                  <input
                    id={boxId}
                    type="checkbox"
                    checked={ticked}
                    disabled={!l.canEdit || onRun.pending}
                    onChange={(e) => tick(l, e.target.checked)}
                    className="mt-0.5 h-5 w-5 flex-none accent-primary-700"
                    aria-describedby={`${boxId}-what`}
                  />
                  <span className="min-w-0">
                    <span className="block break-words font-medium text-gray-900">
                      <span className="sr-only">Use in template: </span>
                      <NoBreak>{l.text}</NoBreak>
                    </span>
                    <span id={`${boxId}-what`} className="block text-sm text-gray-700">
                      <NoBreak>{lessonLine(l)}</NoBreak>
                      {!ticked && ' · not used in the template'}
                    </span>
                    {l.taskId && <span className="block text-sm font-semibold text-[#15803D]">✓ Made a task for the team lead</span>}
                    {l.decisionId && <span className="block text-sm font-semibold text-[#15803D]">✓ Logged as a decision</span>}
                  </span>
                </label>
                {(l.canEdit || l.canMakeTask || l.canLogDecision) && (
                  <div className="flex flex-wrap items-center gap-x-1 gap-y-1 pl-8">
                    {l.canMakeTask && (
                      <button type="button" disabled={onRun.pending} onClick={() => onRun.run(() => lessonToTask({ lessonId: l.id }))} className={smallBtn}>
                        Make it a task now
                      </button>
                    )}
                    {l.canLogDecision && (
                      <button type="button" disabled={onRun.pending} onClick={() => onRun.run(() => lessonToDecision({ lessonId: l.id }))} className={smallBtn}>
                        Log as decision
                      </button>
                    )}
                    {l.canEdit && (
                      <>
                        <button type="button" onClick={() => setEdit({ n: edit.n + 1, open: true, lesson: l })} className={smallBtn}>
                          <Pencil aria-hidden="true" className="h-4 w-4" />
                          Edit<span className="sr-only"> lesson: <NoBreak>{l.text}</NoBreak></span>
                        </button>
                        <button type="button" onClick={() => setDel(l)} className={cn(smallBtn, 'text-red-700 hover:bg-red-50 hover:text-red-800')}>
                          <Trash2 aria-hidden="true" className="h-4 w-4" />
                          Delete<span className="sr-only"> lesson: <NoBreak>{l.text}</NoBreak></span>
                        </button>
                      </>
                    )}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {d.canAddLesson && (
        <button type="button" onClick={() => setEdit({ n: edit.n + 1, open: true })} className={cn(btnSecondary, 'self-start')}>
          Add a lesson
        </button>
      )}
      {edit.n > 0 && <LessonDialog key={edit.n} d={d} lesson={edit.lesson} open={edit.open} onClose={() => setEdit((e) => ({ ...e, open: false }))} />}
      <ConfirmDialog
        open={del !== null}
        title="Delete this lesson?"
        description="Any task or decision already made from it stays."
        confirmLabel="Yes, delete it"
        danger
        pending={onRun.pending}
        error={onRun.error}
        onCancel={() => setDel(null)}
        onConfirm={() => del && onRun.run(() => deleteLesson({ lessonId: del.id }), () => setDel(null))}
      />
    </section>
  )
}
