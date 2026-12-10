/**
 * Event plans: small pure helpers shared by the shell, the overview, the check-in and the set-up.
 * No hooks and no server code, so both server and client components can import them.
 * Day keys are yyyy-mm-dd and are formatted as calendar days (no time zone shift).
 */

import { PLAN_DEFAULT_ZONE, dueFromOffset, fmtClock, planZone, zoneLabel } from '@/lib/event-plans/dates'
import type { PlanAdultDTO, PlanHeaderDTO, PlanKindValue, PlanTaskDTO, PlanTeamDTO, PlanViewerRole } from '@/lib/event-plans/types'

/** The plan zone used for clock times (update deadline, decision times). The app's business zone. */
export const PLAN_TZ = PLAN_DEFAULT_ZONE

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const WEEKDAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function parts(key: string): { y: number; m: number; d: number; wd: number } {
  const [y, m, d] = key.slice(0, 10).split('-').map(Number)
  return { y, m, d, wd: new Date(Date.UTC(y, (m || 1) - 1, d || 1)).getUTCDay() }
}

/** "Sat 24 Apr", "Sat 24 Apr 2027" (year), "24 Apr" (short). */
export function fmtDay(key: string | null | undefined, opts: { year?: boolean; short?: boolean } = {}): string {
  if (!key) return ''
  const { y, m, d, wd } = parts(key)
  const base = `${d} ${MONTHS[m - 1]}`
  if (opts.short) return base
  return `${WEEKDAYS[wd]} ${base}${opts.year ? ` ${y}` : ''}`
}

/** "Tuesday" for a day key. */
export function weekdayLong(key: string): string {
  return WEEKDAYS_LONG[parts(key).wd]
}

/** "18:00" -> "6 pm", "18:30" -> "6:30 pm", "12:00" -> "12 pm". */
export function fmtTime(time: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time.trim())
  if (!m) return time
  const h = Number(m[1])
  const min = Number(m[2])
  const suffix = h >= 12 ? 'pm' : 'am'
  const h12 = h % 12 === 0 ? 12 : h % 12
  return min === 0 ? `${h12} ${suffix}` : `${h12}:${String(min).padStart(2, '0')} ${suffix}`
}

/** The plan's zone, sent on the header by getPlanForViewer (null/missing = America/Chicago). */
export function headerZone(header: PlanHeaderDTO): string {
  return planZone({ timeZone: (header as PlanHeaderDTO & { timeZone?: string | null }).timeZone ?? null })
}

/** An ISO time in the plan zone, with the zone: "Mon 14 Dec · 9 pm CT". */
export function fmtIsoInZone(iso: string | null | undefined, zone: string = PLAN_TZ): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const key = date.toLocaleDateString('en-CA', { timeZone: zone })
  const hm = date.toLocaleTimeString('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hour12: false })
  return `${fmtDay(key)} · ${fmtClock(hm)} ${zoneLabel(zone, date)}`
}

/** An ISO time as a day in the plan zone: "Tue 8 Dec". */
export function fmtIsoDay(iso: string | null | undefined, zone: string = PLAN_TZ): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return fmtDay(iso)
  return fmtDay(date.toLocaleDateString('en-CA', { timeZone: zone }))
}

/** Today's day key in the plan zone. */
export function todayKey(zone: string = PLAN_TZ): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: zone })
}

/** Today, the same day the loader used: the event day minus the days to go. */
export function todayFromHeader(header: Pick<PlanHeaderDTO, 'eventDay' | 'daysToGo'>): string {
  return dueFromOffset(header.eventDay, -header.daysToGo)
}

