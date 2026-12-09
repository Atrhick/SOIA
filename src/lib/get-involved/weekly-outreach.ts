/**
 * One-A-Day weekly total (owner decision 2026-12-09): the measure is how many people someone invited
 * THIS WEEK, not a daily run. "At the end of the week they've averaged one per day."
 *
 * - Targets: coach 7 a week, ambassador 1 a week (WEEKLY_TARGETS). Someone who is both uses the role
 *   of the screen they are on (the caller passes it).
 * - Weeks run Sunday to Saturday in US Central time (BUSINESS_TZ), the same weeks as tasks
 *   (`weekOf` in src/lib/tasks/core.ts) and timesheets (`weekDays` in src/lib/time.ts).
 * - Every invitation counts, not one per day: 3 on Monday = 3. Exceeding the target is fine ("9 of 7").
 *
 * Pure: no database (the activity is read in weekly-outreach-server.ts). Tested in weekly-outreach.test.ts.
 * Safe to import from client components.
 */
import { BUSINESS_TZ, businessDay } from './core'
import { addDaysToKey, weekOf } from '@/lib/tasks/core'

export type OutreachRole = 'COACH' | 'AMBASSADOR'

export const WEEKLY_TARGETS: Record<OutreachRole, number> = { COACH: 7, AMBASSADOR: 1 }
/** Weeks shown in the small history row ("Last 4 weeks"). */
export const HISTORY_WEEKS = 4

export function weeklyTarget(role: OutreachRole): number {
  return WEEKLY_TARGETS[role]
}

export interface WeekTotal {
  /** Sunday, yyyy-mm-dd (Central). */
  weekStart: string
  /** Saturday, yyyy-mm-dd (Central). */
  weekEnd: string
  count: number
  met: boolean
}

export interface WeeklyOutreach {
  role: OutreachRole
  /** Invitations so far this week. */
  count: number
  target: number
  met: boolean
  /** Sunday this week, yyyy-mm-dd (Central). */
  weekStart: string
  /** Saturday this week, yyyy-mm-dd (Central). */
  weekEnd: string
  /** Days of this week so far, today included: Sunday = 1 ... Saturday = 7. */
  daysElapsed: number
  /** Days left this week, today included: Sunday = 7 ... Saturday = 1. */
  daysLeft: number
  /** The weeks before this one, oldest first (HISTORY_WEEKS by default). */
  history: WeekTotal[]
}

/** The Sunday (yyyy-mm-dd, Central) of the week an instant falls in. */
export function weekStartOf(d: Date, tz = BUSINESS_TZ): string {
  return weekOf(businessDay(d, tz)).start
}

/** This week's total, target and the last few weeks, from activity instants measured at `now`. */
export function computeWeeklyOutreach(activity: Date[], role: OutreachRole, now: Date, opts: { weeks?: number; tz?: string } = {}): WeeklyOutreach {
  const tz = opts.tz ?? BUSINESS_TZ
  const weeks = opts.weeks ?? HISTORY_WEEKS
  const target = weeklyTarget(role)
  const today = businessDay(now, tz)
  const { start, end } = weekOf(today)
  const perWeek = new Map<string, number>()
  for (const d of activity) {
    if (d.getTime() > now.getTime()) continue
    const w = weekStartOf(d, tz)
    perWeek.set(w, (perWeek.get(w) ?? 0) + 1)
  }
  const count = perWeek.get(start) ?? 0
  const daysElapsed = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400_000) + 1
  const history: WeekTotal[] = []
  for (let i = weeks; i >= 1; i--) {
    const ws = addDaysToKey(start, -7 * i)
    const c = perWeek.get(ws) ?? 0
    history.push({ weekStart: ws, weekEnd: addDaysToKey(ws, 6), count: c, met: c >= target })
  }
  return { role, count, target, met: count >= target, weekStart: start, weekEnd: end, daysElapsed, daysLeft: 8 - daysElapsed, history }
}

// ---------- words (shared by the member pages, emails and admin) ----------

/** "5 of 7" (also "9 of 7": going past the target is fine). */
export function ofTarget(w: { count: number; target: number }): string {
  return `${w.count} of ${w.target}`
}

/** "3 days left this week" / "Today is the last day of this week". */
export function daysLeftText(daysLeft: number): string {
  return daysLeft <= 1 ? 'Today is the last day of this week.' : `${daysLeft} days left this week.`
}

/** One friendly line about where they are this week. */
export function weeklyEncouragement(w: { count: number; target: number }): string {
  if (w.count >= w.target) {
    if (w.target === 1) return w.count > 1 ? `You reached your goal this week, with ${w.count} invitations.` : 'You reached your goal of 1 invitation this week.'
    return w.count > w.target ? `You reached ${w.target} this week, and went past it. Thank you.` : `You reached ${w.target} this week.`
  }
  const left = w.target - w.count
  if (w.count === 0) return w.target === 1 ? 'Invite one person this week. One message is enough.' : `Your goal is ${w.target} this week. One message to one person is a good start.`
  return `${left} more to reach ${w.target} this week.`
}

/** "Last 4 weeks: 7, 5, 8, 7" (oldest first). */
export function historyText(history: WeekTotal[]): string {
  return `Last ${history.length} weeks: ${history.map((h) => h.count).join(', ')}`
}

const fmtDay = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
/** "Dec 6" for a yyyy-mm-dd day. */
export function shortDay(key: string): string {
  return fmtDay.format(new Date(`${key}T12:00:00Z`))
}
/** "Dec 6 – 12" or "Nov 29 – Dec 5". */
export function weekRangeLabel(start: string, end: string): string {
  const a = shortDay(start), b = shortDay(end)
  return a.split(' ')[0] === b.split(' ')[0] ? `${a} – ${b.split(' ')[1]}` : `${a} – ${b}`
}
