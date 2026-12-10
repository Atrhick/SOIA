'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { MessageSquare } from 'lucide-react'
import { setPlanTaskStatus } from '@/lib/actions/event-plans'
import { daysToGo, dueFromOffset, dueInWords, offsetLabel, overdueWords } from '@/lib/event-plans/dates'
import type { PlanTaskDTO, TaskGroupValue } from '@/lib/event-plans/types'
import { cn } from '@/lib/utils'
import { NoBreak } from '@/components/ui/no-break'

// ============================================
// Formatting (plan screens): "Tue 15 Dec", "6 pm"
// ============================================

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "Tue 15 Dec" (or "Tue 15 Dec 2026" with the year) from a yyyy-mm-dd day key. */
export function formatDay(key: string | null | undefined, withYear = false): string {
  if (!key) return 'No date'
  const [y, m, d] = key.slice(0, 10).split('-').map(Number)
  if (!y || !m || !d) return key
  const date = new Date(Date.UTC(y, m - 1, d))
  const base = `${WEEKDAYS[date.getUTCDay()]} ${d} ${MONTHS[m - 1]}`
  return withYear ? `${base} ${y}` : base
}

/** "15 Dec", no weekday. */
export function formatShortDay(key: string | null | undefined): string {
  if (!key) return ''
  const [, m, d] = key.slice(0, 10).split('-').map(Number)
  return `${d} ${MONTHS[(m || 1) - 1]}`
}

/** "18:00" -> "6 pm", "18:30" -> "6:30 pm", "00:00" -> "12 am". */
export function formatTime(hhmm: string | null | undefined): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec((hhmm ?? '').trim())
  if (!m) return hhmm ?? ''
  const h = Number(m[1])
  const min = Number(m[2])
  const suffix = h >= 12 ? 'pm' : 'am'
  const h12 = h % 12 === 0 ? 12 : h % 12
  return min === 0 ? `${h12} ${suffix}` : `${h12}:${String(min).padStart(2, '0')} ${suffix}`
}

/** Today's day key, from the event day and the server's days-to-go (so it matches the server's "today"). */
export function todayKeyFrom(eventDay: string, daysToGoValue: number): string {
  return dueFromOffset(eventDay, -daysToGoValue)
}

/** "today", "tomorrow", "in 6 days", "4 days overdue" (dueInWords, the one wording on every plan page). Used only for open items. */
export function daysAwayText(dueKey: string, todayKey: string): string {
  return dueInWords(daysToGo(dueKey, todayKey))
}

/** "1 day overdue", "6 days overdue" (one wording across the plan screens). */
export function lateText(dueKey: string, todayKey: string): string {
  return overdueWords(-daysToGo(dueKey, todayKey))
}

// ============================================
// Focus: a dialog opened from state (no Radix Trigger) gives focus back to what opened it
// ============================================

const useIsoLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect

/**
 * Remembers the focused element when `open` turns true (before the dialog moves focus) and returns an
 * onCloseAutoFocus handler for <DialogContent> that puts focus back there (WCAG 2.4.3). If that element
 * is gone, `fallback` is tried; if another dialog is open by then, focus is left to it.
 */
export function useReturnFocus(open: boolean, fallback?: () => HTMLElement | null) {
  const saved = useRef<HTMLElement | null>(null)
  const fallbackRef = useRef(fallback)
  fallbackRef.current = fallback
  useIsoLayoutEffect(() => {
    if (!open) return
    const a = document.activeElement
    saved.current = a instanceof HTMLElement && a !== document.body ? a : null
  }, [open])
  return useCallback((e: Event) => {
    if (document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]')) {
      e.preventDefault()
      return
    }
    const own = saved.current && saved.current.isConnected ? saved.current : null
    const el = own ?? fallbackRef.current?.() ?? null
    if (el && el.isConnected) {
      e.preventDefault()
      el.focus()
    }
  }, [])
}

/** "Mon 7 Dec · 20 weeks before" */
export function whenLine(dueDay: string | null, offset: number | null): string {
  const parts = [formatDay(dueDay)]
  if (offset !== null && offset !== undefined) parts.push(offsetLabel(offset))
  return parts.join(' · ')
}

export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  return ((parts[0]?.[0] || '?') + (parts.length > 1 ? parts[parts.length - 1]?.[0] || '' : '')).toUpperCase()
}

// ============================================
// Task status (To do / Doing / Done, plus the "Waiting on someone" flag)
// ============================================

export const TASK_GROUP_META: Record<TaskGroupValue, { word: string; shape: string; className: string }> = {
  TODO: { word: 'To do', shape: '○', className: 'bg-[#F3F4F6] text-[#374151]' },
  DOING: { word: 'Doing', shape: '◐', className: 'bg-[#F0F9FF] text-[#0369A1]' },
  DONE: { word: 'Done', shape: '✓', className: 'bg-[#F3F4F6] text-[#4B5563]' },
}

export function isWaitingTask(t: PlanTaskDTO): boolean {
  return t.group !== 'DONE' && (t.waitingSince !== null || t.waitingOnTask !== null || t.waitingOnUser !== null || Boolean(t.waitingOn))
}

