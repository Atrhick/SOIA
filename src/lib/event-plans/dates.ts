/**
 * Event plans: relative dates. Pure. Every date here is a yyyy-mm-dd "day key"
 * (tasks store midnight UTC of the day). Offsets are whole days from the event day:
 * -84 = 12 weeks before, 0 = the event day, 2 = two days after.
 */

const DAY_MS = 24 * 60 * 60 * 1000

function keyToUtc(key: string): number {
  const [y, m, d] = key.split('-').map(Number)
  return Date.UTC(y, (m || 1) - 1, d || 1)
}

function utcToKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

/** The day key `offset` days from the event day. */
export function dueFromOffset(eventDayKey: string, offset: number): string {
  return utcToKey(keyToUtc(eventDayKey) + Math.round(offset) * DAY_MS)
}

/** Whole days from the event day to `dueKey` (negative = before). */
export function offsetFromDue(eventDayKey: string, dueKey: string): number {
  return Math.round((keyToUtc(dueKey) - keyToUtc(eventDayKey)) / DAY_MS)
}

/**
 * "12 weeks before", "about 18 weeks before", "30 days before", "The day before", "Event day", "The day after".
 * Under 8 weeks: always days, so nothing rounded reads as exact ("30 days before", not "4 weeks before").
 * From 8 weeks out: whole weeks when it divides by 7 ("12 weeks before"), otherwise "about N weeks", rounded
 * down (130 days = "about 18 weeks before"). The exact date is always shown beside it.
 */
export function offsetLabel(offset: number): string {
  const n = Math.round(offset)
  if (n === 0) return 'Event day'
  if (n === -1) return 'The day before'
  if (n === 1) return 'The day after'
  const abs = Math.abs(n)
  const side = n < 0 ? 'before' : 'after'
  if (abs < 56) return `${abs} days ${side}`
  const weeks = Math.floor(abs / 7)
  return abs % 7 === 0 ? `${weeks} weeks ${side}` : `about ${weeks} weeks ${side}`
}

/**
 * The one wording for "how far is this due day from today" on every plan page.
 * `daysUntil` = due day minus today, in whole days (e.g. offsetFromDue(today, due) or daysToGo(due, today)):
 * 37 -> "in 37 days", 1 -> "tomorrow", 0 -> "today", -1 -> "1 day overdue", -6 -> "6 days overdue".
 */
export function dueInWords(daysUntil: number): string {
  const n = Math.round(daysUntil)
  if (n === 0) return 'today'
  if (n === 1) return 'tomorrow'
  if (n > 1) return `in ${n} days`
  return overdueWords(-n)
}

/** How late something is, when `daysLate` (today minus due day) is known: 1 -> "1 day overdue", 6 -> "6 days overdue"; 0 or less -> "due today". */
export function overdueWords(daysLate: number): string {
  const n = Math.round(daysLate)
  if (n <= 0) return 'due today'
  return `${n} ${n === 1 ? 'day' : 'days'} overdue`
}

export type PhaseKey = 'months4' | 'months1to4' | 'lastMonth' | 'finalWeek' | 'dayBefore' | 'eventDay' | 'after'

/** Timeline buckets, earliest first. `from`/`to` are inclusive offsets. */
export const PHASES: { key: PhaseKey; label: string; from: number; to: number }[] = [
  { key: 'months4', label: '4+ months before', from: -100000, to: -120 },
  { key: 'months1to4', label: '1–4 months before', from: -119, to: -31 },
  { key: 'lastMonth', label: 'Last month', from: -30, to: -8 },
  { key: 'finalWeek', label: 'Final week', from: -7, to: -2 },
  { key: 'dayBefore', label: 'Day before', from: -1, to: -1 },
  { key: 'eventDay', label: 'Event day', from: 0, to: 0 },
  { key: 'after', label: 'After', from: 1, to: 100000 },
]

