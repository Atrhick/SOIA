'use client'

/**
 * "My event" for an under-18 member (mock-up PhoneMember.dc.html, FIXES "Mia's phone").
 * Gets ONLY the PlanMinorDTO built by forMinorViewer(): their own tasks, their team lead's name, their
 * supervisor, their day role and THEIR TEAM's channel. No emails, phones, other teams or plan overview.
 * Phone-first: fits 360px, 44px tap targets, text gray-500 or darker. No bottom bar (the app has its own menu).
 */

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { MessageSquare } from 'lucide-react'
import { setPlanTaskStatus } from '@/lib/actions/event-plans'
import type { PlanMinorDTO, TaskGroupValue } from '@/lib/event-plans/types'
import { daysToGo as daysBetween, dueFromOffset, dueInWords, planZone } from '@/lib/event-plans/dates'
import { PlanTaskComments } from './teams-task-comments'
import { AlertBanner } from '@/components/ui/alert-banner'
import { NoBreak } from '@/components/ui/no-break'

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "2026-12-15" -> "Tue 15 Dec" (the day key is a calendar day, so it is read in UTC). */
function dayLabel(key: string): string {
  const [y, m, d] = key.split('-').map(Number)
  if (!y || !m || !d) return key
  const date = new Date(Date.UTC(y, m - 1, d))
  return `${WEEKDAYS[date.getUTCDay()]} ${d} ${MONTHS[m - 1]}`
}

const GROUP_META: Record<TaskGroupValue, { shape: string; word: string; className: string }> = {
  DOING: { shape: '◐', word: 'Doing', className: 'bg-sky-50 text-sky-700 border border-sky-200' },
  TODO: { shape: '○', word: 'To do', className: 'bg-white text-gray-700 border border-gray-300' },
  DONE: { shape: '✓', word: 'Done', className: 'bg-gray-100 text-gray-600 border border-gray-200' },
}

const ACTIVE_CLASS: Record<TaskGroupValue, string> = {
  TODO: 'border-gray-700 bg-gray-100 text-gray-900',
  DOING: 'border-sky-700 bg-sky-50 text-sky-800',
  DONE: 'border-green-700 bg-green-50 text-green-800',
}

const GROUP_ORDER: TaskGroupValue[] = ['TODO', 'DOING', 'DONE']

type MinorTask = PlanMinorDTO['tasks'][number]
/** Run-of-show rows that name this member (time, title, place only); the loader adds them beside the DTO. */
type DayRow = { day: string; time: string; title: string; place: string | null }

/** "in 6 days", "tomorrow", "today", "6 days overdue". */
function dueWhen(dueKey: string, todayKey: string, done: boolean): string {
  const n = daysBetween(dueKey, todayKey)
  if (n < 0 && done) return ''
  return dueInWords(n)
}

