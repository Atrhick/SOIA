/**
 * Event plans: run of show rules. Pure (no server code), shared by ros-server.ts, the actions
 * (src/lib/actions/event-plan-run-of-show.ts) and the screens.
 *
 * - Times are "HH:MM", 24-hour, in the plan's zone. Days are yyyy-mm-dd day keys.
 * - The run of show locks 2 days before the event (or earlier, when someone presses "Lock now").
 *   Before the lock: admin, event lead and team leads edit. After it: only admin and event lead.
 * - `runOfShowVersion` is the version being worked on. A row edited while it is version N (N > 1) gets
 *   changedInVersion = N; if its start moved, previousStart keeps the start it had in version N - 1. A row
 *   added in version N keeps previousStart = NEW_IN_VERSION (it had no start in version N - 1).
 */

import { dueFromOffset, fmtClock, fmtPlanClock, offsetFromDue, planZone, zoneLabel, zonedInstant } from './dates'
import type { PlanViewerRole } from './types'

export const LOCK_OFFSET_DAYS = -2

export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/

/** The day the run of show locks: 2 days before the event. */
export function lockDay(eventDayKey: string): string {
  return dueFromOffset(eventDayKey, LOCK_OFFSET_DAYS)
}

/** Locked when someone locked it, or once today (in the plan zone) reaches the lock day. */
export function isLocked(input: { lockedAt: Date | string | null | undefined; eventDay: string; today: string }): boolean {
  if (input.lockedAt) return true
  return input.today >= lockDay(input.eventDay)
}

/** Who may change rows and "If something goes wrong". */
export function canEditRunOfShow(input: { role: PlanViewerRole; leadsATeam: boolean; locked: boolean }): boolean {
  if (input.role === 'MINOR') return false
  if (input.role === 'ADMIN' || input.role === 'EVENT_LEAD') return true
  if (input.locked) return false
  return input.role === 'TEAM_LEAD' || input.leadsATeam
}

/** "Lock now" and "Save as version N+1": admin or event lead. */
export function canLockRunOfShow(role: PlanViewerRole): boolean {
  return role === 'ADMIN' || role === 'EVENT_LEAD'
}

export const LOCK_NEEDS_OWNERS = (n: number) =>
  n === 1
    ? 'One row has nobody on point. Give it an owner before you lock the run of show.'
    : `${n} rows have nobody on point. Give each one an owner before you lock the run of show.`

export const OWNER_NEEDED_AFTER_LOCK = 'The run of show is locked, so every row needs someone on point. Pick an owner.'

/** Error text when locking isn't allowed yet, else null. */
export function lockProblem(rows: { ownerId: string | null }[]): string | null {
  const missing = rows.filter((r) => !r.ownerId).length
  return missing ? LOCK_NEEDS_OWNERS(missing) : null
}

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

export type RosStatus = 'READY' | 'NEEDS_OWNER' | 'CHANGED'

export const ROS_STATUS_META: Record<RosStatus, { word: string; shape: string; className: string; textClass: string }> = {
  READY: { word: 'Ready', shape: '●', className: 'text-[#15803D] bg-[#F0FDF4]', textClass: 'text-[#15803D]' },
  NEEDS_OWNER: { word: 'Needs owner', shape: '▲', className: 'text-[#B91C1C] bg-[#FEF2F2]', textClass: 'text-[#B91C1C]' },
  CHANGED: { word: 'Changed', shape: '■', className: 'text-[#0369A1] bg-[#F0F9FF]', textClass: 'text-[#0369A1]' },
}

/** Needs owner beats Changed; Changed = edited while this version is open (never in version 1). */
export function rowStatus(row: { ownerId: string | null; changedInVersion: number | null }, version: number): RosStatus {
  if (!row.ownerId) return 'NEEDS_OWNER'
  if (version > 1 && row.changedInVersion === version) return 'CHANGED'
  return 'READY'
}

export type RosSummary = { ready: number; needsOwner: number; changed: number; sinceVersion: number | null }