export function phaseOf(offset: number): PhaseKey {
  const n = Math.round(offset)
  if (n <= -120) return 'months4'
  if (n <= -31) return 'months1to4'
  if (n <= -8) return 'lastMonth'
  if (n <= -2) return 'finalWeek'
  if (n === -1) return 'dayBefore'
  if (n === 0) return 'eventDay'
  return 'after'
}

/** Days from today to the event day; negative once it has passed. */
export function daysToGo(eventDayKey: string, todayKey: string): number {
  return Math.round((keyToUtc(eventDayKey) - keyToUtc(todayKey)) / DAY_MS)
}

/**
 * The move-date diff: every open item with an offset gets a new due day from the new event day.
 * Done items and items without an offset keep their dates (left out of the result).
 */
export function planMoves(
  items: { id: string; ownerId: string | null; dueOffsetDays: number | null; done: boolean }[],
  newEventDayKey: string
): { id: string; ownerId: string | null; newDue: string }[] {
  return items
    .filter((i) => !i.done && i.dueOffsetDays !== null && i.dueOffsetDays !== undefined)
    .map((i) => ({ id: i.id, ownerId: i.ownerId, newDue: dueFromOffset(newEventDayKey, i.dueOffsetDays as number) }))
}

/** Day key -> Date at midnight UTC (how tasks store due dates). */
export function keyToDate(key: string): Date {
  return new Date(keyToUtc(key))
}

// ---------------------------------------------------------------------------
// Plan time zone. Every clock time in the plan pages is shown in the plan's zone
// with a short zone label ("6 pm CT"). A null zone means America/Chicago.
// ---------------------------------------------------------------------------

export const PLAN_DEFAULT_ZONE = 'America/Chicago'

function validZone(tz: string | null | undefined): tz is string {
  if (!tz || tz.length > 64) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

/** The plan's IANA zone; null/blank/invalid falls back to America/Chicago. */
export function planZone(plan: { timeZone: string | null }): string {
  return validZone(plan?.timeZone) ? (plan.timeZone as string) : PLAN_DEFAULT_ZONE
}

const US_SHORT: Record<string, string> = {
  CST: 'CT', CDT: 'CT', EST: 'ET', EDT: 'ET', MST: 'MT', MDT: 'MT', PST: 'PT', PDT: 'PT',
}

/** Short zone label at a moment: "CT", "ET", "MT", "PT" for the US zones, else Intl's short name ("EAT", "GMT+3"). */
/** Short names this runtime's ICU may not know (it falls back to "GMT+3"). London is handled below (GMT/BST). */
const ZONE_SHORT: Record<string, string> = {
  'Africa/Nairobi': 'EAT',
  'Africa/Kampala': 'EAT',
  'Africa/Dar_es_Salaam': 'EAT',
  'Africa/Addis_Ababa': 'EAT',
  'Africa/Harare': 'CAT',
  'Africa/Lusaka': 'CAT',
  'Africa/Maputo': 'CAT',
  'Africa/Kigali': 'CAT',
  'Africa/Bujumbura': 'CAT',
  'Africa/Lilongwe': 'CAT',
  'Africa/Johannesburg': 'SAST',
  'Africa/Lagos': 'WAT',
  'Africa/Accra': 'GMT',
  'Asia/Manila': 'PHT',
}

export function zoneLabel(zone: string, at: Date = new Date()): string {
  const tz = validZone(zone) ? zone : PLAN_DEFAULT_ZONE
  if (ZONE_SHORT[tz]) return ZONE_SHORT[tz]
  if (tz === 'Europe/London') {
    // BST when London is an hour ahead of UTC on that date, else GMT.
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: 'numeric', hourCycle: 'h23' }).formatToParts(at)
    const h = Number(parts.find((p) => p.type === 'hour')?.value ?? at.getUTCHours())
    return h === at.getUTCHours() ? 'GMT' : 'BST'
  }
  let name = ''
  try {
    name =
      new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' })
        .formatToParts(at)
        .find((p) => p.type === 'timeZoneName')?.value ?? ''
  } catch {
    name = ''
  }
  if (US_SHORT[name]) return US_SHORT[name]
  if (name === 'UTC' || name === 'GMT') return 'GMT'
  return name || tz
}