function TaskCard({ task, eventDay, todayKey, zone, readOnly }: { task: MinorTask; eventDay: string; todayKey: string; zone: string; readOnly: boolean }) {
  const router = useRouter()
  const [commentsOpen, setCommentsOpen] = useState(false)
  const [group, setGroup] = useState<TaskGroupValue>(task.group)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  const change = (next: TaskGroupValue) => {
    if (next === group || pending || readOnly) return
    const before = group
    setGroup(next)
    setError(null)
    startTransition(async () => {
      const result = await setPlanTaskStatus({ taskId: task.id, group: next })
      if (!result.ok) {
        setGroup(before)
        setError(result.error)
        return
      }
      router.refresh()
    })
  }

  const when = task.dueDay ? dueWhen(task.dueDay, todayKey, group === 'DONE') : ''
  const due = task.dueDay ? `${task.dueDay === eventDay ? dayLabel(task.dueDay) : `Due ${dayLabel(task.dueDay)}`}${when ? ` · ${when}` : ''}` : null
  const late = Boolean(task.dueDay && group !== 'DONE' && daysBetween(task.dueDay, todayKey) < 0)

  return (
    <li className="rounded-xl border border-gray-200 bg-white p-3">
      <h3 className="break-words text-[15px] font-semibold leading-5 text-gray-900"><NoBreak>{task.title}</NoBreak></h3>
      {due && (
        <p className={`mt-1 text-[13px] leading-[18px] ${late ? 'font-semibold text-[#B91C1C]' : 'text-gray-600'}`}>
          {late && <span aria-hidden="true">▲ </span>}
          {due}
        </p>
      )}
      {task.note && <p className="mt-1.5 break-words text-[13px] leading-[18px] text-gray-600"><NoBreak>{task.note}</NoBreak></p>}

      {/* The status shows once: the pressed choice carries its colour, shape and word. */}
      <div role="group" aria-label={`Status of ${task.title}`} className="mt-2.5 grid grid-cols-3 gap-2">
        {GROUP_ORDER.map((g) => {
          const active = g === group
          return (
            <button
              key={g}
              type="button"
              aria-pressed={active}
              disabled={pending || readOnly}
              onClick={() => change(g)}
              className={`min-h-[44px] rounded-lg px-1 text-sm transition-colors disabled:opacity-60 ${
                active
                  ? `border-2 font-bold ${ACTIVE_CLASS[g]}`
                  : 'border border-gray-300 bg-white font-medium text-gray-700 hover:bg-gray-50'
              }`}
            >
              <span aria-hidden="true">{GROUP_META[g].shape} </span>
              <NoBreak>{GROUP_META[g].word}</NoBreak>
            </button>
          )
        })}
      </div>
      {error && (
        <p role="alert" className="mt-2 rounded-md bg-red-50 px-2 py-1.5 text-[13px] text-red-700">
          <NoBreak>{error}</NoBreak>{' '}
          <Link href={`/ambassador/tasks?task=${encodeURIComponent(task.id)}`} className="font-semibold underline">
            Open in My tasks
          </Link>
        </p>
      )}
      <details className="mt-2" onToggle={(e) => setCommentsOpen((e.currentTarget as HTMLDetailsElement).open)}>
        <summary className="flex min-h-[44px] cursor-pointer items-center text-sm font-semibold text-primary-700">
          Comments<span className="sr-only"> on <NoBreak>{task.title}</NoBreak></span>
        </summary>
        {commentsOpen && (
          <PlanTaskComments
            taskId={task.id}
            zone={zone}
            headingLevel="h4"
            emptyText="No comments yet. Ask your team lead a question or share an update here."
          />
        )}
      </details>
    </li>
  )
}

