'use client'

import { useRef, useState } from 'react'
import { kit } from '@/components/ui/kit/styles'
import {
  COST_STATUS_META, INCOME_STATUS_META, costStatusWords, formatMoney, lineBar, withWeekdays,
  type BudgetDTO, type BudgetLineDTO, type IncomeType,
} from '@/lib/event-plans/budget'
import type { PlanMilestoneDTO, TeamStatusValue } from '@/lib/event-plans/types'
import { cn } from '@/lib/utils'
import { StatusPill } from './status-pill'
import { ApproverForm, DecideDialog, LineDialog, type LineDialogState } from './budget-forms'
import { daysBetween, firstName, fmtDay, fmtIsoDay, plural } from './overview-format'
import { nb, NoBreak } from '@/components/ui/no-break'

export type BudgetSummary = {
  today: string
  team: { name: string; status: TeamStatusValue; lead: string; statusNote: string | null } | null
  milestone: PlanMilestoneDTO | null
  overdueTasks: { title: string; dueDay: string | null }[]
  /** Open tasks still to do before the milestone (not overdue yet). */
  upcomingTasks: { title: string; dueDay: string | null }[]
  teams: { id: string; name: string }[]
  /** Places at the event, when known. */
  capacity: number | null
  /** Phase 3 (GUESTS, from guestCounts): REGISTERED guests, of them under 18, and the public price note. */
  registered?: number | null
  minorsRegistered?: number | null
  priceNote?: string | null
}

/** An income line for under-18 places ("Under-18 places", "Youth tickets"): it gets "○ 29 registered". */
const MINOR_PLACES_RE = /under[-\u2011 ]18|youth/i

function minorPlacesNote(name: string, minors: number | null | undefined): string {
  return minors !== null && minors !== undefined && MINOR_PLACES_RE.test(name) ? ` · ○ ${minors} registered` : ''
}

/** A line action; `el` is the button pressed, so closing the dialog it opens (Esc too) puts focus back there. */
type OnLine = (l: BudgetLineDTO, el: HTMLElement | null) => void

const pill = 'inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-[13px] font-semibold'
const th = 'border-b border-gray-200 bg-gray-50 px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-gray-600 first:pl-4 last:pr-4'
const td = 'border-b border-gray-100 px-3 py-3.5 align-middle first:pl-4 last:pr-4'
const tdTotal = 'bg-gray-50 px-3 py-3.5 first:pl-4 last:pr-4'
const num = 'text-right tabular-nums'

function Bar({ pctValue, color }: { pctValue: number; color: string }) {
  return (
    <div aria-hidden="true" className="mt-2.5 h-1.5 rounded-full bg-gray-200">
      <div className="h-1.5 rounded-full" style={{ width: `${Math.min(100, Math.max(0, pctValue))}%`, background: color }} />
    </div>
  )
}

function Card({ title, value, children, valueClass }: { title: string; value: string; children?: React.ReactNode; valueClass?: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-gray-200 bg-white p-4">
      <div className="text-[13px] text-gray-600"><NoBreak>{title}</NoBreak></div>
      <div className={cn('mt-1 text-[26px] font-bold tabular-nums text-gray-900', valueClass)}>{value}</div>
      {children}
    </div>
  )
}