/** "18:00" -> "6 pm", "18:30" -> "6:30 pm", "00:00" -> "12 am", "12:15" -> "12:15 pm". Bad input is returned as is. */
export function fmtClock(hhmm: string): string {
  const m = /^(\d{1,2}):(\d{2})/.exec((hhmm || '').trim())
  if (!m) return hhmm
  const h = Number(m[1])
  const min = Number(m[2])
  if (h > 23 || min > 59) return hhmm
  const suffix = h < 12 ? 'am' : 'pm'
  const h12 = h % 12 === 0 ? 12 : h % 12
  return min === 0 ? `${h12} ${suffix}` : `${h12}:${String(min).padStart(2, '0')} ${suffix}`
}

/** The parts of `at` in `zone`. */
function zonedParts(at: Date, zone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(at)
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0)
  return { y: get('year'), mo: get('month'), d: get('day'), h: get('hour') % 24, mi: get('minute') }
}

/** Today's day key (yyyy-mm-dd) in `zone`. */
export function dayKeyInZone(zone: string, at: Date = new Date()): string {
  const tz = validZone(zone) ? zone : PLAN_DEFAULT_ZONE
  const p = zonedParts(at, tz)
  return `${p.y}-${String(p.mo).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`
}

/** The UTC instant of wall-clock `hhmm` on `dayKey` in `zone` (handles daylight saving). */
export function zonedInstant(dayKey: string, hhmm: string, zone: string): Date {
  const tz = validZone(zone) ? zone : PLAN_DEFAULT_ZONE
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm || '') ?? ['', '0', '0']
  const [y, mo, d] = dayKey.split('-').map(Number)
  const wall = Date.UTC(y, (mo || 1) - 1, d || 1, Number(m[1]), Number(m[2]))
  // Two passes: guess the offset, correct it at the guessed instant.
  let guess = wall
  for (let i = 0; i < 2; i++) {
    const p = zonedParts(new Date(guess), tz)
    const asWall = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi)
    guess = guess + (wall - asWall)
  }
  return new Date(guess)
}

/**
 * A clock time in the plan's zone with its label.
 * fmtPlanTime('18:00', 'America/Chicago') -> "6 pm CT"
 * fmtPlanTime('18:00', 'America/Chicago', '2026-12-15') -> "Tue 15 Dec · 6 pm CT"
 */
export function fmtPlanTime(time: string, zone: string, dayKey?: string): string {
  const tz = validZone(zone) ? zone : PLAN_DEFAULT_ZONE
  const at = dayKey ? zonedInstant(dayKey, time, tz) : new Date()
  const clock = `${fmtClock(time)} ${zoneLabel(tz, at)}`
  if (!dayKey) return clock
  const [y, mo, d] = dayKey.split('-').map(Number)
  const day = new Date(Date.UTC(y, (mo || 1) - 1, d || 1))
  const wd = day.toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' })
  const dm = day.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
  return `${wd} ${dm} · ${clock}`
}

/** Just the clock with its zone label, "6 pm CT" (the label as on `dayKey` when given, for daylight saving). */
export function fmtPlanClock(time: string, zone: string, dayKey?: string): string {
  const tz = validZone(zone) ? zone : PLAN_DEFAULT_ZONE
  return `${fmtClock(time)} ${zoneLabel(tz, dayKey ? zonedInstant(dayKey, time, tz) : new Date())}`
}

