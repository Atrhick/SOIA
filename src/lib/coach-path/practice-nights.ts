/**
 * Practice nights (Package B, QA 2026-12-30). Pure and browser-safe; tested in practice-nights.test.ts.
 * - Host: an active admin with no NOT_CLEAR check, or a Ready, unpaused coach. Checked on save and again on marking.
 * - A coach can't be host and invited on the same night, and nobody marks their own box.
 * - A coach is on at most one upcoming night; adding them to another moves them (one email).
 * - The host marks Done / Second try for that night's coaches only, from the start until 7 days after. Admins any time.
 * - One reminder the day before, to the host and the coaches coming.
 */
import { fmtClock, zoneLabel } from '@/lib/event-plans/dates'

export const MARK_WINDOW_DAYS = 7
export const REMINDER_HOURS = 24
export type PracticeResult = 'DONE' | 'SECOND_TRY'

export interface HostCandidate { active: boolean; isAdmin: boolean; readyCoach: boolean; notClear: boolean }

/** null = may host. Ready coaches are CLEAR and unpaused by definition (READY_COACH_WHERE). */
export function hostProblem(h: HostCandidate | null): string | null {
  if (!h || !h.active) return 'That person can’t host: their login is off.'
  if (h.notClear) return 'That person can’t host.'
  if (h.readyCoach || h.isAdmin) return null
  return 'Only an admin or a Ready coach can host a practice night.'
}

/** "Tue, Jan 14, 7 pm CT" in the reader's zone (US date style). */
export function fmtNight(startsAt: Date | string, zone: string): string {
  const at = new Date(startsAt)
  let tz = zone
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }) } catch { tz = 'America/Chicago' }
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  return `${get('weekday')}, ${get('month')} ${get('day')}, ${fmtClock(`${get('hour')}:${get('minute')}`)} ${zoneLabel(tz, at)}`
}

export interface NightFacts { startsAt: Date; minutes: number; cancelledAt: Date | null; hostUserId: string | null }

export const nightEnds = (n: NightFacts) => new Date(n.startsAt.getTime() + n.minutes * 60_000)
/** Still to come or under way (not cancelled, not ended). */
export const isUpcoming = (n: NightFacts, now: Date) => !n.cancelledAt && nightEnds(n).getTime() > now.getTime()

export type MarkRefusal = 'CANCELLED' | 'NOT_HOST' | 'OWN' | 'TOO_EARLY' | 'TOO_LATE' | 'NOT_INVITED'

export const MARK_REFUSAL: Record<MarkRefusal, string> = {
  CANCELLED: 'This practice night was cancelled.',
  NOT_HOST: 'Only the host or an admin can mark this.',
  OWN: 'You can’t mark your own practice night.',
  TOO_EARLY: 'You can mark this once the practice night has started.',
  TOO_LATE: 'It’s been more than 7 days. Ask an admin to record it.',
  NOT_INVITED: 'That coach isn’t on this practice night.',
}

/** null = the viewer may mark Done / Second try for this coach on this night. */
export function markRefusal(viewer: { userId: string; isAdmin: boolean }, n: NightFacts, invite: { coachUserId: string } | null, now: Date): MarkRefusal | null {
  if (!invite) return 'NOT_INVITED'
  if (invite.coachUserId === viewer.userId) return 'OWN'
  if (viewer.isAdmin) return null
  if (n.cancelledAt) return 'CANCELLED'
  if (n.hostUserId !== viewer.userId) return 'NOT_HOST'
  if (now.getTime() < n.startsAt.getTime()) return 'TOO_EARLY'
  if (now.getTime() > n.startsAt.getTime() + MARK_WINDOW_DAYS * 86400_000) return 'TOO_LATE'
  return null
}

/**
 * The day-before reminder: once, between 24 hours and 1 hour before the start. A night with no working host is
 * still due (QA 2026-12-30): the coaches are reminded and the admins are told it needs a new host.
 */