function MoneyCards({ b }: { b: BudgetDTO }) {
  const t = b.totals
  const short = t.balanceCents < 0
  return (
    <div className="grid grid-cols-1 gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr))]">
      <Card title="Planned" value={formatMoney(t.plannedCents)}>
        <div className="mt-1.5 text-[13px] text-gray-600">
          {plural(t.costLines, 'line')}
          {t.contingencyCents > 0 ? `, incl. ${t.contingencyPct}% contingency` : ''}
        </div>
      </Card>
      <Card title="Committed" value={formatMoney(t.committedCents)}>
        <Bar pctValue={t.committedPct} color="#0369A1" />
        <div className="mt-1.5 text-[13px] text-gray-600">{t.committedPct}% of plan</div>
      </Card>
      <Card title="Spent" value={formatMoney(t.spentCents)}>
        <Bar pctValue={t.spentPct} color="#0369A1" />
        <div className="mt-1.5 text-[13px] text-gray-600">{t.spentPct}% of plan</div>
      </Card>
      <Card title="Income (sponsors + tickets)" value={formatMoney(t.incomeExpectedCents)}>
        <Bar pctValue={t.receivedPct} color="#15803D" />
        <div className="mt-1.5 text-[13px] text-gray-600">{formatMoney(t.incomeReceivedCents)} received so far</div>
      </Card>
      <Card title="Balance" value={formatMoney(t.balanceCents)} valueClass={short ? 'text-[#B91C1C]' : undefined}>
        <div className={cn('mt-1.5 text-[13px] font-medium', short ? 'text-[#B91C1C]' : 'text-[#15803D]')}>
          {short ? (
            <>
              <span aria-hidden="true">▲ </span>Income is short of plan
            </>
          ) : (
            <>
              <span aria-hidden="true">● </span>Income covers the plan
            </>
          )}
        </div>
        <div className="mt-0.5 text-[13px] text-gray-600">Cash today: {formatMoney(t.cashTodayCents)}</div>
      </Card>
    </div>
  )
}

function MilestonePill({ m, today }: { m: PlanMilestoneDTO; today: string }) {
  if (m.done) return <span className={cn(pill, 'bg-[#F0FDF4] text-[#15803D]')}><span aria-hidden="true">●</span> Done</span>
  if (m.overdue) {
    return (
      <span className={cn(pill, 'bg-[#FEF2F2] text-[#B91C1C]')}>
        <span aria-hidden="true">▲</span> Overdue · was due {fmtDay(m.dueDay)}
      </span>
    )
  }
  const away = m.dueDay ? daysBetween(today, m.dueDay) : null
  return (
    <span className={cn(pill, 'bg-gray-100 text-gray-700')}>
      <span aria-hidden="true">○</span> Not due yet{away !== null ? ` · ${away === 0 ? 'due today' : `${plural(away, 'day')} away`}` : ''}
    </span>
  )
}

