import { ADMIN_TEAM_LABEL, TEAM_MEMBER_LABEL } from '@/lib/messaging/display-name'
import { csvCell } from '@/app/(dashboard)/admin/prospects/journey-list'

// Tasks: pure rules shared by the server actions and the screens. No Prisma, no
// 'use server', so client components can import it. Tested in core.test.ts.
//
// A task has a Project (projectId: a shared project like Outreach, or a personal
// one) AND an optional Program (programId), as separate fields. "Waiting on
// someone" is a flag beside the status (waitingOn / waitingSince), not a status.

export type TaskStatusValue = 'TODO' | 'IN_PROGRESS' | 'IN_REVIEW' | 'COMPLETED'

/** The three statuses people see. IN_REVIEW is still in the enum and shows as Doing. */
export type TaskGroup = 'TODO' | 'DOING' | 'DONE'

export const TASK_GROUPS: TaskGroup[] = ['TODO', 'DOING', 'DONE']

export const GROUP_LABELS: Record<TaskGroup, string> = {
  TODO: 'To do',
  DOING: 'Doing',
  DONE: 'Done',
}

export function groupOf(status: TaskStatusValue | string): TaskGroup {
  if (status === 'COMPLETED') return 'DONE'
  if (status === 'IN_PROGRESS' || status === 'IN_REVIEW') return 'DOING'
  return 'TODO'
}

/** The status stored for a group someone picks. */
export function statusFor(group: TaskGroup): TaskStatusValue {
  if (group === 'DONE') return 'COMPLETED'
  if (group === 'DOING') return 'IN_PROGRESS'
  return 'TODO'
}

export function isTaskGroup(v: unknown): v is TaskGroup {
  return typeof v === 'string' && (TASK_GROUPS as string[]).includes(v)
}

/**
 * What to write when someone moves a task to `group`. Null when nothing changes
 * (an IN_REVIEW task set to Doing keeps IN_REVIEW). completedAt is set on Done
 * and cleared when it is reopened.
 */
export function statusChange(current: TaskStatusValue, group: TaskGroup, now: Date) {
  if (groupOf(current) === group) return null
  const status = statusFor(group)
  return { status, completedAt: status === 'COMPLETED' ? now : null }
}

/** Starting a timer on a To do task moves it to Doing; nothing else changes. */
export function startMovesToDoing(status: TaskStatusValue | string): boolean {
  return status === 'TODO'
}

/** The waiting fields of a task, as stored. */
export interface WaitingFields {
  waitingOn: string | null
  waitingSince: Date | null
  waitingOnTaskId: string | null
  waitingOnUserId: string | null
}

/**
 * What a task waiting on another task keeps once that task is done: the link to the task goes, and so does
 * the waiting flag itself unless the task also waits on a person.
 */
export function releaseFromBlocker(t: Pick<WaitingFields, 'waitingOnUserId'>) {
  return t.waitingOnUserId
    ? { waitingOnTaskId: null }
    : { waitingOnTaskId: null, waitingOn: null, waitingSince: null }
}

/**
 * The waiting fields as they should read when `doneIds` holds the tasks that are already done (a safety net
 * for rows written before blockers were released on Done). Unchanged when the blocker is still open.
 */
export function waitingAfterDoneBlockers<T extends WaitingFields>(t: T, doneIds: ReadonlySet<string>): T {
  if (!t.waitingOnTaskId || !doneIds.has(t.waitingOnTaskId)) return t
  return { ...t, ...releaseFromBlocker(t) }
}

/**
 * The waiting flag. Turning it on keeps the original waitingSince if it was
 * already on (editing the note doesn't restart the clock). Off clears both.
 */
export function waitingChange(
  current: { waitingOn: string | null; waitingSince: Date | null },
  waiting: boolean,
  note: string | null | undefined,
  now: Date
) {
  if (!waiting) return { waitingOn: null, waitingSince: null }
  const text = (note ?? '').trim()
  return { waitingOn: text, waitingSince: current.waitingSince ?? now }
}

export function isWaiting(t: { waitingSince: Date | string | null }): boolean {
  return t.waitingSince !== null
}

// ============================================
// Who may do what
// ============================================

export interface TaskOwnership {
  assigneeId: string | null
  createdById: string
  /** Who gave it to its current assignee (null on old rows: then the creator counts). */
  assignedById?: string | null
}