export function reminderDue(n: NightFacts & { reminderSentAt: Date | null }, now: Date): boolean {
  if (n.cancelledAt || n.reminderSentAt) return false
  const left = n.startsAt.getTime() - now.getTime()
  return left > 3600_000 && left <= REMINDER_HOURS * 3600_000
}

export interface WaitingFacts { practiceStatus: 'NOT_YET' | 'DONE' | 'SECOND_TRY'; ready: boolean; notClear: boolean; paused: boolean; active: boolean; onUpcomingNight: boolean }

/** Coaches still waiting for a practice night (shown at the top of the admin list with "Add to a night"). */
export function waitingForNight(c: WaitingFacts): boolean {
  return c.active && !c.ready && !c.notClear && !c.paused && c.practiceStatus !== 'DONE' && !c.onUpcomingNight
}

/** Can this coach be invited at all? Same people as the waiting list, but already on a night is fine (they move). */
export function inviteProblem(c: Omit<WaitingFacts, 'onUpcomingNight'>, hostUserId: string | null, coachUserId: string): string | null {
  if (hostUserId && hostUserId === coachUserId) return 'The host can’t also be invited to the same night.'
  if (!c.active) return 'Their login is off.'
  if (c.notClear || c.paused) return 'They can’t be invited right now.'
  if (c.practiceStatus === 'DONE' || c.ready) return 'They’ve already done their practice night.'
  return null
}

/** Can the host still mark (or change a mark) on this night? From the start to 7 days after, not cancelled. */
export function hostMarkOpen(n: NightFacts, now: Date): boolean {
  return !n.cancelledAt && now.getTime() >= n.startsAt.getTime() && now.getTime() <= n.startsAt.getTime() + MARK_WINDOW_DAYS * 86400_000
}

export const READY_NEEDS_ADMIN = 'They’re already Ready. Only an admin can change Done to Second try.'

/**
 * Changing a result already recorded (QA 2026-12-30: a wrong tap must be fixable). Whoever may mark may change it,
 * except that a host can't turn Done into Second try for a coach who is already Ready; only an admin can.
 */
export function resultChangeRefusal(viewerIsAdmin: boolean, current: PracticeResult | null, next: PracticeResult, coachReady: boolean): string | null {
  if (!current || current === next) return null
  if (current === 'DONE' && next === 'SECOND_TRY' && coachReady && !viewerIsAdmin) return READY_NEEDS_ADMIN
  return null
}

/** A web address typed without https:// ("zoom.us/j/123") gets it added on save, so it can be tapped. */
export function normalizePlace(place: string): string {
  const t = place.trim()
  if (/^https:\/\//i.test(t)) return t
  if (/^http:\/\//i.test(t)) return `https://${t.slice(7)}`
  if (!/\s/.test(t) && /^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(:\d+)?([/?#]\S*)?$/i.test(t)) return `https://${t}`
  return t
}

/** What the coach's box 3 says about their night. */
export function coachNightLine(n: { startsAt: Date | string; hostName: string; place: string }, zone: string): string {
  return `Your practice night: ${fmtNight(n.startsAt, zone)} with ${n.hostName}.`
}

export const isLink = (place: string) => /^https:\/\//i.test(place.trim())

/** The date and time fields of an instant in a zone, for the edit form ({ day: 'yyyy-mm-dd', time: 'HH:mm' }). */
export function nightFields(startsAt: Date | string, zone: string): { day: string; time: string } {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(startsAt))
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  return { day: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` }
}

/** Zones offered in the admin form (the night is stored as a real instant; readers see their own zone). */
export const NIGHT_ZONES = [
  { id: 'America/New_York', label: 'Eastern (ET)' },
  { id: 'America/Chicago', label: 'Central (CT)' },
  { id: 'America/Denver', label: 'Mountain (MT)' },
  { id: 'America/Phoenix', label: 'Arizona (MST)' },
  { id: 'America/Los_Angeles', label: 'Pacific (PT)' },
  { id: 'America/Anchorage', label: 'Alaska (AKT)' },
  { id: 'Pacific/Honolulu', label: 'Hawaii (HT)' },
]