function SignOff({ b, s }: { b: BudgetDTO; s: BudgetSummary }) {
  if (!s.team && !s.milestone) return null
  const pending = [...b.costs, ...b.income].filter((l) => l.pending)
  return (
    <section aria-labelledby="budget-ms-h" className="flex flex-wrap items-start gap-x-8 gap-y-3 rounded-xl border border-gray-200 bg-white p-4 text-sm">
      <div className="flex min-w-0 flex-[1_1_280px] flex-col gap-1.5">
        {s.milestone && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[13px] text-gray-600">Milestone</span>
            <MilestonePill m={s.milestone} today={s.today} />
          </div>
        )}
        <h2 id="budget-ms-h" className="text-base font-semibold text-gray-900">
          {s.milestone ? `${s.milestone.name}${s.milestone.dueDay ? ` · ${fmtDay(s.milestone.dueDay)}` : ''}` : nb('Budget sign-off')}
        </h2>
        {s.team && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[13px] text-gray-600">{s.team.name} team</span>
            <StatusPill status={s.team.status} size="sm" />
            <span className="text-[13px] text-gray-600">Lead: {s.team.lead}</span>
          </div>
        )}
        {s.team?.statusNote && <p className="text-[13px] text-gray-700"><NoBreak>{s.team.statusNote}</NoBreak></p>}
      </div>
      {(s.overdueTasks.length > 0 || pending.length > 0 || b.totals.balanceCents < 0 || s.upcomingTasks.length > 0) && (
        <div className="flex min-w-0 flex-[1_1_280px] flex-col gap-1.5">
          <div className="text-[13px] font-semibold text-gray-900">Before <NoBreak>sign-off</NoBreak></div>
          <ul className="flex flex-col gap-1.5">
            {s.overdueTasks.map((t) => (
              <li key={t.title}>
                <span className="font-semibold text-[#B91C1C]">
                  <span aria-hidden="true">▲</span> Overdue
                </span>{' '}
                · <NoBreak>{t.title}</NoBreak>
                {t.dueDay ? ` (was due ${fmtDay(t.dueDay)})` : ''}
              </li>
            ))}
            {b.totals.balanceCents < 0 && (
              <li>
                <span className="font-semibold text-[#B45309]">
                  <span aria-hidden="true">◆</span> Blocks <NoBreak>sign-off</NoBreak>
                </span>{' '}
                · Close or accept the {formatMoney(-b.totals.balanceCents)} gap
              </li>
            )}
            {pending.map((l) => (
              <li key={l.id}>
                <span className="font-semibold text-[#B45309]">
                  <span aria-hidden="true">◆</span> Blocks <NoBreak>sign-off</NoBreak>
                </span>{' '}
                · Approve or cut the {formatMoney(l.pending!.overByCents)} extra on {l.name}
              </li>
            ))}
            {s.upcomingTasks.map((t) => (
              <li key={`todo-${t.title}`}>
                <span className="font-semibold text-gray-700">
                  <span aria-hidden="true">○</span> To do
                </span>{' '}
                · <NoBreak>{t.title}</NoBreak>
                {t.dueDay ? ` (due ${fmtDay(t.dueDay)})` : ''}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

function CostStatus({ l, b, today, onDecide }: { l: BudgetLineDTO; b: BudgetDTO; today: string; onDecide: OnLine }) {
  const meta = COST_STATUS_META[l.status]
  const notes: string[] = []
  if (l.pending) {
    const asked = l.status === 'WAITING' ? '' : ` · Asked to go to ${formatMoney(l.pending.newCommittedCents)}`
    notes.push(`${l.pending.reason}${asked} · ${firstName(b.approver.name)} decides`)
  }
  else if (l.status === 'OVER_PLAN' && l.lastDecision?.status === 'APPROVED') {
    notes.push(`Approved${l.lastDecision.decidedBy ? ` by ${firstName(l.lastDecision.decidedBy.name)}` : ''}${l.lastDecision.decidedOn ? `, ${fmtIsoDay(l.lastDecision.decidedOn)}` : ''}`)
  }
  if (!l.pending && l.lastDecision?.status === 'DECLINED' && l.status !== 'OVER_PLAN') {
    notes.push(`Extra declined${l.lastDecision.note ? `: ${l.lastDecision.note}` : ''}`)
  }
  if (l.statusReason) notes.push(l.statusReason)
  if (l.note) notes.push(l.note)
  return (
    <div className="flex min-w-0 flex-col items-start gap-1.5">
      <span className={cn(pill, meta.className)}>
        <span aria-hidden="true">{meta.shape}</span>
        {costStatusWords(l.status, l.overByCents)}
      </span>
      {notes.length > 0 && <div className="text-[13px] text-gray-600"><NoBreak>{withWeekdays(notes.join(' · '), today)}</NoBreak></div>}
      {l.pending?.canDecide && (
        <button type="button" onClick={(e) => onDecide(l, e.currentTarget)} className={cn(kit.quiet, 'min-w-[44px] justify-center text-sm')}>
          Approve or decline
        </button>
      )}
    </div>
  )
}

function LineBarView({ l }: { l: BudgetLineDTO }) {
  const bar = lineBar(l)
  return (
    <div aria-hidden="true" className="relative mt-2 h-2 rounded-full bg-gray-100">
      <div className="absolute left-0 top-0 h-2 rounded-full bg-[#7DD3FC]" style={{ width: `${bar.committed}%` }} />
      <div className="absolute left-0 top-0 h-2 rounded-full bg-[#0369A1]" style={{ width: `${bar.spent}%` }} />
      {bar.over > 0 && <div className="absolute top-0 h-2 rounded-full bg-[#B91C1C]" style={{ left: `${bar.planAt}%`, width: `${bar.over}%` }} />}
      <div className="absolute -top-[3px] h-3.5 w-0.5 bg-gray-900" style={{ left: `${bar.planAt}%` }} />
    </div>
  )
}

function EditButton({ l, onEdit }: { l: BudgetLineDTO; onEdit: OnLine }) {
  if (l.editScope === 'NONE') return null
  return (
    <button type="button" onClick={(e) => onEdit(l, e.currentTarget)} className={cn(kit.quiet, 'min-w-[44px] justify-center text-sm')} aria-label={`Edit ${l.name}`}>
      Edit
    </button>
  )
}

/** "Venue & logistics · Casey Coach" under a line's name. */
function teamOwner(l: BudgetLineDTO): string {
  return `${l.teamName ?? 'No team'} · ${l.owner?.name ?? 'No owner yet'}`
}

/** "Contingency" under the name, unless the name already says it ("Contingency (10%)"). */
function contingencyTag(l: BudgetLineDTO): boolean {
  return l.isContingency && !/contingency/i.test(l.name)
}

function Legend() {
  const item = 'flex items-center gap-1.5'
  return (
    <div className="flex flex-wrap gap-4 px-4 pb-3 text-[13px] text-gray-700">
      <span className={item}>
        <span aria-hidden="true" className="h-3.5 w-0.5 bg-gray-900" />
        Plan
      </span>
      <span className={item}>
        <span aria-hidden="true" className="h-2 w-3.5 rounded-full bg-[#7DD3FC]" />
        Committed
      </span>
      <span className={item}>
        <span aria-hidden="true" className="h-2 w-3.5 rounded-full bg-[#0369A1]" />
        Spent
      </span>
      <span className={item}>
        <span aria-hidden="true" className="h-2 w-3.5 rounded-full bg-[#B91C1C]" />
        Past the plan
      </span>
    </div>
  )
}

function CostLines({ b, today, onAdd, onEdit, onDecide }: { b: BudgetDTO; today: string; onAdd: (el: HTMLElement) => void; onEdit: OnLine; onDecide: OnLine }) {
  const t = b.totals
  const anyEdit = b.costs.some((l) => l.editScope !== 'NONE')
  return (
    <section aria-labelledby="budget-lines-h" className="min-w-0 overflow-hidden rounded-xl border border-gray-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 pb-3 pt-4">
        <h2 id="budget-lines-h" className="text-base font-semibold text-gray-900">
          Budget lines
        </h2>
        {b.addTeams.length > 0 && (
          <button type="button" onClick={(e) => onAdd(e.currentTarget)} className={cn(kit.secondary, 'h-11 rounded-lg text-sm')}>
            Add a line
          </button>
        )}
      </div>
      <Legend />
      {b.costs.length === 0 ? (
        <p className="px-4 pb-4 text-sm text-gray-700">
          <NoBreak>{b.fullView
            ? `No budget lines yet.${b.addTeams.length > 0 ? ' Add the first one.' : ''}`
            : `Your team has no budget lines yet. The whole plan: ${formatMoney(t.plannedCents)} planned, ${formatMoney(t.committedCents)} committed, ${formatMoney(t.spentCents)} spent.`}</NoBreak>
        </p>
      ) : (
        <>
          {/* Wide screens (1280px+): the table, sized to its box (no sideways scroll, nothing hidden) */}
          <div className="relative hidden xl:block">
            <table className="w-full border-separate border-spacing-0 text-sm">
              <thead>
                <tr>
                  <th scope="col" className={th}>Line · team · owner</th>
                  <th scope="col" className={cn(th, 'text-right')}>Planned</th>
                  <th scope="col" className={cn(th, 'w-[120px] text-right')}>Committed</th>
                  <th scope="col" className={cn(th, 'text-right')}>Spent</th>
                  <th scope="col" className={cn(th, 'w-[32%]')}>Status</th>
                  {anyEdit && <th scope="col" className={th}><span className="sr-only">Actions</span></th>}
                </tr>
              </thead>
              <tbody>
                {b.costs.map((l) => (
                  <tr key={l.id}>
                    <th scope="row" className={cn(td, 'text-left font-normal')}>
                      <span className="block font-semibold text-gray-900">{l.name}</span>
                      {contingencyTag(l) && <span className="block text-[13px] text-gray-600">Contingency</span>}
                      <span className="block text-[13px] text-gray-600">{teamOwner(l)}</span>
                    </th>
                    <td className={cn(td, num)}>{formatMoney(l.plannedCents)}</td>
                    <td className={cn(td, num)}>
                      {formatMoney(l.committedCents)}
                      <LineBarView l={l} />
                    </td>
                    <td className={cn(td, num)}>{formatMoney(l.spentCents)}</td>
                    <td className={td}>
                      <CostStatus l={l} b={b} today={today} onDecide={onDecide} />
                    </td>
                    {anyEdit && (
                      <td className={cn(td, 'text-right')}>
                        <EditButton l={l} onEdit={onEdit} />
                      </td>
                    )}
                  </tr>
                ))}
                <tr>
                  <th scope="row" className={cn(tdTotal, 'text-left font-semibold text-gray-900')}>
                    <NoBreak>{b.fullView ? 'Total' : 'Total, all lines'}</NoBreak>
                  </th>
                  <td className={cn(tdTotal, 'font-semibold', num)}>{formatMoney(t.plannedCents)}</td>
                  <td className={cn(tdTotal, 'font-semibold', num)}>{formatMoney(t.committedCents)}</td>
                  <td className={cn(tdTotal, 'font-semibold', num)}>{formatMoney(t.spentCents)}</td>
                  <td className={tdTotal} colSpan={anyEdit ? 2 : 1}>
                    <TotalsStatus b={b} />
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          {/* Below 1280px: one card per line */}
          <ul className="flex flex-col xl:hidden">
            {b.costs.map((l) => (
              <li key={l.id} className="border-t border-gray-100 px-4 py-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-gray-900">
                      {l.name}
                      {contingencyTag(l) && <span className="font-normal text-gray-600"> · Contingency</span>}
                    </div>
                    <div className="text-[13px] text-gray-600">{teamOwner(l)}</div>
                  </div>
                  <EditButton l={l} onEdit={onEdit} />
                </div>
                <div className="mt-2 grid grid-cols-1 gap-x-6 gap-y-2 md:grid-cols-2">
                  <div className="min-w-0">
                    <dl className="grid grid-cols-3 gap-2 text-sm">
                      <div className="min-w-0"><dt className="text-[13px] text-gray-600">Planned</dt><dd className="tabular-nums text-gray-900">{formatMoney(l.plannedCents)}</dd></div>
                      <div className="min-w-0"><dt className="text-[13px] text-gray-600">Committed</dt><dd className="tabular-nums text-gray-900">{formatMoney(l.committedCents)}</dd></div>
                      <div className="min-w-0"><dt className="text-[13px] text-gray-600">Spent</dt><dd className="tabular-nums text-gray-900">{formatMoney(l.spentCents)}</dd></div>
                    </dl>
                    <LineBarView l={l} />
                  </div>
                  <div className="min-w-0">
                    <CostStatus l={l} b={b} today={today} onDecide={onDecide} />
                  </div>
                </div>
              </li>
            ))}
            <li className="border-t border-gray-200 bg-gray-50 px-4 py-3 text-sm">
              <div className="font-semibold text-gray-900"><NoBreak>{b.fullView ? 'Total' : 'Total, all lines'}</NoBreak></div>
              <div className="mt-1 tabular-nums text-gray-900">
                Planned {formatMoney(t.plannedCents)} · Committed {formatMoney(t.committedCents)} · Spent {formatMoney(t.spentCents)}
              </div>
              <div className="mt-1.5">
                <TotalsStatus b={b} />
              </div>
            </li>
          </ul>
        </>
      )}
    </section>
  )
}

function TotalsStatus({ b }: { b: BudgetDTO }) {
  if (b.overCount === 0 && b.atRiskCount === 0 && b.waitingCount === 0) {
    return (
      <span className={cn(pill, COST_STATUS_META.ON_PLAN.className)}>
        <span aria-hidden="true">●</span> All on plan
      </span>
    )
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      {b.overCount > 0 && (
        <span className={cn(pill, COST_STATUS_META.OVER_PLAN.className)}>
          <span aria-hidden="true">▲</span> {b.overCount} over plan
        </span>
      )}
      {b.waitingCount > 0 && (
        <span className={cn(pill, COST_STATUS_META.WAITING.className)}>
          <span aria-hidden="true">{COST_STATUS_META.WAITING.shape}</span> {b.waitingCount} waiting for OK
        </span>
      )}
      {b.atRiskCount > 0 && (
        <span className="text-[13px] font-semibold text-[#B45309]">
          <span aria-hidden="true">◆</span> {b.atRiskCount} at risk
        </span>
      )}
    </div>
  )
}

const TYPE_WORD: Record<IncomeType, string> = { SPONSOR: 'Sponsor', TICKETS: 'Tickets', OTHER: 'Other' }

function typeText(l: BudgetLineDTO): string {
  if (l.incomeType === 'SPONSOR') {
    const tier = l.contactRole?.replace(/\s*sponsor\s*/i, '').trim()
    return tier ? `Sponsor · ${tier.toLowerCase()}` : 'Sponsor'
  }
  return TYPE_WORD[l.incomeType]
}

function IncomeStatusPill({ l, today }: { l: BudgetLineDTO; today: string }) {
  const meta = INCOME_STATUS_META[l.incomeStatus]
  return (
    <div className="flex min-w-0 flex-col items-start gap-1.5">
      <span className={cn(pill, meta.className)}>
        <span aria-hidden="true">{meta.shape}</span>
        <NoBreak>{meta.word}</NoBreak>
      </span>
      {l.note && <div className="text-[13px] text-gray-600"><NoBreak>{withWeekdays(l.note, today)}</NoBreak></div>}
    </div>
  )
}

function IncomeLines({ b, today, onAdd, onEdit, guests }: { b: BudgetDTO; today: string; onAdd: (el: HTMLElement) => void; onEdit: OnLine; guests?: { minors: number | null; priceNote: string | null } }) {
  const t = b.totals
  const sp = b.incomeSplit
  const split = sp
    ? [`Sponsors ${formatMoney(sp.sponsorsCents)}`, `tickets ${formatMoney(sp.ticketsCents)}`, ...(sp.otherCents > 0 ? [`other ${formatMoney(sp.otherCents)}`] : [])].join(' · ')
    : 'All income lines'
  const anyEdit = b.income.some((l) => l.editScope !== 'NONE')
  return (
    <section aria-labelledby="budget-income-h" className="min-w-0 overflow-hidden rounded-xl border border-gray-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 pb-3 pt-4">
        <h2 id="budget-income-h" className="text-base font-semibold text-gray-900">
          Income
        </h2>
        {guests?.priceNote && <p className="w-full text-[13px] text-gray-700 order-last"><NoBreak>{guests.priceNote}</NoBreak></p>}
        {b.addTeams.length > 0 && (
          <button type="button" onClick={(e) => onAdd(e.currentTarget)} className={cn(kit.secondary, 'h-11 rounded-lg text-sm')}>
            Add income
          </button>
        )}
      </div>
      {!b.fullView && b.income.length === 0 ? (
        <p className="px-4 pb-4 text-sm text-gray-700">
          Expected {formatMoney(t.incomeExpectedCents)} · Received {formatMoney(t.incomeReceivedCents)}. Sponsor and ticket lines are kept with the leads.
        </p>
      ) : b.income.length === 0 ? (
        <p className="px-4 pb-4 text-sm text-gray-700">No income lines yet.</p>
      ) : (
        <>
          {/* Wide screens (1280px+): the table, sized to its box */}
          <div className="relative hidden xl:block">
            <table className="w-full border-separate border-spacing-0 text-sm">
              <thead>
                <tr>
                  <th scope="col" className={th}>Source · type</th>
                  <th scope="col" className={cn(th, 'text-right')}>Pledged / expected</th>
                  <th scope="col" className={cn(th, 'text-right')}>Received</th>
                  <th scope="col" className={cn(th, 'w-[34%]')}>Status</th>
                  {anyEdit && <th scope="col" className={th}><span className="sr-only">Actions</span></th>}
                </tr>
              </thead>
              <tbody>
                {b.income.map((l) => (
                  <tr key={l.id}>
                    <th scope="row" className={cn(td, 'text-left font-normal')}>
                      <span className="block font-semibold text-gray-900">{l.name}</span>
                      <span className="block text-[13px] text-gray-600">
                        {typeText(l)}
                        {l.owner ? ` · Owner: ${l.owner.name}` : ''}
                        {minorPlacesNote(l.name, guests?.minors)}
                      </span>
                    </th>
                    <td className={cn(td, num)}>{formatMoney(l.plannedCents)}</td>
                    <td className={cn(td, num)}>{formatMoney(l.spentCents)}</td>
                    <td className={td}>
                      <IncomeStatusPill l={l} today={today} />
                    </td>
                    {anyEdit && (
                      <td className={cn(td, 'text-right')}>
                        <EditButton l={l} onEdit={onEdit} />
                      </td>
                    )}
                  </tr>
                ))}
                <tr>
                  <th scope="row" className={cn(tdTotal, 'text-left font-normal')}>
                    <span className="block font-semibold text-gray-900">Total</span>
                    <span className="block text-[13px] text-gray-700">{split}</span>
                  </th>
                  <td className={cn(tdTotal, 'font-semibold', num)}>{formatMoney(t.incomeExpectedCents)}</td>
                  <td className={cn(tdTotal, 'font-semibold', num)}>{formatMoney(t.incomeReceivedCents)}</td>
                  <td className={tdTotal} colSpan={anyEdit ? 2 : 1} />
                </tr>
              </tbody>
            </table>
          </div>
          {/* Below 1280px: one card per line */}
          <ul className="flex flex-col xl:hidden">
            {b.income.map((l) => (
              <li key={l.id} className="border-t border-gray-100 px-4 py-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-gray-900">{l.name}</div>
                    <div className="text-[13px] text-gray-600">
                      {typeText(l)}
                      {l.owner ? ` · Owner: ${l.owner.name}` : ''}
                      {minorPlacesNote(l.name, guests?.minors)}
                    </div>
                  </div>
                  <EditButton l={l} onEdit={onEdit} />
                </div>
                <div className="mt-2 grid grid-cols-1 gap-x-6 gap-y-2 md:grid-cols-2">
                  <dl className="grid min-w-0 grid-cols-2 gap-2 text-sm">
                    <div className="min-w-0"><dt className="text-[13px] text-gray-600">Pledged / expected</dt><dd className="tabular-nums text-gray-900">{formatMoney(l.plannedCents)}</dd></div>
                    <div className="min-w-0"><dt className="text-[13px] text-gray-600">Received</dt><dd className="tabular-nums text-gray-900">{formatMoney(l.spentCents)}</dd></div>
                  </dl>
                  <div className="min-w-0">
                    <IncomeStatusPill l={l} today={today} />
                  </div>
                </div>
              </li>
            ))}
            <li className="border-t border-gray-200 bg-gray-50 px-4 py-3 text-sm">
              <div className="font-semibold text-gray-900">Total</div>
              <div className="mt-1 tabular-nums text-gray-900">
                Expected {formatMoney(t.incomeExpectedCents)} · Received {formatMoney(t.incomeReceivedCents)}
              </div>
              <div className="mt-1 text-[13px] text-gray-700">{split}</div>
            </li>
          </ul>
        </>
      )}
    </section>
  )
}

const SOURCE_WORDS: Record<BudgetDTO['approverSource'], string> = {
  SET: 'named for this plan',
  BUDGET_LEAD: 'the Budget lead',
  EVENT_LEAD: 'the event lead',
}

export function BudgetClient({ budget: b, summary: s }: { budget: BudgetDTO; summary: BudgetSummary }) {
  const [lineDialog, setLineDialog] = useState<LineDialogState>(null)
  const [deciding, setDeciding] = useState<BudgetLineDTO | null>(null)
  // The button that opened the open dialog: closing it (Save, Cancel, Esc) puts focus back there.
  const opener = useRef<HTMLElement | null>(null)
  const openWith = (el: HTMLElement | null, then: () => void) => {
    opener.current = el
    then()
  }
  const summaryLine = [
    b.eventLength,
    s.capacity ? `${s.capacity} places` : null,
    s.registered !== null && s.registered !== undefined ? (s.capacity ? `${s.registered} of ${s.capacity} registered` : `${s.registered} registered`) : null,
    'committed includes spent',
  ].filter(Boolean).join(' · ')

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold text-gray-900">Money at a glance</h2>
        <span className="text-[13px] text-gray-600"><NoBreak>{summaryLine}</NoBreak></span>
      </div>
      {!b.fullView && (
        <p className="rounded-lg border border-gray-200 bg-gray-50 px-4 py-2.5 text-sm text-gray-700">
          You see your team’s lines; leads see the full budget. The totals here cover the whole plan.
        </p>
      )}
      <MoneyCards b={b} />
      <SignOff b={b} s={s} />
      <CostLines
        b={b}
        today={s.today}
        onAdd={(el) => openWith(el, () => setLineDialog({ mode: 'add', kind: 'COST' }))}
        onEdit={(l, el) => openWith(el, () => setLineDialog({ mode: 'edit', line: l }))}
        onDecide={(l, el) => openWith(el, () => setDeciding(l))}
      />
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_300px]">
        <IncomeLines
          b={b}
          today={s.today}
          guests={{ minors: s.minorsRegistered ?? null, priceNote: s.priceNote ?? null }}
          onAdd={(el) => openWith(el, () => setLineDialog({ mode: 'add', kind: 'INCOME' }))}
          onEdit={(l, el) => openWith(el, () => setLineDialog({ mode: 'edit', line: l }))}
        />
        <div className="grid min-w-0 grid-cols-1 content-start gap-4 md:grid-cols-2 xl:grid-cols-1">
          <section aria-labelledby="budget-approval-h" className="min-w-0 rounded-xl border border-[#BAE6FD] bg-[#F0F9FF] p-4 text-sm">
            <h2 id="budget-approval-h" className="font-semibold text-gray-900">
              Spending over a line needs approval
            </h2>
            <p className="mt-1 text-gray-700">
              {b.approver.name} ({SOURCE_WORDS[b.approverSource]}) approves anything over a line’s plan. Ask from the line; the decision is logged.
              {b.pendingCount > 0 ? ` ${plural(b.pendingCount, 'request')} waiting.` : ''}
            </p>
            <ApproverForm budget={b} />
          </section>
          <section aria-labelledby="budget-words-h" className="min-w-0 rounded-xl border border-gray-200 bg-white p-4 text-sm text-gray-700">
            <h2 id="budget-words-h" className="mb-2 font-semibold text-gray-900">
              What the numbers mean
            </h2>
            <div className="flex flex-col gap-1.5">
              <div><strong className="text-gray-900">Planned:</strong> the approved amount for a line.</div>
              <div><strong className="text-gray-900">Committed:</strong> quotes we plan to accept and contracts, including what’s paid.</div>
              <div><strong className="text-gray-900">Spent:</strong> money already paid out.</div>
              <div><strong className="text-gray-900">Balance:</strong> expected income minus planned spending.</div>
            </div>
          </section>
        </div>
      </div>
      <LineDialog state={lineDialog} budget={b} teams={s.teams} onClose={() => setLineDialog(null)} returnFocusTo={() => opener.current} />
      <DecideDialog line={deciding} onClose={() => setDeciding(null)} returnFocusTo={() => opener.current} />
    </div>
  )
}