// ---------------------------------------------------------------------------
// Event start/end storage. Event.startDate/endDate hold the wall-clock time in the EVENT'S zone (the plan's
// timeZone, else PLAN_DEFAULT_ZONE) in the Date's UTC fields: "8:00 am PT on 24 Apr" is stored as
// 2027-04-24T08:00:00.000Z. Every reader (eventDayKey, eventWhen, the lists, the plan date moves, the desk purge)
// reads the UTC fields, so the server's own zone never matters. The forms MUST go through these helpers: never
// `new Date('2027-04-24T08:00')` (that uses the server's zone) and never Date#getHours/getDate.
// The real moment, when one is needed (reminders, "has it started?"), is eventInstant(stored, zone).
// ---------------------------------------------------------------------------

const EVENT_INPUT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?$/

/** A datetime-local value ("2027-04-24T08:00") -> the stored Date (UTC fields = the typed wall clock). Null if not valid. */
export function eventInputToStored(value: string | null | undefined): Date | null {
  const m = EVENT_INPUT.exec((value ?? '').trim())
  if (!m) return null
  const [y, mo, d, h, mi] = m.slice(1, 6).map(Number)
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null
  const ms = Date.UTC(y, mo - 1, d, h, mi)
  const back = new Date(ms)
  // Reject days that roll over (31 Feb).
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null
  return back
}

/** The stored Date (or its ISO string) -> the datetime-local value to pre-fill the form with ("2027-04-24T08:00"). */
export function eventStoredToInput(stored: Date | string): string {
  const iso = typeof stored === 'string' ? stored : stored.toISOString()
  return iso.slice(0, 16)
}

/** The event's zone: its plan's zone when it has a plan, else the app default (America/Chicago). */
export function eventZone(plan?: { timeZone: string | null } | null): string {
  return plan ? planZone(plan) : PLAN_DEFAULT_ZONE
}

/** The real moment a stored event time happens, in `zone`. */
export function eventInstant(stored: Date | string, zone: string): Date {
  const iso = typeof stored === 'string' ? stored : stored.toISOString()
  return zonedInstant(iso.slice(0, 10), iso.slice(11, 16), zone)
}

/**
 * The clock text for an event list row, or '' when the stored time is exactly midnight: events saved by the old
 * date-only form have 00:00, and "12 am CT" on them is wrong (QA 2026-12-10). The row then shows the date alone.
 */
export function eventListClock(stored: Date | string, zone: string): string {
  const iso = typeof stored === 'string' ? stored : stored.toISOString()
  return iso.slice(11, 16) === '00:00' ? '' : eventClockText(stored, zone)
}

/** A stored event time as "8 am PT" (zone label as on that day). */
export function eventClockText(stored: Date | string, zone: string): string {
  const iso = typeof stored === 'string' ? stored : stored.toISOString()
  return fmtPlanClock(iso.slice(11, 16), zone, iso.slice(0, 10))
}

/**
 * Event times are stored as typed (wall clock in the event's zone, in the UTC fields), so a database filter
 * `startDate >= now` is off by the zone's offset. Query with `startDate >= upcomingQueryFrom(now)` (wide enough for
 * any zone) and keep the rows `isUpcomingEvent` accepts.
 */
export function upcomingQueryFrom(now: Date = new Date()): Date {
  return new Date(now.getTime() - 26 * 60 * 60 * 1000)
}

/** The event has not started yet, as a wall clock in its own zone (its plan's, else the app default). */
export function isUpcomingEvent(
  e: { startDate: Date | string; plan?: { timeZone: string | null } | null },
  now: Date = new Date(),
): boolean {
  return eventStoredToInput(e.startDate) >= eventNowKey(eventZone(e.plan), now)
}

/** Now as a wall clock in `zone`, "yyyy-mm-ddTHH:mm", to compare with eventStoredToInput(...) ("Past" / "Upcoming"). */
export function eventNowKey(zone: string, now: Date = new Date()): string {
  const tz = validZone(zone) ? zone : PLAN_DEFAULT_ZONE
  const p = zonedParts(now, tz)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${p.y}-${pad(p.mo)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}`
}
