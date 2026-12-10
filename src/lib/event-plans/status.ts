/**
 * Event plans: team status, the check-in agenda and the next check-in day. Pure.
 * STATUS_META holds the only status styles used anywhere: colour + shape + word.
 */

import type { CheckInDTO, PlanTaskDTO, TeamStatusValue, TeamUpdateDTO } from './types'

export const STATUS_META: Record<
  TeamStatusValue,
  { word: string; shape: string; text: string; bg: string; className: string }
> = {
  ON_TRACK: { word: 'On track', shape: '●', text: '#15803D', bg: '#F0FDF4', className: 'text-[#15803D] bg-[#F0FDF4]' },
  AT_RISK: { word: 'At risk', shape: '◆', text: '#B45309', bg: '#FFFBEB', className: 'text-[#B45309] bg-[#FFFBEB]' },
  BEHIND: { word: 'Behind', shape: '▲', text: '#B91C1C', bg: '#FEF2F2', className: 'text-[#B91C1C] bg-[#FEF2F2]' },
}

export const DONE_META: { word: 'Done'; text: '#4B5563'; bg: '#F3F4F6'; className: string } = {
  word: 'Done',
  text: '#4B5563',
  bg: '#F3F4F6',
  className: 'text-[#4B5563] bg-[#F3F4F6]',
}

export const STATUS_LEGEND = '● On track · ◆ At risk: a task is overdue · ▲ Behind: a milestone is overdue'

export const TEAM_STATUSES: TeamStatusValue[] = ['ON_TRACK', 'AT_RISK', 'BEHIND']

export function isTeamStatus(v: unknown): v is TeamStatusValue {
  return v === 'ON_TRACK' || v === 'AT_RISK' || v === 'BEHIND'
}

/** Behind if a milestone is overdue, else At risk if a task is overdue, else On track. */
export function suggestStatus(input: { overdueTasks: number; overdueMilestones: number }): TeamStatusValue {
  if (input.overdueMilestones > 0) return 'BEHIND'
  if (input.overdueTasks > 0) return 'AT_RISK'
  return 'ON_TRACK'
}

function keyWeekday(key: string): number {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

function addDays(key: string, days: number): string {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d) + days * 86400000).toISOString().slice(0, 10)
}

export function timeToMinutes(time: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time.trim())
  if (!m) return 0
  return Number(m[1]) * 60 + Number(m[2])
}

/**
 * The check-in the page is about (yyyy-mm-dd). weekday: 0 = Sunday ... 6 = Saturday.
 * todayKey must be today in the PLAN's time zone: on check-in day the check-in stays current for the whole
 * day (before, during and after the call), so notes, updates and "Save and post" all stay on it until
 * midnight in the plan's zone. The next day it moves to the following week.
 * `time` and `nowMinutes` are accepted for older callers but no longer move the day.
 */
export function nextCheckIn(weekday: number, _time: string, todayKey: string, _nowMinutes?: number): string {
  const today = keyWeekday(todayKey)
  const ahead = (((weekday - today) % 7) + 7) % 7
  return addDays(todayKey, ahead)
}

/**
 * Which decisions go in a check-in post: every decision logged (createdAt) after the previous check-in
 * post, whatever date the decision itself carries. With no earlier post, every decision so far.
 * Oldest first, as the post lists them.
 */
export function decisionsForPost<T extends { createdAt: Date }>(decisions: T[], previousPostedAt: Date | null): T[] {
  return decisions
    .filter((d) => previousPostedAt === null || d.createdAt.getTime() > previousPostedAt.getTime())
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
}

/** The three agenda lists: overdue tasks, waiting items (longest first), decisions needed. */
export function buildAgenda(tasks: PlanTaskDTO[], updates: TeamUpdateDTO[]): CheckInDTO['agenda'] {
  const open = tasks.filter((t) => t.group !== 'DONE')
  // A task whose only reason to wait is a task that is already done is not waiting any more.
  const doneIds = new Set(tasks.filter((t) => t.group === 'DONE').map((t) => t.id))
  const stillWaiting = (t: PlanTaskDTO) =>
    t.waitingOnUser !== null ||
    (t.waitingOnTask !== null ? !doneIds.has(t.waitingOnTask.id) : t.waitingSince !== null)
  const overdue = open
    .filter((t) => t.overdue)
    .sort((a, b) => (a.dueDay ?? '').localeCompare(b.dueDay ?? '') || a.title.localeCompare(b.title))
  const waiting = open
    .filter(stillWaiting)
    .sort((a, b) => (b.waitingDays ?? 0) - (a.waitingDays ?? 0) || a.title.localeCompare(b.title))
  const needsDecision = updates
    .filter((u) => (u.needsHelp ?? '').trim() !== '')
    .map((u) => ({ teamName: u.teamName, text: (u.needsHelp as string).trim() }))
  return { overdue, waiting, needsDecision }
}

/**
 * Who hears that a blocker is done: the assignee of each open task waiting on it, except the person who
 * finished it. One notice per waiting task.
 */
export function blockerDoneNotices(
  blocker: { id: string; title: string },
  waiting: { id: string; title: string; assigneeId: string | null }[],
  actorId: string
): { userId: string; taskId: string; message: string }[] {
  return waiting
    .filter((t) => t.id !== blocker.id && t.assigneeId && t.assigneeId !== actorId)
    .map((t) => ({
      userId: t.assigneeId as string,
      taskId: t.id,
      message: `${blocker.title.replace(/[.!?]$/, '')} is done. You can carry on with ${t.title.replace(/[.!?]$/, '')}.`,
    }))
}

/** The blocker-done notice for an under-18 whose task waited on another team's task: never that task's title. */
export function minorCarryOnMessage(taskTitle: string): string {
  return `What your task was waiting on is done. You can carry on with ${taskTitle.replace(/[.!?]$/, '')}.`
}
