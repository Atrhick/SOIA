'use client'

import { Fragment, useId, useState } from 'react'
import { kit } from '@/components/ui/kit/styles'
import { DONE_META } from '@/lib/event-plans/status'
import { dueFromOffset, offsetFromDue, offsetLabel, PHASES, phaseOf, type PhaseKey } from '@/lib/event-plans/dates'
import type { PlanAdultDTO, PlanMilestoneDTO, PlanTaskDTO } from '@/lib/event-plans/types'
import { cn } from '@/lib/utils'
import { daysAwayText, formatDay, formatShortDay, todayKeyFrom } from './task-row'
import { AddMilestoneForm, ChangeEventDate, MilestoneDoneButton } from './timeline-forms'
import { NoBreak } from '@/components/ui/no-break'

function taskOffset(t: PlanTaskDTO, eventDay: string): number | null {
  if (t.dueOffsetDays !== null) return t.dueOffsetDays
  return t.dueDay ? offsetFromDue(eventDay, t.dueDay) : null
}

function milestoneOffset(m: PlanMilestoneDTO, eventDay: string): number | null {
  if (m.dueOffsetDays !== null) return m.dueOffsetDays
  return m.dueDay ? offsetFromDue(eventDay, m.dueDay) : null
}

function phaseRange(key: PhaseKey, from: number, to: number, eventDay: string): string {
  if (key === 'months4') return `Until ${formatShortDay(dueFromOffset(eventDay, to))}`
  if (key === 'after') return `From ${formatDay(dueFromOffset(eventDay, from))}`
  if (from === to) return formatDay(dueFromOffset(eventDay, from))
  return `${formatShortDay(dueFromOffset(eventDay, from))} – ${formatShortDay(dueFromOffset(eventDay, to))}`
}