/** Who set the task, as far as the assignee is concerned: whoever gave it to them, else the creator. */
export function setterOf(task: TaskOwnership): string {
  return task.assignedById ?? task.createdById
}

/** The creator or the person who assigned it: the two who can lose sight of a task (see {@link stillLinked}). */
export function isSetter(task: TaskOwnership, userId: string): boolean {
  return task.createdById === userId || task.assignedById === userId
}

/**
 * Who may see and change a task: admins, the assignee, and the creator or assigner ONLY while
 * `viewerLinked` (see {@link stillLinked}). An admin moving a task to someone they could not give it
 * to (a minor, another coach's ambassador) cuts them out of it.
 */
export function canEditTask(task: TaskOwnership, viewer: { id: string; isAdmin: boolean }, viewerLinked: boolean): boolean {
  if (viewer.isAdmin) return true
  if (task.assigneeId === viewer.id) return true
  return isSetter(task, viewer.id) && viewerLinked
}

/**
 * Safeguarding: whether `person` (the task's creator or the one who assigned it) is still in its
 * thread. An admin always is (for anyone an admin may assign to); otherwise only while they could give
 * it to the CURRENT assignee today (`canAssignTo`, from the roles they hold now and the assignee's
 * current coach). A task with no assignee belongs to its creator; your own task always includes you.
 */
export function stillLinked(task: TaskOwnership, person: Assigner | null, assignee: AssignTarget | null): boolean {
  if (!person) return false
  if (task.assigneeId === null) return person.id === task.createdById
  if (task.assigneeId === person.id) return true
  if (!assignee || assignee.id !== task.assigneeId) return false
  return canAssignTo(person, assignee)
}

/**
 * Safeguarding: whether the person who set a task is still in its thread. True for their own tasks
 * (no assignee, or assigned to themselves); otherwise only while they could give it to the CURRENT
 * assignee today (`canAssignTo`, from the roles they hold now and the assignee's current coach).
 * So when an admin re-assigns an ambassador's task to a minor, or to another coach's ambassador,
 * or an ambassador moves to another coach, the creator loses sight of it straight away.
 */
export function creatorStillLinked(task: TaskOwnership, creator: Assigner | null, assignee: AssignTarget | null): boolean {
  if (task.assigneeId === null || task.assigneeId === task.createdById) return true
  if (!creator || creator.id !== task.createdById) return false
  return stillLinked(task, creator, assignee)
}

/**
 * Whether a task is on someone's own list ("My tasks", the Time page suggestions):
 * assigned to them, or one they created for nobody in particular. Tasks an
 * admin assigned to someone else stay on that person's list, not the admin's.
 */
export function isOnMyList(task: TaskOwnership, userId: string): boolean {
  return task.assigneeId === userId || (task.assigneeId === null && task.createdById === userId)
}

/** Prisma `where` for {@link isOnMyList}. */
export function myListWhere(userId: string) {
  return { OR: [{ assigneeId: userId }, { assigneeId: null, createdById: userId }] }
}

/** "Admin", "Coach" or "Ambassador" for the person who set a task, from their highest role. */
export function roleWord(role: string | null | undefined): string {
  if (role === 'ADMIN' || role === 'SUB_ADMIN') return 'Admin'
  if (role === 'COACH') return 'Coach'
  if (role === 'AMBASSADOR') return 'Ambassador'
  return ''
}

/**
 * "Added by you" when you set it, else who did ({@link setterOf}: whoever assigned it, else the creator):
 * "From Sharon Smith" (their name once, no role word), "From Admin team". `setter` is null when that login was removed.
 */
export function sourceLabel(task: TaskOwnership, userId: string, setter: { name: string; role: string } | null): string {
  if (setterOf(task) === userId) return 'Added by you'
  if (!setter) return 'From someone no longer on the team'
  return `From ${setter.name || unnamedLabel(setter.role)}`
}

/** Said instead of a name when a login has no profile name: never the email prefix. */
export function unnamedLabel(role: string | null | undefined): string {
  // Same stand-ins as src/lib/messaging/display-name.ts.
  return role === 'ADMIN' || role === 'SUB_ADMIN' ? ADMIN_TEAM_LABEL : TEAM_MEMBER_LABEL
}

/** Only an admin, or the creator / assigner while still linked, re-assigns a task, archives it or changes its details. */
export function canManageTask(task: TaskOwnership, viewer: { id: string; isAdmin: boolean }, viewerLinked: boolean): boolean {
  return viewer.isAdmin || (isSetter(task, viewer.id) && viewerLinked)
}