/** "● Ready N · ▲ Needs owner N · ■ Changed N since version N-1". */
export function changeSummary(rows: { ownerId: string | null; changedInVersion: number | null }[], version: number): RosSummary {
  const s: RosSummary = { ready: 0, needsOwner: 0, changed: 0, sinceVersion: version > 1 ? version - 1 : null }
  for (const r of rows) {
    const st = rowStatus(r, version)
    if (st === 'READY') s.ready++
    else if (st === 'NEEDS_OWNER') s.needsOwner++
    else s.changed++
  }
  return s
}

export function summaryText(s: RosSummary): string {
  const parts = [`● Ready ${s.ready}`, `▲ Needs owner ${s.needsOwner}`]
  if (s.sinceVersion !== null) parts.push(`■ Changed ${s.changed} since version ${s.sinceVersion}`)
  return parts.join(' · ')
}

/**
 * Marker kept in previousStart for a row added while this version is open: it has no start "in the previous
 * version", so it must never show "Was 09:30 in version N-1" (not even after it is moved).
 */
export const NEW_IN_VERSION = 'new'

type MarkRow = { changedInVersion: number | null; previousStart: string | null; createdAt?: Date | string | null }

/**
 * Was this row added while the current version is open (so it did not exist in the previous version)?
 * - Rows added since this fix carry the NEW_IN_VERSION marker.
 * - Older rows: added at or after the moment this version was opened ("Save as version N"), when that is known.
 */
export function isNewInVersion(row: MarkRow, version: number, versionOpenedAt?: Date | string | null): boolean {
  if (version <= 1 || row.changedInVersion !== version) return false
  if (row.previousStart === NEW_IN_VERSION) return true
  if (versionOpenedAt && row.createdAt) return new Date(row.createdAt).getTime() >= new Date(versionOpenedAt).getTime()
  return false
}

/** A real earlier start ("09:30"), or null (none, or the NEW_IN_VERSION marker). */
function savedStartOf(previousStart: string | null): string | null {
  return previousStart && TIME_RE.test(previousStart) ? previousStart : null
}

/**
 * "Was 09:30 in version 2", or null when the start didn't move, or the row didn't exist in the previous
 * version (added in this one).
 */
export function changedNote(
  row: MarkRow,
  version: number,
  versionOpenedAt?: Date | string | null,
  /** How to show the earlier start (A14: "9:30 am CT", rosTime); default as stored. */
  fmtTime: (hhmm: string) => string = (t) => t
): string | null {
  if (version <= 1 || row.changedInVersion !== version) return null
  if (isNewInVersion(row, version, versionOpenedAt)) return null
  const prev = savedStartOf(row.previousStart)
  if (!prev) return null
  return `Was ${fmtTime(prev)} in version ${version - 1}`
}

/**
 * What an edit writes to changedInVersion / previousStart.
 * - Version 1 (nothing saved yet): nothing is marked.
 * - previousStart keeps the start from the last saved version, even after several edits in this version;
 *   moving it back to that start clears it.
 * - A row added in this version keeps the NEW_IN_VERSION marker however often it moves: it had no earlier start.
 */
export function editMarks(input: {
  version: number
  row: { startTime: string } & MarkRow
  newStart: string
  /** When the current version was opened ("Save as version N"), if known. */
  versionOpenedAt?: Date | string | null
}): { changedInVersion: number | null; previousStart: string | null } {
  const { version, row, newStart } = input
  if (version <= 1) return { changedInVersion: row.changedInVersion, previousStart: row.previousStart }
  if (isNewInVersion(row, version, input.versionOpenedAt)) return { changedInVersion: version, previousStart: NEW_IN_VERSION }
  const sameVersion = row.changedInVersion === version
  const kept = sameVersion ? savedStartOf(row.previousStart) : null
  const savedStart = kept ?? row.startTime
  const previousStart = newStart === savedStart ? null : savedStart
  return { changedInVersion: version, previousStart }
}

/** What a new row gets: marked changed (and new in this version) once a version has been saved. */
export function newRowMarks(version: number): { changedInVersion: number | null; previousStart: string | null } {
  return version > 1 ? { changedInVersion: version, previousStart: NEW_IN_VERSION } : { changedInVersion: null, previousStart: null }
}