/** Whole days from a to b (b - a). */
export function daysBetween(a: string, b: string): number {
  const pa = parts(a)
  const pb = parts(b)
  return Math.round((Date.UTC(pb.y, pb.m - 1, pb.d) - Date.UTC(pa.y, pa.m - 1, pa.d)) / 86400000)
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`
}

/** "136 days to go", "Today", "3 days ago". */
export function daysToGoWords(n: number): { big: string; small: string } {
  if (n === 0) return { big: 'Today', small: 'event day' }
  if (n < 0) return { big: String(-n), small: -n === 1 ? 'day ago' : 'days ago' }
  return { big: String(n), small: n === 1 ? 'day to go' : 'days to go' }
}

export function firstName(name: string | null | undefined): string {
  const full = (name ?? '').trim()
  // Stand-in names ("Admin team", "Team member", "Someone removed", and the older lowercase "the Admin team")
  // have no first name: keep them whole, capitalised so they can start a line.
  if (!full) return 'Someone'
  if (/^the admin team$/i.test(full)) return 'Admin team'
  if (/^(admin team|team member|someone removed|someone on the team)$/i.test(full)) return full[0].toUpperCase() + full.slice(1)
  return full.split(/\s+/)[0]
}

/** "Venue & logistics" -> "Venue": the short team name used in small print. */
export function shortTeam(name: string | null | undefined): string {
  return (name ?? '').split(/\s+(?:&|and)\s+|,/)[0].trim() || (name ?? '')
}

export const KIND_LABEL: Record<PlanKindValue, string> = {
  CONFERENCE: 'Conference',
  MEETING: 'Meeting',
  BLANK: 'Event',
}

export const VIEWER_ROLE_LABEL: Record<PlanViewerRole, string> = {
  ADMIN: 'Admin',
  EVENT_LEAD: 'Event lead',
  SAFEGUARDING_LEAD: 'Safeguarding lead',
  TEAM_LEAD: 'Team lead',
  MEMBER: 'Team member',
  MINOR: 'Team member',
}

/** /admin/plans from /admin/plans/<id>. */
export function plansListPath(basePath: string): string {
  return basePath.replace(/\/[^/]+$/, '')
}

/** The viewer's "My tasks" page. */
export function myTasksPath(basePath: string): string {
  if (basePath.startsWith('/admin')) return '/admin/my-tasks'
  if (basePath.startsWith('/ambassador')) return '/ambassador/tasks'
  return '/coach/tasks'
}

export function teamHref(basePath: string, teamId: string | null): string {
  return teamId ? `${basePath}/teams?team=${encodeURIComponent(teamId)}` : `${basePath}/teams`
}

/** True when a task counts as "Waiting on someone" (the same rule as the agenda). */
export function isWaiting(t: PlanTaskDTO): boolean {
  return t.waitingSince !== null || t.waitingOnTask !== null || t.waitingOnUser !== null
}

/** How long someone has waited: "since today", "for 1 day", "for 9 days" (never "0 days"). */
export function waitedFor(days: number): string {
  return days <= 0 ? 'since today' : `for ${plural(days, 'day')}`
}

/** "Longest: 9 days", or "Longest: started today" (never "0 days"). */
export function longestWaitWords(days: number): string {
  return days <= 0 ? 'Longest: started today' : `Longest: ${plural(days, 'day')}`
}

/** "waiting on Lina for 9 days", "can't start until "Sign the venue contract" is done". */
export function waitingWords(t: PlanTaskDTO): string | null {
  if (!isWaiting(t)) return null
  const days = t.waitingDays !== null ? ` ${waitedFor(t.waitingDays)}` : ''
  if (t.waitingOnUser) return `waiting on ${firstName(t.waitingOnUser.name)}${days}`
  if (t.waitingOnTask) return `can't start until "${t.waitingOnTask.title}" is done`
  if (t.waitingOn) return `waiting on ${t.waitingOn}${days}`
  return `waiting on someone${days}`
}

/** Who may log a decision: admin, the event lead and team leads. */
export function canLogDecision(plan: PlanAdultDTO): boolean {
  // A team lead always leads a team with canEdit (canEditTeam), so the flags alone decide; that way the
  // read-only plan an admin gets while viewing as someone (read-only.ts) offers no "Log a decision".
  return plan.header.canEditPlan || plan.teams.some((t) => t.canEdit)
}

/** Teams the viewer may add a task to (all of them for admin / event lead, else the teams they lead). */
export function taskTeams(plan: PlanAdultDTO): PlanTeamDTO[] {
  return plan.header.canEditPlan ? plan.teams : plan.teams.filter((t) => t.canEdit)
}

/** The props PlanShell needs to offer "Add task", or null when the viewer can't add tasks. */
export function addTaskProps(plan: PlanAdultDTO): { teams: PlanTeamDTO[]; assignable: PlanAdultDTO['assignable'] } | null {
  const teams = taskTeams(plan)
  return teams.length > 0 ? { teams, assignable: plan.assignable } : null
}