/** Who a milestone belongs to: fixed-date ones (run of show lock, final briefing, debrief) are the event lead's, the event day is everyone's (Timeline.dc.html). */
function milestoneOwner(m: PlanMilestoneDTO): string {
  if (m.fixedKind === 'EVENT_DAY') return 'Everyone'
  if (m.fixedKind) return 'Event lead'
  return m.teamName ?? 'Event lead'
}

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`
}

function TodayMarker({ todayKey }: { todayKey: string }) {
  return (
    <li aria-label={`Today, ${formatDay(todayKey)}`} className="flex flex-none items-center gap-2 sm:flex-col sm:justify-center sm:px-1">
      <span aria-hidden className="h-0.5 w-4 bg-[#0369A1] sm:h-4 sm:w-0.5" />
      <span className="whitespace-nowrap rounded-full bg-[#0369A1] px-2.5 py-1 text-xs font-semibold text-white">Today</span>
      <span className="whitespace-nowrap text-xs font-semibold text-[#0369A1]">{formatDay(todayKey)}</span>
      <span aria-hidden className="h-0.5 flex-1 bg-[#0369A1] sm:h-4 sm:w-0.5 sm:flex-none" />
    </li>
  )
}

function MilestoneCard({ m, todayKey, eventDay, canEdit }: { m: PlanMilestoneDTO; todayKey: string; eventDay: string; canEdit: boolean }) {
  const offset = milestoneOffset(m, eventDay)
  const owner = milestoneOwner(m)
  const overdueDays = m.dueDay ? -offsetFromDue(todayKey, m.dueDay) : 0
  return (
    <li
      className={cn(
        'min-w-0 rounded-lg border px-3 py-2.5 text-[13px] sm:w-[200px]',
        m.overdue && !m.done ? 'border-[#FCA5A5] bg-[#FEF2F2]' : m.fixedKind === 'EVENT_DAY' ? 'border-[#7DD3FC] bg-[#F0F9FF]' : 'border-gray-200 bg-white'
      )}
    >
      <div className="break-words text-sm font-semibold text-gray-900">
        {m.done ? (
          <span aria-hidden className="text-[#4B5563]">
            ✓{' '}
          </span>
        ) : m.overdue ? (
          <span aria-hidden className="text-[#B91C1C]">
            ▲{' '}
          </span>
        ) : (
          <span aria-hidden className="text-[#0369A1]">
            ◇{' '}
          </span>
        )}
        {m.name}
      </div>
      <div className="text-gray-700">
        {owner} · {formatDay(m.dueDay)}
      </div>
      <div className="mt-0.5">
        {m.done ? (
          <span className={cn('inline-flex rounded-full px-2 py-0.5 font-semibold', DONE_META.className)}><NoBreak>{DONE_META.word}</NoBreak></span>
        ) : m.overdue ? (
          <span className="font-semibold text-[#B91C1C]">{plural(overdueDays, 'day', 'days')} overdue</span>
        ) : (
          <span className="text-gray-700">
            <span className="sr-only">Upcoming, </span>
            {m.dueDay ? daysAwayText(m.dueDay, todayKey) : ''}
            {offset !== null && offset >= -7 ? ` · ${offsetLabel(offset)}` : ''}
          </span>
        )}
      </div>
      {m.fixedKind && <span className="mt-1 inline-flex rounded-full bg-gray-100 px-2 py-0.5 text-xs font-semibold text-gray-700">Fixed date</span>}
      {canEdit && <MilestoneDoneButton milestone={m} />}
    </li>
  )
}

export function TimelineClient({ plan }: { plan: PlanAdultDTO }) {
  const { header } = plan
  const id = useId()
  const eventDay = header.eventDay
  const todayKey = todayKeyFrom(eventDay, header.daysToGo)
  const todayOffset = -header.daysToGo
  const todayPhase = phaseOf(todayOffset)
  const [teamId, setTeamId] = useState('')

  const milestones = plan.milestones
    // Fixed-date milestones belong to the whole plan, so they stay when a team is picked.
    .filter((m) => !teamId || m.teamId === teamId || m.fixedKind !== null)
    .sort((a, b) => (a.dueDay ?? '').localeCompare(b.dueDay ?? '') || a.name.localeCompare(b.name))
  const tasks = plan.tasks.filter((t) => !teamId || t.teamId === teamId)
  const doneTasks = tasks.filter((t) => t.group === 'DONE').length

  const nextMs = milestones.find((m) => !m.done && !m.overdue && m.dueDay !== null && m.dueDay >= todayKey) ?? null
  const overdueMs = milestones.find((m) => !m.done && m.overdue) ?? null
  const teamName = teamId ? plan.teams.find((t) => t.id === teamId)?.name ?? '' : ''

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          <label htmlFor={`${id}-team`} className="mb-1.5 block text-sm font-semibold text-gray-900">
            Show team
          </label>
          <select id={`${id}-team`} value={teamId} onChange={(e) => setTeamId(e.target.value)} className={cn(kit.input, 'h-11 rounded-lg sm:max-w-[320px]')}>
            <option value="">All {plural(plan.teams.length, 'team', 'teams')}</option>
            {plan.teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <p className="mt-1 text-sm text-gray-600">Filtering keeps the phases and shows only that team&apos;s milestones and tasks.</p>
          <div className="mt-3 flex flex-wrap gap-3">
            <div className="min-w-0 flex-[1_1_200px] rounded-xl border border-gray-200 bg-white px-3.5 py-3">
              <div className="text-[13px] text-gray-700">Next milestone</div>
              {nextMs ? (
                <>
                  <div className="mt-0.5 font-semibold text-gray-900"><NoBreak>{nextMs.name}</NoBreak></div>
                  <div className="text-[13px] text-gray-700">
                    <NoBreak>{milestoneOwner(nextMs)}</NoBreak> · <NoBreak>{formatDay(nextMs.dueDay)}</NoBreak> · <NoBreak>{nextMs.dueDay ? daysAwayText(nextMs.dueDay, todayKey) : ''}</NoBreak>
                  </div>
                </>
              ) : (
                <div className="mt-0.5 text-sm text-gray-700">None coming up.</div>
              )}
            </div>
            <div className={cn('min-w-0 flex-[1_1_200px] rounded-xl border px-3.5 py-3', overdueMs ? 'border-[#FCA5A5] bg-[#FEF2F2]' : 'border-gray-200 bg-white')}>
              <div className="text-[13px] text-gray-700">Overdue milestone</div>
              {overdueMs ? (
                <>
                  <div className="mt-0.5 font-semibold text-gray-900">{overdueMs.name}</div>
                  <div className="text-[13px] font-semibold text-[#B91C1C]">
                    <span aria-hidden>▲ </span>
                    {milestoneOwner(overdueMs)} · was due {formatDay(overdueMs.dueDay)}
                  </div>
                </>
              ) : (
                <div className="mt-0.5 text-sm text-gray-700">Nothing overdue.</div>
              )}
            </div>
          </div>
        </div>
        <ChangeEventDate planId={header.planId} eventDay={eventDay} canEdit={header.canEditPlan} />
      </div>

      <section aria-labelledby={`${id}-phases`} className={cn(kit.card, 'min-w-0')}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id={`${id}-phases`} className="text-lg font-semibold text-gray-900">
              Countdown to {formatDay(eventDay, true)}
            </h2>
            <p className="text-sm text-gray-700">
              {teamName ? `${teamName} · ` : ''}
              {plural(milestones.length, 'milestone', 'milestones')} by phase · {plural(tasks.length, 'task', 'tasks')}, <NoBreak>{doneTasks}</NoBreak> done
            </p>
          </div>
          <p className="flex flex-wrap gap-3 text-[13px] font-semibold">
            <span className="text-[#B91C1C]">▲ Overdue</span>
            <span className="text-[#0369A1]">◇ Upcoming</span>
            <span className="text-[#4B5563]">✓ Done</span>
          </p>
        </div>
        {header.canEditPlan && (
          <div className="mt-3">
            <AddMilestoneForm planId={header.planId} eventDay={eventDay} teams={plan.teams} />
          </div>
        )}

        <ol className="mt-4 divide-y divide-gray-100">
          {PHASES.map((phase) => {
            const inPhase = (o: number | null) => o !== null && phaseOf(o) === phase.key
            const pTasks = tasks.filter((t) => inPhase(taskOffset(t, eventDay)))
            const pDone = pTasks.filter((t) => t.group === 'DONE').length
            const pOverdue = pTasks.filter((t) => t.group !== 'DONE' && t.overdue).length
            const pMilestones = milestones.filter((m) => inPhase(milestoneOffset(m, eventDay)))
            const showToday = todayPhase === phase.key
            // Milestones are sorted by date, so Today goes after every one due before today.
            const todayAt = showToday ? pMilestones.filter((m) => (m.dueDay ?? '') < todayKey).length : -1
            const isEventDay = phase.key === 'eventDay'
            return (
              <li key={phase.key} className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 md:flex-row">
                <div className="min-w-0 md:w-[210px] md:flex-none">
                  <h3 className={cn('text-[15px] font-semibold', isEventDay ? 'text-[#0C4A6E]' : 'text-gray-900')}><NoBreak>{phase.key === 'after' ? 'After the event' : phase.label}</NoBreak></h3>
                  <div className="text-[13px] text-gray-700">
                    {phaseRange(phase.key, phase.from, phase.to, eventDay)} · {plural(pTasks.length, 'task', 'tasks')}
                    <NoBreak>{pDone > 0 ? `, ${pDone} done` : ''}</NoBreak>
                  </div>
                  {pOverdue > 0 && (
                    <div className="text-[13px] font-semibold text-[#B91C1C]">
                      <span aria-hidden>▲ </span>
                      {pOverdue} overdue
                    </div>
                  )}
                </div>
                {pMilestones.length === 0 && !showToday ? (
                  <p className="text-sm text-gray-600">No milestones in this phase.</p>
                ) : (
                  <ul className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap" aria-label={`${phase.label} milestones`}>
                    {pMilestones.map((m, i) => (
                      <Fragment key={m.id}>
                        {i === todayAt && <TodayMarker todayKey={todayKey} />}
                        <MilestoneCard m={m} todayKey={todayKey} eventDay={eventDay} canEdit={header.canEditPlan} />
                      </Fragment>
                    ))}
                    {todayAt === pMilestones.length && <TodayMarker todayKey={todayKey} />}
                  </ul>
                )}
              </li>
            )
          })}
        </ol>
      </section>
    </div>
  )
}