/** `readOnly`: an admin viewing as this ambassador sees the page with the status buttons turned off. */
export function MinorPlanView({ plan, viewerFirstName, readOnly = false }: { plan: PlanMinorDTO; viewerFirstName?: string; readOnly?: boolean }) {
  const total = plan.tasks.length
  const done = plan.tasks.filter((t) => t.group === 'DONE').length
  const firstName = viewerFirstName?.trim()
  const daysWord = plan.daysToGo === 1 ? 'day to go' : 'days to go'
  // The loader adds the plan's zone beside the DTO (types.ts is not ours); null = America/Chicago.
  const zone = planZone({ timeZone: plan.timeZone ?? null })
  const daySchedule = (plan as PlanMinorDTO & { daySchedule?: DayRow[] }).daySchedule ?? []
  const todayKey = dueFromOffset(plan.eventDay, -plan.daysToGo)

  return (
    <div className="mx-auto w-full max-w-md min-w-0 space-y-4">
      <header className="flex items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white px-4 py-3">
        <div className="min-w-0">
          <p className="truncate text-[13px] leading-[18px] text-gray-600">My tasks · <NoBreak>{plan.teamName}</NoBreak></p>
          <h1 className="mt-1 break-words text-xl font-semibold leading-[26px] text-gray-900">
            <NoBreak>{plan.eventName}</NoBreak>
            {plan.daysToGo >= 0 && <span className="sr-only"> · <NoBreak>{plan.daysToGo}</NoBreak> {daysWord}</span>}
          </h1>
        </div>
        {plan.daysToGo >= 0 && (
          <div aria-hidden="true" className="flex-none rounded-[10px] bg-sky-900 px-2.5 py-2 text-center text-white">
            <div className="text-[22px] font-bold leading-[22px]"><NoBreak>{plan.daysToGo}</NoBreak></div>
            <div className="mt-0.5 text-[11px] leading-[14px] text-sky-100">{daysWord}</div>
          </div>
        )}
      </header>

      {readOnly && (
        <AlertBanner
          variant="warning"
          title="Viewing as this user"
          message="You can see their plan, but changing it is turned off while viewing as someone else."
        />
      )}

      <section aria-labelledby="minor-tasks-h">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="minor-tasks-h" className="text-base font-semibold leading-[22px] text-gray-900">
            {firstName ? `Hi ${firstName}, your ` : 'Your '}
            {total} {total === 1 ? 'task' : 'tasks'}
          </h2>
          <span className="text-[13px] leading-[18px] text-gray-600">
            <NoBreak>{done}</NoBreak> of {total} done
          </span>
        </div>
        {total === 0 ? (
          <p className="mt-2 rounded-xl border border-gray-200 bg-white p-3 text-sm text-gray-600">
            No tasks for you yet. Your team lead will add them here.
          </p>
        ) : (
          <ul className="mt-2.5 flex flex-col gap-2">
            {plan.tasks.map((t) => (
              <TaskCard key={t.id} task={t} eventDay={plan.eventDay} todayKey={todayKey} zone={zone} readOnly={readOnly} />
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="minor-lead-h" className="rounded-xl border border-gray-200 bg-white p-3.5">
        <h2 id="minor-lead-h" className="text-xs font-semibold leading-4 text-gray-600">
          Your team lead
        </h2>
        <div className="mt-2 flex items-center gap-2.5">
          <span
            aria-hidden="true"
            className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-sky-50 text-[13px] font-semibold text-sky-900"
          >
            <NoBreak>{plan.teamLead.initials}</NoBreak>
          </span>
          <div className="min-w-0">
            <div className="break-words text-[15px] font-semibold leading-5 text-gray-900"><NoBreak>{plan.teamLead.name}</NoBreak></div>
            <div className="truncate text-[13px] leading-[18px] text-gray-600"><NoBreak>{plan.teamName}</NoBreak></div>
          </div>
        </div>
        {plan.channelHref ? (
          <Link
            href={plan.channelHref}
            className="mt-3 flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-primary-700 px-3 text-sm font-semibold text-white hover:bg-primary-800"
          >
            <MessageSquare aria-hidden="true" className="h-[18px] w-[18px]" />
            Open the Team channel
          </Link>
        ) : (
          <p className="mt-3 rounded-lg bg-gray-100 px-3 py-2.5 text-center text-sm text-gray-700">
            Your team channel is being set up.
          </p>
        )}
        <p className="mt-2 text-xs leading-4 text-gray-600">
          Your team talks in the team channel, with at least two adults in it. Adults don&apos;t message you <NoBreak>one-to-one</NoBreak>.
        </p>
      </section>

      {(plan.supervisor || plan.dayRole || daySchedule.length > 0) && (
        <section
          aria-labelledby="minor-day-h"
          className="rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-3 text-sky-900"
        >
          <h2 id="minor-day-h" className="text-xs font-semibold leading-4">
            On the day
          </h2>
          {plan.supervisor && (
            <div className="mt-0.5 break-words text-[15px] font-semibold leading-5">
              Your supervisor is <NoBreak>{plan.supervisor.name}</NoBreak>
            </div>
          )}
          <div className="mt-0.5 break-words text-[13px] leading-[18px]">
            <NoBreak>{dayLabel(plan.eventDay)}</NoBreak>
            <NoBreak>{plan.dayRole ? ` · ${plan.dayRole}` : ''}</NoBreak>
          </div>
          {daySchedule.length > 0 && (
            <ul className="mt-1.5 space-y-0.5">
              {daySchedule.map((r, i) => (
                <li key={`${r.day}-${r.time}-${i}`} className="break-words text-[13px] leading-[18px]">
                  {r.day !== plan.eventDay && <>{dayLabel(r.day)} · </>}
                  <span className="font-semibold">{r.time}</span> · <NoBreak>{r.title}</NoBreak>
                  <NoBreak>{r.place ? `, ${r.place}` : ''}</NoBreak>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  )
}