// ---------------------------------------------------------------------------
// Times
// ---------------------------------------------------------------------------

export function toMinutes(hhmm: string): number {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm || '')
  if (!m) return 0
  return Number(m[1]) * 60 + Number(m[2])
}

export function fromMinutes(total: number): string {
  const t = ((Math.round(total) % 1440) + 1440) % 1440
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`
}

/** End of a row: "08:00" + 90 -> "09:30". `nextDay` when it runs past midnight. */
export function endTime(start: string, minutes: number): { time: string; nextDay: boolean } {
  const total = toMinutes(start) + Math.max(0, Math.round(minutes))
  return { time: fromMinutes(total), nextDay: total >= 1440 }
}

type Sortable = { day: string; startTime: string; sortOrder: number; id?: string }

/** Running order: by day, then start time, then the manual order (rows at the same time). */
export function compareRows(a: Sortable, b: Sortable): number {
  if (a.day !== b.day) return a.day < b.day ? -1 : 1
  const t = toMinutes(a.startTime) - toMinutes(b.startTime)
  if (t !== 0) return t
  if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder
  return (a.id ?? '').localeCompare(b.id ?? '')
}

export function sortRows<T extends Sortable>(rows: T[]): T[] {
  return [...rows].sort(compareRows)
}

/**
 * A14 (QA round 4): run-of-show times read like the rest of the app ("6 pm CT"; fmtClock keeps minutes that
 * aren't :00). The zone label is the one in force at that time on that day (daylight saving).
 * rosTime("08:30", "America/Chicago", "2027-03-01") -> "8:30 am CT".
 */
export function rosTime(hhmm: string, zone: string, dayKey: string): string {
  return fmtPlanClock(hhmm, planZone({ timeZone: zone }), dayKey)
}

/**
 * "8 am – 2 pm CT": a start and end with the zone shown once (taken at the start). An end at midnight or later
 * reads as the clock time ("11 pm – 12:30 am CT").
 */
export function rosTimeRange(start: string, end: string, zone: string, dayKey: string): string {
  const tz = planZone({ timeZone: zone })
  // "8 – 8:30 am CT": when both ends share am/pm, say it once (QA B14). Non-breaking spaces keep "8:30 am CT" together.
  const a = fmtClock(start)
  const b = fmtClock(end)
  const sameHalf = /(am|pm)$/.test(a) && a.slice(-2) === b.slice(-2)
  const from = sameHalf ? a.slice(0, -3) : a
  return `${from} – ${b} ${zoneLabel(tz, zonedInstant(dayKey, start, tz))}`.replace(/ (am|pm)/g, '\u00a0$1').replace(/ ([A-Z]{2,5})$/, '\u00a0$1')
}

/** "8 am – 2 pm CT" for the rows on one day (earliest start to latest end), or null with no rows. */
export function dayRangeLabel(rows: { day: string; startTime: string; minutes: number }[], day: string, zone: string): string | null {
  const own = rows.filter((r) => r.day === day)
  if (!own.length) return null
  const start = Math.min(...own.map((r) => toMinutes(r.startTime)))
  const end = Math.max(...own.map((r) => toMinutes(r.startTime) + r.minutes))
  return rosTimeRange(fromMinutes(start), fromMinutes(end), zone, day)
}

/** "07:00–17:30" for the rows on one day (latest end), or null with no rows. Raw 24-hour; screens use dayRangeLabel. */
export function dayRange(rows: { day: string; startTime: string; minutes: number }[], day: string): string | null {
  const own = rows.filter((r) => r.day === day)
  if (!own.length) return null
  const start = Math.min(...own.map((r) => toMinutes(r.startTime)))
  const end = Math.max(...own.map((r) => toMinutes(r.startTime) + r.minutes))
  return `${fromMinutes(start)}–${end >= 1440 ? '24:00' : fromMinutes(end)}`
}

/**
 * Up/down: swap a row with its neighbour in the running order.
 * - Same day and same start (things running side by side): only the manual order swaps.
 * - Same day, different starts: the two swap slots. The lower row takes the upper row's start, and the
 *   other row follows it after its length plus any gap that was between them.
 * - Different days: refused (change the row's day instead).
 */
export function swapPlan(
  upper: { id: string; day: string; startTime: string; minutes: number; sortOrder: number },
  lower: { id: string; day: string; startTime: string; minutes: number; sortOrder: number }
):
  | { ok: true; updates: { id: string; startTime: string; sortOrder: number }[] }
  | { ok: false; error: string } {
  if (upper.day !== lower.day) return { ok: false, error: 'That row is already the first or last on its day. Change its day instead.' }
  if (upper.startTime === lower.startTime) {
    const lowerOrder = upper.sortOrder === lower.sortOrder ? upper.sortOrder - 1 : upper.sortOrder
    return {
      ok: true,
      updates: [
        { id: lower.id, startTime: lower.startTime, sortOrder: lowerOrder },
        { id: upper.id, startTime: upper.startTime, sortOrder: lower.sortOrder },
      ],
    }
  }
  const s = toMinutes(upper.startTime)
  const gap = Math.max(0, toMinutes(lower.startTime) - (s + upper.minutes))
  const newUpperStart = s + lower.minutes + gap
  if (newUpperStart >= 1440) return { ok: false, error: 'That move would run past midnight. Change the times instead.' }
  return {
    ok: true,
    updates: [
      { id: lower.id, startTime: upper.startTime, sortOrder: lower.sortOrder },
      { id: upper.id, startTime: fromMinutes(newUpperStart), sortOrder: upper.sortOrder },
    ],
  }
}

// ---------------------------------------------------------------------------
// Print per role
// ---------------------------------------------------------------------------

export const AUDIENCES = ['SPEAKERS', 'CHECK_IN'] as const
export type RosAudience = (typeof AUDIENCES)[number]
export const AUDIENCE_LABEL: Record<RosAudience, string> = { SPEAKERS: 'Speakers', CHECK_IN: 'Check-in desk' }

export type PrintView = { kind: 'all' } | { kind: 'speakers' } | { kind: 'check-in' } | { kind: 'person'; userId: string }

export function parsePrintView(raw: string | string[] | undefined | null): PrintView {
  const v = (Array.isArray(raw) ? raw[0] : raw)?.trim() ?? ''
  if (!v || v === 'all') return { kind: 'all' }
  if (v === 'speakers') return { kind: 'speakers' }
  if (v === 'check-in') return { kind: 'check-in' }
  if (/^[A-Za-z0-9_-]{1,64}$/.test(v)) return { kind: 'person', userId: v }
  return { kind: 'all' }
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Is this person named in a support text? Full name, or first name as a whole word. */
export function namedIn(text: string | null | undefined, name: string): boolean {
  if (!text || !name.trim()) return false
  const whole = (w: string) => new RegExp(`(^|[^\\p{L}])${escapeRe(w)}([^\\p{L}]|$)`, 'iu').test(text)
  const full = name.trim().replace(/\s+/g, ' ')
  // Whole words only, so "Mia" doesn't match "Miami".
  if (whole(full)) return true
  const first = full.split(' ')[0]
  if (first.length < 2) return false
  return whole(first)
}

/** Is this full name in the text, as whole words ("Pervis Taylor" in "Pervis Taylor (host)")? */
export function fullNameIn(text: string | null | undefined, name: string): boolean {
  const full = name.trim().replace(/\s+/g, ' ')
  if (!text || full.length < 3) return false
  return new RegExp(`(^|[^\\p{L}])${escapeRe(full)}([^\\p{L}]|$)`, 'iu').test(text)
}

/** Does a row name one of the plan's speakers (People tab, kind SPEAKER) in its title, support or notes? */
export function namesASpeaker(row: { title?: string | null; support: string | null; notes?: string | null }, speakerNames: string[]): boolean {
  const text = [row.title, row.support, row.notes].filter(Boolean).join('\n')
  return speakerNames.some((n) => fullNameIn(text, n))
}

/**
 * The rows one printed copy holds.
 * - Speakers: rows ticked "Also print for Speakers", plus rows that name one of the plan's speakers.
 * - Check-in desk: rows ticked "Check-in desk".
 * - One person: rows they are on point for, or named in under Support.
 */
export function rowsForView<
  T extends { ownerId: string | null; title?: string | null; support: string | null; notes?: string | null; audiences: string[] },
>(rows: T[], view: PrintView, ctx: { speakerNames?: string[]; personName?: string }): T[] {
  switch (view.kind) {
    case 'all':
      return rows
    case 'speakers':
      return rows.filter((r) => r.audiences.includes('SPEAKERS') || namesASpeaker(r, ctx.speakerNames ?? []))
    case 'check-in':
      return rows.filter((r) => r.audiences.includes('CHECK_IN'))
    case 'person':
      return rows.filter((r) => r.ownerId === view.userId || namedIn(r.support, ctx.personName ?? ''))
  }
}

/** A "Venue & logistics"-style team. */
export const isVenueTeam = (name: string) => /venue/i.test(name)

// ---------------------------------------------------------------------------
// Privacy: under-18s' consent, sensitive "If something goes wrong" entries, printing someone else's rows
// ---------------------------------------------------------------------------

/**
 * May this viewer see an under-18's parent-consent status (on screen and in print)?
 * Admin, the event lead, the safeguarding lead and the lead of a team the under-18 is on. Every other adult
 * sees only the first name and the named supervisor (needed for safety on the day).
 */
export function canSeeMinorConsent(input: {
  role: PlanViewerRole
  viewerId: string
  safeguardingLeadId: string | null
  /** Leads of the teams this under-18 is a member of. */
  minorTeamLeadIds: string[]
}): boolean {
  const { role, viewerId } = input
  if (role === 'MINOR') return false
  if (role === 'ADMIN' || role === 'EVENT_LEAD' || role === 'SAFEGUARDING_LEAD') return true
  if (input.safeguardingLeadId && viewerId === input.safeguardingLeadId) return true
  return input.minorTeamLeadIds.includes(viewerId)
}

/** Words that mean an entry is about under-18s. Over-matching is fine: it only narrows who can edit. */
const MINOR_WORDS_RE =
  /(^|[^A-Za-z\u00C0-\u024F])(child|children|kid|kids|young (person|people|ones?)|youth|youths|youngster|youngsters|minor|minors|under[\s-]*18s?|under[\s-]*eighteens?|teen|teens|teenager|teenagers|juvenile|juveniles|safeguard[a-z]*|parent|parents|guardian|guardians)(?=[^A-Za-z\u00C0-\u024F]|$)/i

/**
 * Is an "If something goes wrong" entry sensitive: its decider is the safeguarding lead, or it is about
 * under-18s (wording, or it names an under-18 on the plan by first name)?
 */
export function isSensitiveWhatIf(
  w: { situation: string; response: string; deciderId: string },
  ctx: { safeguardingLeadId: string | null; minorNames?: string[] }
): boolean {
  if (ctx.safeguardingLeadId && w.deciderId === ctx.safeguardingLeadId) return true
  const text = `${w.situation}\n${w.response}`
  if (MINOR_WORDS_RE.test(text)) return true
  return (ctx.minorNames ?? []).some((n) => namedIn(text, n))
}

/**
 * May this viewer edit or delete this "If something goes wrong" entry?
 * - Not sensitive: the run of show rule (canEditRunOfShow).
 * - Sensitive: only admin, the event lead and the safeguarding lead (the safeguarding lead only before the lock).
 */
export function canEditWhatIf(input: {
  role: PlanViewerRole
  viewerId: string
  safeguardingLeadId: string | null
  leadsATeam: boolean
  locked: boolean
  sensitive: boolean
}): boolean {
  const { role, locked } = input
  if (role === 'MINOR') return false
  if (role === 'ADMIN' || role === 'EVENT_LEAD') return true
  if (!input.sensitive) return canEditRunOfShow({ role, leadsATeam: input.leadsATeam, locked })
  if (locked) return false
  return !!input.safeguardingLeadId && input.viewerId === input.safeguardingLeadId
}

/** May this viewer add an "If something goes wrong" entry? Run of show editors, and the safeguarding lead before the lock. */
export function canAddWhatIf(input: {
  role: PlanViewerRole
  viewerId: string
  safeguardingLeadId: string | null
  leadsATeam: boolean
  locked: boolean
}): boolean {
  if (input.role === 'MINOR') return false
  if (canEditRunOfShow({ role: input.role, leadsATeam: input.leadsATeam, locked: input.locked })) return true
  return !input.locked && !!input.safeguardingLeadId && input.viewerId === input.safeguardingLeadId
}

/**
 * Printing rows for one person (`?for=<userId>`): everyone may print their own rows; printing another adult's
 * rows is for admin, the event lead and team leads.
 */
export function canPrintRowsFor(input: { role: PlanViewerRole; viewerId: string; targetId: string; leadsATeam: boolean }): boolean {
  if (input.role === 'MINOR') return false
  if (input.targetId === input.viewerId) return true
  return input.role === 'ADMIN' || input.role === 'EVENT_LEAD' || input.role === 'TEAM_LEAD' || input.leadsATeam
}

/**
 * F16 (QA round 3): moving the event moves the run of show with it. Every row moves by the same number of whole
 * calendar days as the event (from `fromEventDay` to `toEventDay`), so a row on "the day before" stays on the day
 * before. The start time is a wall-clock time in the plan's zone and is kept as it is: 07:00 stays 07:00 in the
 * plan's zone on the new day, across a daylight-saving change too (day keys are calendar days, not 24-hour steps).
 * Returns only rows whose day changes; nothing when the event day is unchanged or a day is not a valid key.
 */
export function rosDayMoves<T extends { id: string; day: string }>(
  rows: readonly T[],
  fromEventDay: string,
  toEventDay: string
): (T & { newDay: string })[] {
  const key = /^\d{4}-\d{2}-\d{2}$/
  if (!key.test(fromEventDay) || !key.test(toEventDay)) return []
  const shift = offsetFromDue(fromEventDay, toEventDay)
  if (!shift || !Number.isFinite(shift)) return []
  return rows.filter((r) => key.test(r.day)).map((r) => ({ ...r, newDay: dueFromOffset(r.day, shift) }))
}

/**
 * A5 (QA round 4): the run-of-show line of the "what moved" notice, "Run of show: 3 rows moved to Mon 15 Mar,
 * times unchanged." Rows that land on several days list them ("to Sun 14 Mar and Mon 15 Mar"; more than three
 * days read as a range). Null when no row moved. `fmtDay` turns a day key into words (formatDueDay).
 */
export function rosMovedLine(newDays: readonly string[], fmtDay: (key: string) => string): string | null {
  if (!newDays.length) return null
  const days = Array.from(new Set(newDays)).sort()
  const words = days.map(fmtDay)
  const where =
    words.length === 1
      ? words[0]
      : words.length <= 3
        ? `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`
        : `${words[0]} to ${words[words.length - 1]}`
  return `Run of show: ${newDays.length} ${newDays.length === 1 ? 'row' : 'rows'} moved to ${where}, times unchanged.`
}

/**
 * A5: the body of one owner's "what moved" notice. The run-of-show line comes first and stands on its own, so it is
 * never folded into "and 11 more" (and survives a two-line preview); then up to five tasks/milestones by new date.
 */
export function dateMovedMessage(
  input: { items: readonly { title: string; newDue: string }[]; rosNewDays: readonly string[] },
  fmtDay: (key: string) => string,
  shownMax = 5
): string {
  const lines: string[] = []
  const ros = rosMovedLine(input.rosNewDays, fmtDay)
  if (ros) lines.push(ros)
  if (input.items.length) {
    const sorted = [...input.items].sort((a, b) => a.newDue.localeCompare(b.newDue))
    const shown = sorted.slice(0, shownMax).map((i) => `${i.title} (now ${fmtDay(i.newDue)})`).join('; ')
    const more = sorted.length > shownMax ? `; and ${sorted.length - shownMax} more` : ''
    lines.push(`Your dates moved with it: ${shown}${more}.`)
  }
  return lines.join('\n')
}