// ============================================
// Who may give a task to whom (A1). Enforced in the server actions.
// ============================================

export interface Assigner {
  id: string
  /** The current view is ADMIN. */
  isAdmin: boolean
  /** Their CoachProfile id when the current view is COACH, else null. */
  coachProfileId: string | null
}

export interface AssignTarget {
  id: string
  role: string
  extraRoles?: readonly string[] | null
  status: string
  /** Ambassador.coachId when the person is an ambassador, else null. */
  ambassadorCoachId: string | null
}

/**
 * Admin: anyone active holding COACH or AMBASSADOR. Coach: only their own ambassadors
 * (Ambassador.coachId = their coach profile). Everyone: themselves. Nobody else.
 */
export function canAssignTo(assigner: Assigner, target: AssignTarget): boolean {
  if (target.id === assigner.id) return true
  if (target.status !== 'ACTIVE') return false
  if (assigner.isAdmin) return canBeAssigned(target)
  if (assigner.coachProfileId) {
    const roles = [target.role, ...(target.extraRoles ?? [])]
    return roles.includes('AMBASSADOR') && target.ambassadorCoachId === assigner.coachProfileId
  }
  return false
}

/**
 * Who hears about a comment: the assignee, the person who assigned it and the creator (each of the last
 * two only while still linked: `linked` holds their ids), never the author, each once.
 */
export function commentRecipients(task: TaskOwnership, authorId: string, linked: ReadonlySet<string>): string[] {
  const keep = (id: string | null | undefined) => (id && linked.has(id) ? id : null)
  const ids = [task.assigneeId, keep(task.assignedById), keep(task.createdById)]
  return Array.from(new Set(ids.filter((id): id is string => Boolean(id) && id !== authorId)))
}

/** The in-app notice for a task given to someone (assign, re-assign, bulk re-assign). */
export function assignNotice(input: { titles: string[]; from: string; dueKey?: string | null }) {
  const { titles, from } = input
  if (titles.length === 1) {
    const t = titles[0]
    const due = input.dueKey ? ` Due ${formatDueDay(input.dueKey)}.` : ''
    return { title: `New task from ${from}`, message: `${t}${/[.!?]$/.test(t) ? '' : '.'}${due}` }
  }
  const shown = titles.slice(0, 3).join('; ')
  const more = titles.length > 3 ? `; and ${titles.length - 3} more` : ''
  return { title: `${titles.length} tasks from ${from}`, message: `${shown}${more}.` }
}

/** Where someone opens a task from a notice: the admin list for an admin who set it, else their own list. */
export function noticePathFor(
  user: { role: string; extraRoles?: readonly string[] | null },
  relation: 'assignee' | 'assigner',
  taskId: string
): string {
  const all = [user.role, ...(user.extraRoles ?? [])]
  if (relation === 'assigner' && all.includes('ADMIN')) return `/admin/tasks?task=${taskId}`
  if (all.includes('COACH')) return `/coach/tasks?task=${taskId}`
  if (all.includes('AMBASSADOR')) return `/ambassador/tasks?task=${taskId}`
  if (all.includes('ADMIN')) return `/admin/my-tasks?task=${taskId}`
  return '/'
}

/** Roles that can be given tasks (main role or extra roles). */
export const ASSIGNABLE_ROLES = ['COACH', 'AMBASSADOR'] as const

export function canBeAssigned(user: { role: string; extraRoles?: readonly string[] | null }): boolean {
  const all = [user.role, ...(user.extraRoles ?? [])]
  return ASSIGNABLE_ROLES.some((r) => all.includes(r))
}


// ============================================
// Due dates
// ============================================
// Due dates are calendar days, stored as midnight UTC of that day and compared
// as yyyy-MM-dd strings so a time zone can't move them.

const DAY_MS = 86_400_000

/** "2026-12-10" -> the stored instant (midnight UTC). Null for blank or invalid. */
export function dueDateFromInput(value: string | null | undefined): Date | null {
  if (!value) return null
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const d = new Date(`${value}T00:00:00.000Z`)
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) return null
  return d
}

/** The stored instant -> "2026-12-10". */
export function dueKey(due: Date | string | null): string | null {
  if (!due) return null
  return new Date(due).toISOString().slice(0, 10)
}