/** Who or what the task waits on, in words. */
export function waitingWho(t: PlanTaskDTO): string | null {
  if (t.waitingOnTask) return `"${t.waitingOnTask.title}"`
  if (t.waitingOnUser) return t.waitingOnUser.name
  if (t.waitingOn) return t.waitingOn
  return null
}

/** "Waiting on Desert Sky (venue) for 6 days" */
export function waitingLine(t: PlanTaskDTO): string | null {
  if (!isWaitingTask(t)) return null
  const who = waitingWho(t)
  const days = t.waitingDays
  const forDays = days === null || days === undefined ? '' : days <= 0 ? ' since today' : days === 1 ? ' for 1 day' : ` for ${days} days`
  return who ? `Waiting on ${who}${forDays}` : `Waiting on someone${forDays}`
}

export function TaskStatusBadge({ task }: { task: PlanTaskDTO }) {
  const meta = TASK_GROUP_META[task.group]
  return (
    <span className="flex flex-col items-start gap-1">
      <span className={cn('inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-1 text-[13px] font-semibold', meta.className)}>
        <span aria-hidden className="mr-1">
          {meta.shape}
        </span>
        <NoBreak>{meta.word}</NoBreak>
      </span>
      {isWaitingTask(task) && (
        <span className="inline-flex items-center whitespace-nowrap rounded-full bg-[#FFFBEB] px-2.5 py-1 text-[13px] font-semibold text-[#B45309]">
          <span aria-hidden className="mr-1">
            ◷
          </span>
          Waiting on someone
        </span>
      )}
    </span>
  )
}

/** The status control: a labelled select for those who may change it (setPlanTaskStatus: owner, admin, event lead or the team's lead), else the badge. */
export function TaskStatusControl({ task, idPrefix }: { task: PlanTaskDTO; idPrefix: string }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  if (!task.canEdit) return <TaskStatusBadge task={task} />
  const id = `${idPrefix}-status-${task.id}`
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="sr-only">
        Status of <NoBreak>{task.title}</NoBreak>
      </label>
      <select
        id={id}
        value={task.group}
        disabled={pending}
        onChange={(e) => {
          const group = e.target.value as TaskGroupValue
          setError(null)
          startTransition(async () => {
            const r = await setPlanTaskStatus({ taskId: task.id, group })
            if (!r.ok) setError(r.error)
            router.refresh()
          })
        }}
        className={cn(
          'h-11 w-full min-w-0 max-w-[180px] rounded-lg border border-gray-300 px-2 text-base font-semibold sm:text-sm disabled:opacity-60',
          TASK_GROUP_META[task.group].className
        )}
      >
        {(Object.keys(TASK_GROUP_META) as TaskGroupValue[]).map((g) => (
          <option key={g} value={g}>
            {TASK_GROUP_META[g].shape} {TASK_GROUP_META[g].word}
          </option>
        ))}
      </select>
      {isWaitingTask(task) && (
        <span className="mt-1 inline-flex items-center whitespace-nowrap rounded-full bg-[#FFFBEB] px-2.5 py-1 text-[13px] font-semibold text-[#B45309]">
          <span aria-hidden className="mr-1">
            ◷
          </span>
          Waiting on someone
        </span>
      )}
      {error && (
        <p role="alert" className="mt-1 text-sm text-red-700">
          <NoBreak>{error}</NoBreak>
        </p>
      )}
    </div>
  )
}

// ============================================
// The row (table, sm and up) and the card (phones)
// ============================================

function TaskTitleBlock({ task, onOpen, current }: { task: PlanTaskDTO; onOpen: (id: string) => void; current: boolean }) {
  const waiting = waitingLine(task)
  return (
    <>
      <button
        type="button"
        onClick={() => onOpen(task.id)}
        aria-current={current ? 'true' : undefined}
        className="flex min-h-[44px] w-full items-start break-words text-left font-semibold text-gray-900 underline decoration-gray-400 underline-offset-2 hover:decoration-gray-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 [overflow-wrap:anywhere]"
      >
        <NoBreak>{task.title}</NoBreak>
      </button>
      {task.blocks.length > 0 && <div className="text-[13px] font-normal text-gray-600">Blocks: {task.blocks.map((b) => b.title).join(', ')}</div>}
      {waiting && (
        <div className="text-[13px] font-normal text-[#B45309]">
          <span aria-hidden>◷ </span>
          {waiting}
        </div>
      )}
    </>
  )
}

function WhenBlock({ task, todayKey }: { task: PlanTaskDTO; todayKey: string }) {
  return (
    <>
      <div className="font-medium text-gray-900">{formatDay(task.dueDay)}</div>
      {task.dueOffsetDays !== null && <div className="text-[13px] text-gray-600">{offsetLabel(task.dueOffsetDays)}</div>}
      {task.overdue && task.dueDay && (
        <div className="text-[13px] font-semibold text-[#B91C1C]">
          <span aria-hidden>▲ </span>
          {lateText(task.dueDay, todayKey)}
        </div>
      )}
    </>
  )
}