const WEEKDAY_WORDS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTH_WORDS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "Thu 10 Dec" for a yyyy-MM-dd day (the app's date style, same as the plan screens). */
export function formatDueDay(key: string): string {
  const [y, m, d] = key.slice(0, 10).split('-').map(Number)
  if (!y || !m || !d) return key
  const date = new Date(Date.UTC(y, m - 1, d))
  return `${WEEKDAY_WORDS[date.getUTCDay()]} ${d} ${MONTH_WORDS[m - 1]}`
}

/** "Wed 9 Dec, 9:13 pm" for a moment, in the reader's own clock (comments, history). */
export function formatMoment(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const h = d.getHours()
  const time = `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`
  return `${WEEKDAY_WORDS[d.getDay()]} ${d.getDate()} ${MONTH_WORDS[d.getMonth()]}, ${time}`
}

/** Whole days from `today` to `key` (both yyyy-MM-dd). Negative = in the past. */
export function daysUntil(key: string, today: string): number {
  return Math.round((Date.parse(`${key}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS)
}

export type DueKind = 'none' | 'overdue' | 'soon' | 'later' | 'done'

export interface DueLabel {
  kind: DueKind
  /** A word shown before the date ("Overdue", "Due soon"), never colour alone. Null for plain dates. */
  flag: string | null
  /** "Thu 10 Dec", or null without a due date. */
  date: string | null
  /** The whole thing as one line: "Due soon: Thu 10 Dec", "Due Tue 15 Dec", "No due date". */
  text: string
}

/** Within this many days (today counts as 0) a due date is "Due soon". */
export const DUE_SOON_DAYS = 2

/**
 * How a due date reads. Past = "Overdue"; today up to two days ahead = "Due soon";
 * later = "Due <date>". A Done task never shows a warning.
 */
export function dueLabel(due: Date | string | null, today: string, done = false): DueLabel {
  const key = dueKey(due)
  if (!key) return { kind: 'none', flag: null, date: null, text: 'No due date' }
  const date = formatDueDay(key)
  if (done) return { kind: 'done', flag: null, date, text: `Due ${date}` }
  const days = daysUntil(key, today)
  if (days < 0) return { kind: 'overdue', flag: 'Overdue', date, text: `Overdue: ${date}` }
  if (days <= DUE_SOON_DAYS) return { kind: 'soon', flag: 'Due soon', date, text: `Due soon: ${date}` }
  return { kind: 'later', flag: null, date, text: `Due ${date}` }
}

// ============================================
// Time zone and "today" (D1)
// ============================================

/** The server's zone when the viewer has none stored and the browser hasn't told us yet. */
export const TASK_ZONE_FALLBACK = 'America/Chicago'

export function isValidZone(zone: string | null | undefined): zone is string {
  if (!zone) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone })
    return true
  } catch {
    return false
  }
}

/**
 * The zone "today" is worked out in: the first valid of the person's stored zone (their discovery
 * host zone, if they have one), then the browser's zone, then America/Chicago.
 */
export function pickTaskZone(...candidates: (string | null | undefined)[]): string {
  return candidates.find(isValidZone) ?? TASK_ZONE_FALLBACK
}

/** Today's calendar day in `zone`, as yyyy-MM-dd. */
export function todayIn(zone: string, now: Date = new Date()): string {
  return now.toLocaleDateString('en-CA', { timeZone: pickTaskZone(zone), year: 'numeric', month: '2-digit', day: '2-digit' })
}

/** Adds whole days to a yyyy-MM-dd day. */
export function addDaysToKey(key: string, days: number): string {
  return new Date(Date.parse(`${key}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
}

/** The Sunday-to-Saturday week holding `today`. */
export function weekOf(today: string): { start: string; end: string } {
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay()
  const start = addDaysToKey(today, -dow)
  return { start, end: addDaysToKey(start, 6) }
}

// ============================================
// Grouping My tasks (T2)
// ============================================

export type DueBucket = 'overdue' | 'today' | 'upcoming' | 'none'
export const DUE_BUCKETS: DueBucket[] = ['overdue', 'today', 'upcoming', 'none']
export const DUE_BUCKET_LABELS: Record<DueBucket, string> = {
  overdue: 'Overdue',
  today: 'Today',
  upcoming: 'Upcoming',
  none: 'No date',
}

export function dueBucket(due: Date | string | null, today: string): DueBucket {
  const key = dueKey(due)
  if (!key) return 'none'
  if (key < today) return 'overdue'
  if (key === today) return 'today'
  return 'upcoming'
}

/** Open tasks under Overdue / Today / Upcoming / No date, empty headings left out, order kept. */
export function groupByDue<T extends { dueDate: string | null }>(tasks: T[], today: string) {
  return DUE_BUCKETS.map((bucket) => ({
    bucket,
    label: DUE_BUCKET_LABELS[bucket],
    tasks: tasks.filter((t) => dueBucket(t.dueDate, today) === bucket),
  })).filter((g) => g.tasks.length > 0)
}

/** The Done tab shows tasks finished in the last this-many days; older ones load with "Show older". */
export const DONE_RECENT_DAYS = 7

export function recentDoneSince(now: Date): Date {
  return new Date(now.getTime() - DONE_RECENT_DAYS * DAY_MS)
}

// ============================================
// Admin filters (M1)
// ============================================

export type DueFilter = 'overdue' | 'today' | 'week' | 'none'
export const DUE_FILTERS: DueFilter[] = ['overdue', 'today', 'week', 'none']
export const DUE_FILTER_LABELS: Record<DueFilter, string> = {
  overdue: 'Overdue',
  today: 'Due today',
  week: 'Due this week',
  none: 'No due date',
}

export function isDueFilter(v: unknown): v is DueFilter {
  return typeof v === 'string' && (DUE_FILTERS as string[]).includes(v)
}

/**
 * The `where` for a due filter (plain object, usable as Prisma TaskWhereInput). Due dates are stored
 * as midnight UTC of the day, so whole days compare exactly. Overdue never includes Done tasks.
 */
export function dueFilterWhere(filter: DueFilter, today: string) {
  const day = (k: string) => new Date(`${k}T00:00:00.000Z`)
  if (filter === 'none') return { dueDate: null }
  if (filter === 'today') return { dueDate: day(today) }
  if (filter === 'week') {
    const w = weekOf(today)
    return { dueDate: { gte: day(w.start), lte: day(w.end) } }
  }
  return { dueDate: { lt: day(today) }, status: { not: 'COMPLETED' as const } }
}

/** The latest of the given moments (status change, waiting change, comment), or null. */
export function latestOf(...dates: (Date | string | null | undefined)[]): string | null {
  const ms = dates.filter(Boolean).map((d) => new Date(d as Date | string).getTime()).filter((n) => !Number.isNaN(n))
  return ms.length ? new Date(Math.max(...ms)).toISOString() : null
}

/** Audit actions that count as an update for "Last update". */
export const UPDATE_ACTIONS = ['TASK_STATUS', 'TASK_WAITING', 'TASK_COMMENT'] as const

// ============================================
// History (A4)
// ============================================

/**
 * One line of a task's history, from its audit row. `names` maps user ids to names. `actorName` is who made
 * the change: a "released" line (a blocker was done) names them in the text, because the line is about the
 * waiting task's owner, not the actor (the panel shows such a line without the actor in front; see
 * historyNamesActor).
 */
export function historyLine(action: string, details: string | null, names: Map<string, string>, actorName?: string | null): string | null {
  let d: Record<string, unknown> = {}
  try {
    d = details ? (JSON.parse(details) as Record<string, unknown>) : {}
  } catch {
    d = {}
  }
  const who = (id: unknown) => (typeof id === 'string' ? names.get(id) ?? 'someone' : 'someone')
  const group = (s: unknown) => (typeof s === 'string' ? GROUP_LABELS[groupOf(s)] : '?')
  switch (action) {
    case 'TASK_CREATED':
      return 'Added the task'
    case 'TASK_ASSIGNED':
      return `Assigned it to ${who(d.to)}`
    case 'TASK_REASSIGNED':
      return `Re-assigned it from ${d.from ? who(d.from) : 'nobody'} to ${who(d.to)}`
    case 'TASK_ARCHIVED':
      return 'Archived the task'
    case 'TASK_STATUS':
      return `Moved it from ${group(d.from)} to ${group(d.to)}${d.by === 'timer' ? ' (started the timer)' : ''}`
    case 'TASK_WAITING':
      if (d.released) {
        const title = typeof d.blockerTitle === 'string' ? d.blockerTitle.trim() : ''
        // hideActor: an under-18 viewer and a blocker on another team (no task title, no adult's name).
        const by = !d.hideActor && actorName ? actorName.trim() : ''
        if (!title) return 'No longer waiting: what it was waiting on is done'
        return by ? `No longer waiting: "${title}" was done by ${by}` : `No longer waiting: "${title}" is done`
      }
      return d.waiting ? `Marked it waiting on ${typeof d.note === 'string' && d.note ? d.note : 'someone'}` : 'Turned off waiting on someone'
    case 'TASK_DUE':
      return typeof d.to === 'string' && d.to ? `Set the due date to ${formatDueDay(d.to)}` : 'Removed the due date'
    case 'TASK_UPDATED':
      return d.field === 'description' ? 'Changed the notes' : 'Changed the details'
    case 'TASK_COMMENT':
      return 'Added a comment'
    default:
      return null
  }
}

/** False for lines that are not "<actor> did X" (a blocker being done released the task): shown without a name in front. */
export function historyNamesActor(action: string, details: string | null): boolean {
  if (action !== 'TASK_WAITING' || !details) return true
  try {
    return !(JSON.parse(details) as Record<string, unknown>).released
  } catch {
    return true
  }
}

// ============================================
// CSV (M4)
// ============================================

/**
 * Rows to CSV with the app's shared csvCell (leaderboard and prospects exports): every cell quoted, a
 * leading = + - @ tab or CR defused, UTF-8 BOM so Excel reads accents, CRLF line endings.
 */
export function tasksCsv(rows: (string | number | null | undefined)[][]): string {
  return '\uFEFF' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n'
}

// ============================================
// Text
// ============================================

/**
 * "Outreach · Leadership Development", skipping blanks; "No project" if all are blank. A plan task also
 * names its team: "Leadership Summit 2027 · Venue & logistics".
 */
export function projectLine(
  projectName: string | null | undefined,
  programName: string | null | undefined,
  teamName?: string | null
): string {
  const parts = [projectName, teamName, programName].filter((p): p is string => Boolean(p && p.trim()))
  return parts.length ? parts.join(' · ') : 'No project'
}

/** Suggestions for "What are you working on?": open tasks whose title (or project/program) contains every word typed. */
export function matchTasks<T extends { title: string; projectName?: string | null; programName?: string | null }>(
  tasks: T[],
  query: string
): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return tasks
  return tasks.filter((t) => {
    const hay = [t.title, t.projectName ?? '', t.programName ?? ''].join(' ').toLowerCase()
    return words.every((w) => hay.includes(w))
  })
}

/** Sort for a list: overdue/soonest due first, then no due date, newest first among equals. */
export function compareTasks(
  a: { dueDate: string | null; createdAt: string },
  b: { dueDate: string | null; createdAt: string }
): number {
  if (a.dueDate && b.dueDate && a.dueDate !== b.dueDate) return a.dueDate < b.dueDate ? -1 : 1
  if (a.dueDate && !b.dueDate) return -1
  if (!a.dueDate && b.dueDate) return 1
  return a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0
}

/** An open task offered by "What are you working on?" on the Time page. */
export interface TimerTask {
  id: string
  title: string
  projectId: string | null
  projectName: string | null
  programName: string | null
  dueDate: string | null
  createdAt: string
  due: DueLabel
  /** The "Waiting on…" note ("someone" if blank), or null when not waiting. */
  waitingOn: string | null
}

export interface TaskView {
  id: string
  title: string
  description: string | null
  group: TaskGroup
  projectId: string | null
  projectName: string | null
  programId: string | null
  programName: string | null
  /** Midnight UTC of the due day, or null. Read with dueLabel(). */
  dueDate: string | null
  waitingOn: string | null
  waitingSince: string | null
  /** The event-plan team of a plan task, or null. */
  teamName: string | null
  /** "Added by you" / "From Casey Coach". */
  source: string
  assigneeId: string | null
  createdById: string
  /** Who gave it to the assignee; null on old rows (then the creator). */
  assignedById: string | null
  createdAt: string
  completedAt: string | null
  /** Minutes of tracked time on this task, everyone's, running timers up to now. */
  spentMinutes: number
  /** May re-assign, archive and change the details (the person who set it, or an admin). */
  canManage: boolean
}

export interface Option {
  id: string
  name: string
}

/** A task with who it is for, who set it, and its last update (admin list, "Given by me"). */
export interface TaskWithPerson extends TaskView {
  assigneeName: string
  creatorName: string
  /** Latest status change, waiting change or comment; null when nothing has happened yet. */
  lastUpdate: string | null
}