function CommentsCount({ task, onOpen, withIcon = false }: { task: PlanTaskDTO; onOpen: (id: string) => void; withIcon?: boolean }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(task.id)}
      className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg px-2 text-sm font-semibold text-primary-700 hover:bg-primary-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600"
    >
      {withIcon && <MessageSquare aria-hidden className="mr-1 h-4 w-4" />}
      {task.commentCount}
      <span className="sr-only"> {task.commentCount === 1 ? 'comment' : 'comments'} on <NoBreak>{task.title}</NoBreak></span>
    </button>
  )
}

export function TaskTableRow({ task, todayKey, onOpen, current }: { task: PlanTaskDTO; todayKey: string; onOpen: (id: string) => void; current: boolean }) {
  const cell = cn('border-b border-gray-100 px-4 py-3 align-top text-sm', current && 'bg-[#F0F9FF]')
  return (
    <tr>
      <th scope="row" className={cn(cell, 'text-left font-semibold')}>
        <TaskTitleBlock task={task} onOpen={onOpen} current={current} />
      </th>
      <td className={cn(cell, 'text-gray-900')}>{task.owner?.name ?? 'Not assigned'}</td>
      <td className={cell}>
        <WhenBlock task={task} todayKey={todayKey} />
      </td>
      <td className={cell}>
        <TaskStatusControl task={task} idPrefix="t" />
      </td>
      <td className={cn(cell, 'text-center')}>
        <CommentsCount task={task} onOpen={onOpen} />
      </td>
    </tr>
  )
}

export function TaskCard({ task, todayKey, onOpen, current }: { task: PlanTaskDTO; todayKey: string; onOpen: (id: string) => void; current: boolean }) {
  // Phones: title, one line of owner + date, then status and comments side by side (about half the old height).
  return (
    <li className={cn('min-w-0 border-b border-gray-100 px-4 py-2 last:border-b-0', current && 'bg-[#F0F9FF]')}>
      <TaskTitleBlock task={task} onOpen={onOpen} current={current} />
      <p className="text-[13px] text-gray-700">
        <span className="break-words">{task.owner?.name ?? 'Not assigned'}</span>
        <span aria-hidden> · </span>
        <span className="sr-only">, due </span>
        <span className="whitespace-nowrap">{formatDay(task.dueDay)}</span>
        {task.overdue && task.dueDay && (
          <span className="whitespace-nowrap font-semibold text-[#B91C1C]">
            {' · '}
            <span aria-hidden>▲&nbsp;</span>
            {lateText(task.dueDay, todayKey)}
          </span>
        )}
      </p>
      <div className="mt-1.5 flex items-start justify-between gap-2">
        <TaskStatusControl task={task} idPrefix="c" />
        <CommentsCount task={task} onOpen={onOpen} withIcon />
      </div>
    </li>
  )
}

/** One group (Overdue, To do, Doing, Done): a table from sm up, stacked cards on phones. */
export function TaskGroupList({
  heading,
  headingClass,
  tasks,
  todayKey,
  onOpen,
  openId,
}: {
  heading: string
  headingClass?: string
  tasks: PlanTaskDTO[]
  todayKey: string
  onOpen: (id: string) => void
  openId: string | null
}) {
  if (tasks.length === 0) return null
  const headingId = `group-${heading.replace(/[^a-z]/gi, '').toLowerCase()}`
  return (
    <div className="mt-4">
      <h3 id={headingId} className={cn('mx-4 mb-2 text-sm font-semibold text-gray-900', headingClass)}>
        {heading} · {tasks.length}
      </h3>
      <ul aria-labelledby={headingId} className="sm:hidden">
        {tasks.map((t) => (
          <TaskCard key={t.id} task={t} todayKey={todayKey} onOpen={onOpen} current={openId === t.id} />
        ))}
      </ul>
      <div className="relative hidden overflow-x-auto sm:block">
        {/* Fixed widths so every group's columns line up (Workstream mock-up). */}
        <table aria-labelledby={headingId} className="relative w-full min-w-[600px] table-fixed border-collapse text-left">
          <colgroup>
            <col className="w-[32%]" />
            <col className="w-[18%]" />
            <col className="w-[20%]" />
            <col className="w-[18%]" />
            <col className="w-[12%]" />
          </colgroup>
          <thead>
            <tr className="bg-gray-50 text-xs font-semibold uppercase tracking-wide text-gray-600">
              <th scope="col" className="px-4 py-2">
                Task
              </th>
              <th scope="col" className="px-4 py-2">
                Owner
              </th>
              <th scope="col" className="px-4 py-2">
                When
              </th>
              <th scope="col" className="px-4 py-2">
                Status
              </th>
              <th scope="col" className="px-4 py-2 text-center">
                Comments
              </th>
            </tr>
          </thead>
          <tbody>
            {tasks.map((t) => (
              <TaskTableRow key={t.id} task={t} todayKey={todayKey} onOpen={onOpen} current={openId === t.id} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
