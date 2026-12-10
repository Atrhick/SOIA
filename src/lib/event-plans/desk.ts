/**
 * Event plans Phase 3: the Check-in desk rules (docs/conference-planning/SPEC.md P3-7, P3-7a). Pure: no database,
 * no session, safe in the browser. Tested in desk.test.ts; the database side is desk-server.ts and the device side
 * src/components/event-desk/*.
 *
 * - Who may use the desk: FULL or DESK guest access, never an under-18, never while viewing as someone else.
 * - Who may be checked in: REGISTERED, and an under-18 only with CONFIRMED parent consent (checked again on the
 *   server, whatever the device thought).
 * - Sync: a clientOpId seen before returns its stored outcome; the first check-in wins; a DESK user undoes only
 *   their own check-ins (FULL may undo any); order = the order the server receives ops (happenedAt is shown only).
 * - Device clocks are not trusted (QA S1): every op's time is clamped between the later of the guest's sign-up and
 *   the start of the event day (plan zone), and the moment the server received it.
 * - The desk opens on the event day (QA N4): CHECK_IN and CHECK_OUT (the ops that mark attendance) that the
 *   server receives before the start of the event day in the plan's zone are refused (DESK_NOT_OPEN).
 * - The wipe: past event day + deskPurgeAfterDays in the plan's zone, or the plan archived. An op that ARRIVES
 *   after that cut-off is refused; the one exception is a short grace (DESK_GRACE_MS) for an op whose clamped
 *   time falls before the cut-off (a phone that was offline at the door and came back online just after).
 */

import { dayKeyInZone, dueFromOffset, fmtClock, zoneLabel, zonedInstant } from './dates'
import { stripContactText } from './safeguarding'
import { dedupeKey } from './guests'
import type {
  DeskGuest, DeskJob, DeskOp, DeskOpOutcome, GuestAccess, GuestConsentValue, GuestStatusValue,
} from './types'

/** Most ops one sync may carry (SPEC P3-7). */
export const DESK_MAX_OPS = 200
/** Request body limit for the sync route, in bytes. */
export const DESK_MAX_BODY = 64 * 1024
/** The device polls (sync with its queue) this often while online. */
export const DESK_POLL_MS = 20_000

/** After the cut-off, ops that happened before it are still taken for this long (QA S1). */
export const DESK_GRACE_MS = 15 * 60_000

export const SIGNED_OUT_NO_UNDO = 'Already signed out to their pickup adult. A sign-out can’t be undone at the desk.'

export const PURGED_MESSAGE = "This event's guest list has been removed from this device."
export const CLOSED_MESSAGE = 'The guest list for this event has closed.'

// ============================================
// Who may use the desk, who may be checked in
// ============================================

/** FULL or DESK guest access, an adult, not viewing as someone else. */
export function canUseDesk(input: { access: GuestAccess; isMinor: boolean; isImpersonating: boolean }): input is {
  access: 'FULL' | 'DESK'
  isMinor: false
  isImpersonating: false
} {
  if (input.isMinor || input.isImpersonating) return false
  return input.access === 'FULL' || input.access === 'DESK'
}

/** REGISTERED, and for an under-18 only with CONFIRMED consent. */
export function canCheckIn(g: { isMinor: boolean; consent: GuestConsentValue; status: GuestStatusValue }): boolean {
  if (g.status !== 'REGISTERED') return false
  if (g.isMinor && g.consent !== 'CONFIRMED') return false
  return true
}

/**
 * How the desk words an under-18's consent (QA): PENDING = a request went out and the parent hasn't answered;
 * "Consent missing" only when no request has been sent yet.
 */
export function deskConsentLabel(consent: GuestConsentValue): { text: string; tone: 'ok' | 'wait' | 'stop'; blocked: string } {
  switch (consent) {
    case 'CONFIRMED':
      return { text: 'Parent consent ✓', tone: 'ok', blocked: '' }
    case 'PENDING':
      return { text: '◆ Waiting for parent', tone: 'wait', blocked: '◆ Can’t check in yet: waiting for their parent to confirm' }
    case 'DECLINED':
      return { text: '▲ Parent said no', tone: 'stop', blocked: '▲ Can’t check in: their parent said no' }
    case 'EXPIRED':
      return { text: '▲ Consent request expired', tone: 'stop', blocked: '▲ Can’t check in: no parent consent' }
    default:
      return { text: '▲ Consent missing', tone: 'stop', blocked: '▲ Can’t check in: no parent consent' }
  }
}

/** Undo a check-in: FULL any; DESK only a check-in this person made. */
export function canUndoCheckIn(input: { access: 'FULL' | 'DESK'; viewerId: string; checkedInById: string | null }): boolean {
  if (input.access === 'FULL') return true
  return !!input.checkedInById && input.checkedInById === input.viewerId
}

// ============================================
// What a desk device may hold
// ============================================

export type DeskGuestRow = {
  id: string
  firstName: string
  lastName: string
  isMinor: boolean
  status: GuestStatusValue
  consent: GuestConsentValue
  email?: string | null
  phone?: string | null
  parentEmail?: string | null
  parentPhone: string | null
  pickupName: string | null
  photoConsent: boolean | null
  needs: string | null
  checkedInAt: Date | null
  checkedInById: string | null
  checkedInOpId: string | null
  checkedOutAt: Date | null
}

/**
 * The only shape a desk device gets: no email of any kind, no adult phone, the parent's phone only for an
 * under-18 (sign-out and consent problems), needs with contact text stripped.
 */
export function deskGuestFrom(row: DeskGuestRow, checkedInByName: string | null): DeskGuest {
  return {
    id: row.id,
    firstName: row.firstName,
    lastName: row.lastName,
    isMinor: row.isMinor,
    status: row.status,
    consent: row.consent,
    // The pickup adult's name only: a phone or email typed into it is stripped (QA A3).
    pickupName: row.isMinor && row.pickupName ? stripContactText(row.pickupName).trim() || null : null,
    parentPhone: row.isMinor ? row.parentPhone : null,
    photoConsent: row.photoConsent,
    needs: row.needs ? stripContactText(row.needs) : null,
    checkedInAt: row.checkedInAt ? row.checkedInAt.toISOString() : null,
    checkedInByName: row.checkedInAt ? checkedInByName : null,
    checkedInOpId: row.checkedInAt ? row.checkedInOpId : null,
    checkedOutAt: row.checkedOutAt ? row.checkedOutAt.toISOString() : null,
  }
}

// ============================================
// The wipe (P3-7a)
// ============================================

/** The last day the desk may hold the list: event day + deskPurgeAfterDays (never before the event day). */
export function purgeAfterDay(eventDay: string, deskPurgeAfterDays: number): string {
  const days = Number.isFinite(deskPurgeAfterDays) ? Math.max(0, Math.floor(deskPurgeAfterDays)) : 1
  return dueFromOffset(eventDay, days)
}

/** The moment the list goes: midnight at the start of the day after purgeAfterDay, in the plan's zone. */
export function purgeInstant(eventDay: string, deskPurgeAfterDays: number, zone: string): Date {
  return zonedInstant(dueFromOffset(purgeAfterDay(eventDay, deskPurgeAfterDays), 1), '00:00', zone)
}

/** Is `now` past the purge day in `zone`? (The device uses this with its own clock as the second safety net.) */
export function pastPurgeDay(purgeAfter: string, zone: string, now: Date = new Date()): boolean {
  return dayKeyInZone(zone, now) > purgeAfter
}

/**
 * The server's wipe decision. `purge` = the server's today (plan zone) is past the purge day, or the plan is
 * archived. `cutoff` = the moment after which desk ops are refused (the earlier of the purge moment and the
 * archive time).
 */
export function deskPurgeDecision(input: {
  now: Date
  eventDay: string
  deskPurgeAfterDays: number
  zone: string
  archivedAt: Date | null
}): { purge: boolean; purgeAfter: string; cutoff: Date } {
  const purgeAfter = purgeAfterDay(input.eventDay, input.deskPurgeAfterDays)
  const at = purgeInstant(input.eventDay, input.deskPurgeAfterDays, input.zone)
  const cutoff = input.archivedAt && input.archivedAt < at ? input.archivedAt : at
  const purge = !!input.archivedAt || pastPurgeDay(purgeAfter, input.zone, input.now)
  return { purge, purgeAfter, cutoff }
}

// ============================================
// The desk opens on the event day (QA N4)
// ============================================

/** The start of the event day in the plan's zone: no attendance is taken before it. */
export function deskOpensAt(eventDay: string, zone: string): Date {
  return zonedInstant(eventDay, '00:00', zone)
}

/** Before the start of the event day (plan zone)? */
export function deskNotOpenYet(eventDay: string, zone: string, now: Date): boolean {
  return now.getTime() < deskOpensAt(eventDay, zone).getTime()
}

/** The ops that mark attendance (refused before the event day). Undo only clears one; a walk-up only adds a guest. */
export function marksAttendance(kind: DeskOp['kind']): boolean {
  return kind === 'CHECK_IN' || kind === 'CHECK_OUT'
}

/** "Sat 24 Apr" for a yyyy-mm-dd day key. */
export function deskDayWords(dayKey: string): string {
  const [y, mo, d] = dayKey.split('-').map(Number)
  const day = new Date(Date.UTC(y, (mo || 1) - 1, d || 1))
  const wd = day.toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' })
  const dm = day.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
  return `${wd} ${dm}`
}

/** The refusal (server) and the banner (desk) before the event day. */
export function deskNotOpenMessage(eventDay: string): string {
  return `Check-in opens on the event day, ${deskDayWords(eventDay)}. No one can be checked in or signed out before then.`
}

/** The floor for an op on an existing guest: the later of their sign-up and the start of the event day. */
export function opFloor(guestCreatedAt: Date | null, opensAt: Date | null): Date | null {
  if (!guestCreatedAt) return opensAt
  if (!opensAt) return guestCreatedAt
  return guestCreatedAt.getTime() > opensAt.getTime() ? guestCreatedAt : opensAt
}

/** The earliest time a walk-up may claim: the start of the event day in the plan zone (or `now`, if earlier). */
export function walkUpFloor(eventDay: string, zone: string, now: Date): Date {
  const start = zonedInstant(eventDay, '00:00', zone)
  return start.getTime() > now.getTime() ? now : start
}

// ============================================
// The safeguarding notice (QA S9)
// ============================================

/**
 * One "Not checked in: no parent consent" notice per guest per plan-zone day, however many desks refuse them.
 * The key carries the guestId (GUESTS erases these by guestId) and the day; `dayStart` is where "today" begins.
 */
export function consentNoticeKey(guestId: string, zone: string, now: Date): { key: string; day: string; dayStart: Date } {
  const day = dayKeyInZone(zone, now)
  return { key: `desk-consent-${guestId}-${day}`, day, dayStart: zonedInstant(day, '00:00', zone) }
}

// ============================================
// Walk-ups
// ============================================

/** The same key as EventGuest.dedupeKey: adult lower(email); under-18 lower(parentEmail)|lower(first)|lower(last). */
export function walkUpDedupeKey(w: NonNullable<DeskOp['walkUp']>): string | null {
  return dedupeKey({ isMinor: w.isMinor, email: w.email, parentEmail: w.parentEmail, firstName: w.firstName, lastName: w.lastName })
}

// ============================================
// applyDeskOp: one op against the server's state
// ============================================

export type DeskServerGuest = {
  id: string
  /** When they signed up: no desk op on them can be earlier (QA S1). */
  createdAt: Date
  isMinor: boolean
  status: GuestStatusValue
  consent: GuestConsentValue
  checkedInAt: Date | null
  checkedInById: string | null
  checkedInOpId: string | null
  checkedOutAt: Date | null
}

export type WalkUpCreate = {
  id: string
  firstName: string
  lastName: string
  isMinor: boolean
  email: string | null
  parentName: string | null
  parentEmail: string | null
  parentPhone: string | null
  consent: GuestConsentValue
  dedupeKey: string | null
  /** The walk-up op's clamped time: becomes EventGuest.createdAt, the floor for every later op on them. */
  createdAt: Date
}

export type DeskEffect =
  | { kind: 'none' }
  | { kind: 'check-in'; at: Date }
  | { kind: 'undo' }
  | { kind: 'check-out'; at: Date }
  | { kind: 'create'; guest: WalkUpCreate }

export type DeskOpDecision = {
  outcome: DeskOpOutcome
  message: string | null
  effect: DeskEffect
  /** false for a retried clientOpId: its GuestDeskEvent already exists. */
  log: boolean
  /** The guest the op ended up about (a walk-up that matched someone: that person). */
  guestId: string | null
}

export type DeskOpInput = {
  op: DeskOp
  planId: string
  /** A GuestDeskEvent with this clientOpId, if the server has one. */
  prior: { planId: string; outcome: DeskOpOutcome; guestId: string | null; note: string | null } | null
  /** The guest the op names, on this plan (null = not found). */
  guest: DeskServerGuest | null
  /** WALK_UP: an existing guest on this plan with the same dedupeKey. */
  walkUpMatch?: DeskServerGuest | null
  /** WALK_UP of an under-18: why not (no safeguarding lead), or null. */
  minorsBlocked?: string | null
  /** WALK_UP: the earliest time a walk-up may claim (the start of the event day, or `now` if that is later). */
  walkUpFloor?: Date | null
  /**
   * The start of the event day in the plan zone (deskOpensAt). CHECK_IN / CHECK_OUT received before it are
   * refused (QA N4), and no op on a guest is dated before it.
   */
  opensAt: Date | null
  /** The event day (yyyy-mm-dd), for the "Check-in opens on ..." refusal. */
  eventDay?: string
  viewer: { id: string; access: 'FULL' | 'DESK' }
  now: Date
  /** Ops that happened at or after this moment are refused (P3-7a). */
  cutoff: Date | null
  zone: string
}

/**
 * "8:41 am CT" / "6 pm CT": a moment in the plan zone in the app's clock format (fmtClock + zoneLabel, as
 * fmtPlanClock shows run-of-show times), so check-in times, jobs and the run of show all read the same (QA A14).
 */
export function clockInZone(zone: string, at: Date | string): string {
  const d = typeof at === 'string' ? new Date(at) : at
  return `${fmtClock(clockIn(zone, d))} ${zoneLabel(zone, d)}`
}

/** "08:41" in the plan zone. */
export function clockIn(zone: string, at: Date | string): string {
  const d = typeof at === 'string' ? new Date(at) : at
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d)
  } catch {
    return d.toISOString().slice(11, 16)
  }
}

/**
 * The device time clamped to [floor, now] (QA S1): never later than the server received it, never earlier than
 * the guest existed. An unreadable time is `now`. A floor after `now` (it can't happen, but) gives `now`.
 */
export function clampOpTime(at: string, floor: Date | null, now: Date): Date {
  const t = Date.parse(at)
  if (!Number.isFinite(t)) return now
  if (t >= now.getTime()) return now
  if (floor && t < floor.getTime()) return floor.getTime() > now.getTime() ? now : new Date(floor.getTime())
  return new Date(t)
}

/**
 * Is the desk closed to this op (P3-7a, QA S1)? Arrival (`now`), not the device's claim, decides:
 * - arrived before the cut-off: open;
 * - arrived within DESK_GRACE_MS after it: open only if the clamped time is before the cut-off;
 * - arrived later than that: closed.
 */
export function deskOpClosed(at: Date, now: Date, cutoff: Date | null): boolean {
  if (!cutoff) return false
  if (now.getTime() < cutoff.getTime()) return false
  if (now.getTime() >= cutoff.getTime() + DESK_GRACE_MS) return true
  return at.getTime() >= cutoff.getTime()
}

const decide = (outcome: DeskOpOutcome, message: string | null, guestId: string | null, effect: DeskEffect = { kind: 'none' }): DeskOpDecision => ({
  outcome,
  message,
  effect,
  log: true,
  guestId,
})

export function applyDeskOp(input: DeskOpInput): DeskOpDecision {
  const { op, prior, guest, viewer, now, cutoff, zone } = input

  // 1. Idempotent retries: the stored outcome, nothing new written.
  if (prior) {
    if (prior.planId !== input.planId) return { ...decide('NOT_FOUND', 'This guest is no longer on the list.', null), log: false }
    return { outcome: prior.outcome, message: prior.note, effect: { kind: 'none' }, log: false, guestId: prior.guestId }
  }

  if (op.kind === 'WALK_UP') {
    if (guest) return decide('ALREADY', 'Already on the list.', guest.id)
    const w = op.walkUp
    if (!w) return decide('REFUSED_STATUS', 'The walk-up details are missing.', null)
    const at = clampOpTime(op.at, input.walkUpFloor ?? null, now)
    if (deskOpClosed(at, now, cutoff)) return decide('REFUSED_STATUS', CLOSED_MESSAGE, null)
    const match = input.walkUpMatch ?? null
    if (match) return decide('ALREADY', 'Already on the list.', match.id)
    if (w.isMinor && input.minorsBlocked) return decide('REFUSED_STATUS', input.minorsBlocked, null)
    if (w.isMinor && !(w.parentEmail ?? '').trim()) return decide('REFUSED_STATUS', "An under-18 needs a parent's email.", null)
    return decide('APPLIED', null, op.guestId, {
      kind: 'create',
      guest: {
        id: op.guestId,
        firstName: w.firstName.trim(),
        lastName: w.lastName.trim(),
        isMinor: w.isMinor,
        // An under-18's own email is never kept; all contact goes through the parent.
        email: w.isMinor ? null : (w.email ?? '').trim().toLowerCase() || null,
        parentName: w.isMinor ? (w.parentName ?? '').trim() || null : null,
        parentEmail: w.isMinor ? (w.parentEmail ?? '').trim().toLowerCase() || null : null,
        parentPhone: w.isMinor ? (w.parentPhone ?? '').trim() || null : null,
        consent: w.isMinor ? 'PENDING' : 'NOT_NEEDED',
        dedupeKey: walkUpDedupeKey(w),
        createdAt: at,
      },
    })
  }

  if (!guest) return decide('NOT_FOUND', 'This guest is no longer on the list.', null)
  const opensAt = input.opensAt ?? null
  // QA N4: no attendance before the start of the event day (the server's clock, in the plan zone).
  if (marksAttendance(op.kind) && opensAt && now.getTime() < opensAt.getTime()) {
    return decide('REFUSED_STATUS', input.eventDay ? deskNotOpenMessage(input.eventDay) : 'Check-in opens on the event day.', guest.id)
  }
  const at = clampOpTime(op.at, opFloor(guest.createdAt, opensAt), now)
  if (deskOpClosed(at, now, cutoff)) return decide('REFUSED_STATUS', CLOSED_MESSAGE, guest.id)

  if (op.kind === 'CHECK_IN') {
    if (guest.checkedInAt) {
      const when = clockInZone(zone, guest.checkedInAt)
      const mine = guest.checkedInById === viewer.id
      return decide('ALREADY', mine ? `You already checked them in at ${when}` : `Already checked in at ${when} on another desk`, guest.id)
    }
    if (guest.status !== 'REGISTERED') return decide('REFUSED_STATUS', 'Not on the list for today', guest.id)
    if (guest.isMinor && guest.consent !== 'CONFIRMED') return decide('REFUSED_CONSENT', 'Not checked in: consent isn’t confirmed', guest.id)
    return decide('APPLIED', null, guest.id, { kind: 'check-in', at })
  }

  if (op.kind === 'UNDO_CHECK_IN') {
    if (!guest.checkedInAt || !guest.checkedInOpId) return decide('UNDO_STALE', 'They aren’t checked in any more.', guest.id)
    // A safeguarding sign-out is never cleared from the desk (QA): undoing the check-in would wipe it.
    if (guest.checkedOutAt) return decide('UNDO_STALE', SIGNED_OUT_NO_UNDO, guest.id)
    if (!op.undoOfOpId || op.undoOfOpId !== guest.checkedInOpId) return decide('UNDO_STALE', 'Someone else checked them in again', guest.id)
    if (!canUndoCheckIn({ access: viewer.access, viewerId: viewer.id, checkedInById: guest.checkedInById })) {
      return decide('UNDO_STALE', 'Only the desk that checked them in, or a Registration lead, can undo this.', guest.id)
    }
    return decide('APPLIED', null, guest.id, { kind: 'undo' })
  }

  // CHECK_OUT: under-18s only, after a check-in.
  if (!guest.isMinor) return decide('REFUSED_STATUS', 'Adults don’t sign out.', guest.id)
  if (!guest.checkedInAt) return decide('REFUSED_STATUS', 'Not checked in yet.', guest.id)
  if (guest.checkedOutAt) return decide('ALREADY', `Already signed out at ${clockInZone(zone, guest.checkedOutAt)}`, guest.id)
  return decide('APPLIED', null, guest.id, { kind: 'check-out', at })
}

// ============================================
// On the device: the queue on top of the snapshot
// ============================================

export type DeskGuestView = DeskGuest & { pending: boolean }

/**
 * What the desk shows: the downloaded guests with the not-yet-synced ops applied on top, in order, using the
 * same rules as the server (so a refused op shows nothing). Counts are worked out from the result.
 */
export function mergeQueue(
  guests: DeskGuest[],
  queue: DeskOp[],
  me: { firstName: string },
  /** QA N4: before the event day (by this device's clock) queued check-ins and sign-outs show nothing. */
  open: { notOpenYet: boolean } = { notOpenYet: false }
): { guests: DeskGuestView[]; counts: { registered: number; checkedIn: number } } {
  const byId = new Map<string, DeskGuestView>()
  for (const g of guests) byId.set(g.id, { ...g, pending: false })
  for (const op of queue) {
    if (op.kind === 'WALK_UP') {
      if (byId.has(op.guestId) || !op.walkUp) continue
      const w = op.walkUp
      byId.set(op.guestId, {
        id: op.guestId,
        firstName: w.firstName,
        lastName: w.lastName,
        isMinor: w.isMinor,
        status: 'REGISTERED',
        consent: w.isMinor ? 'PENDING' : 'NOT_NEEDED',
        pickupName: null,
        parentPhone: w.isMinor ? w.parentPhone ?? null : null,
        photoConsent: null,
        needs: null,
        checkedInAt: null,
        checkedInByName: null,
        checkedInOpId: null,
        checkedOutAt: null,
        pending: true,
      })
      continue
    }
    const g = byId.get(op.guestId)
    if (!g) continue
    if (open.notOpenYet && marksAttendance(op.kind)) continue
    if (op.kind === 'CHECK_IN') {
      if (g.checkedInAt || !canCheckIn(g)) continue
      byId.set(g.id, { ...g, checkedInAt: op.at, checkedInByName: me.firstName, checkedInOpId: op.opId, checkedOutAt: null, pending: true })
    } else if (op.kind === 'UNDO_CHECK_IN') {
      if (!g.checkedInOpId || g.checkedInOpId !== op.undoOfOpId || g.checkedOutAt) continue
      byId.set(g.id, { ...g, checkedInAt: null, checkedInByName: null, checkedInOpId: null, checkedOutAt: null, pending: true })
    } else if (op.kind === 'CHECK_OUT') {
      if (!g.isMinor || !g.checkedInAt || g.checkedOutAt) continue
      byId.set(g.id, { ...g, checkedOutAt: op.at, pending: true })
    }
  }
  const list = Array.from(byId.values()).sort(compareGuests)
  return { guests: list, counts: deskCounts(list) }
}

/** "64 of 146 checked in": registered = REGISTERED guests; checked in = anyone with a check-in. */
export function deskCounts(guests: Pick<DeskGuest, 'status' | 'checkedInAt'>[]): { registered: number; checkedIn: number } {
  let registered = 0
  let checkedIn = 0
  for (const g of guests) {
    if (g.status === 'REGISTERED') registered++
    if (g.checkedInAt) checkedIn++
  }
  return { registered, checkedIn }
}

export function compareGuests(a: Pick<DeskGuest, 'lastName' | 'firstName'>, b: Pick<DeskGuest, 'lastName' | 'firstName'>): number {
  return (
    fold(a.lastName).localeCompare(fold(b.lastName)) ||
    fold(a.firstName).localeCompare(fold(b.firstName))
  )
}

/** Lower case, accents removed: "José" -> "jose". */
export function fold(s: string): string {
  return (s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
}

/** Search by first or last name (or both, in either order), accent- and case-insensitive. */
export function matchesSearch(g: Pick<DeskGuest, 'firstName' | 'lastName'>, query: string): boolean {
  const words = fold(query).split(/\s+/).filter(Boolean)
  if (!words.length) return false
  const names = [fold(g.firstName), fold(g.lastName)]
  const full = names.join(' ')
  return words.every((w) => names.some((n) => n.startsWith(w)) || full.includes(w))
}

/**
 * A sync answer on top of the device's list: changed guests replace theirs, erased ones go, a walk-up the server
 * matched to someone else drops its placeholder and its queued ops move to the real id (`remap`). `notes` are the
 * quiet lines a row shows afterwards ("Already checked in at 08:41 on another desk"); `myOpIds` gains this
 * device's applied check-ins (a DESK user may undo only those).
 */
export function applySyncResponse(
  guests: DeskGuest[],
  res: { results: { opId: string; outcome: DeskOpOutcome; message: string | null; guest: DeskGuest | null }[]; changes: DeskGuest[]; removedIds: string[] },
  sent: DeskOp[]
): { guests: DeskGuest[]; remap: Map<string, string>; notes: Map<string, string>; appliedCheckIns: string[] } {
  const byId = new Map(guests.map((g) => [g.id, g]))
  const remap = new Map<string, string>()
  const notes = new Map<string, string>()
  const appliedCheckIns: string[] = []
  const sentById = new Map(sent.map((o) => [o.opId, o]))
  for (const r of res.results) {
    const op = sentById.get(r.opId)
    if (!op) continue
    if (op.kind === 'WALK_UP' && r.guest && r.guest.id !== op.guestId) {
      remap.set(op.guestId, r.guest.id)
      byId.delete(op.guestId)
    }
    if (r.guest) byId.set(r.guest.id, r.guest)
    const gid = r.guest?.id ?? remap.get(op.guestId) ?? op.guestId
    if (op.kind === 'CHECK_IN' && r.outcome === 'APPLIED') appliedCheckIns.push(op.opId)
    if (r.outcome === 'REFUSED_CONSENT') notes.set(gid, '▲ Not checked in: consent isn’t confirmed')
    else if (r.outcome !== 'APPLIED' && r.message) notes.set(gid, r.message)
  }
  for (const g of res.changes) byId.set(g.id, g)
  for (const id of res.removedIds) byId.delete(id)
  return { guests: Array.from(byId.values()).sort(compareGuests), remap, notes, appliedCheckIns }
}

/**
 * QA A7: the server's refusal of an op the desk has just announced ("✓ Checked in Eda"), so the success line can
 * be replaced by it. The first result for one of `opIds` that wasn't APPLIED; null when all of them went through
 * (or none of them was in this answer yet). `alreadyFine`: ops for which ALREADY is not a refusal (a walk-up the
 * server matched to someone on the list: the check-in queued with it still goes through).
 */
export function refusalAmong(
  results: { opId: string; outcome: DeskOpOutcome; message: string | null }[],
  opIds: readonly string[],
  alreadyFine: readonly string[] = []
): string | null {
  if (!opIds.length) return null
  const watched = new Set(opIds)
  const fine = new Set(alreadyFine)
  for (const r of results) {
    if (!watched.has(r.opId) || r.outcome === 'APPLIED') continue
    if (r.outcome === 'ALREADY' && fine.has(r.opId)) continue
    if (r.outcome === 'REFUSED_CONSENT') return 'Not checked in: consent isn’t confirmed'
    return r.message || 'The desk couldn’t do that.'
  }
  return null
}

/** Replace a walk-up's device id with the server's (a walk-up that matched an existing guest). */
export function remapQueue(queue: DeskOp[], fromId: string, toId: string): DeskOp[] {
  if (fromId === toId) return queue
  return queue.map((op) => (op.guestId === fromId && op.kind !== 'WALK_UP' ? { ...op, guestId: toId } : op))
}

// ============================================
// The Run of show tab (QA F10)
// ============================================

/** One event-day run-of-show row as the desk holds it (read-only, also offline). */
export type DeskRosRow = {
  id: string
  startTime: string
  endTime: string
  minutes: number
  title: string
  place: string | null
  /** The person on point, as the run-of-show page shows them to this viewer; null = nobody yet. */
  onPoint: string | null
  /** The viewer is on point. */
  mine: boolean
  support: string | null
  notes: string | null
}

/** Free text a desk device keeps: contact details stripped; null when nothing is left. */
function deskText(text: string | null): string | null {
  return text ? stripContactText(text).trim() || null : null
}

/**
 * The desk's copy of the run of show: only the event day's rows, taken from what the run-of-show page loader
 * (getRunOfShow) already gives this viewer, so the desk never shows more than that page. Kept on the phone for
 * offline use, so contact details are stripped from support and notes for everyone, and (QA A3) from the title
 * and place too for every desk viewer who isn't FULL. The title always keeps something to show.
 */
export function deskRunOfShow(
  rows: {
    id: string
    day: string
    startTime: string
    endTime: string
    minutes: number
    title: string
    place: string | null
    owner: { id: string; name: string } | null
    support: string | null
    notes: string | null
  }[],
  input: { eventDay: string; viewerId: string; access: 'FULL' | 'DESK' }
): DeskRosRow[] {
  const full = input.access === 'FULL'
  return rows
    .filter((r) => r.day === input.eventDay)
    .map((r) => ({
      id: r.id,
      startTime: r.startTime,
      endTime: r.endTime,
      minutes: r.minutes,
      title: full ? r.title : deskText(r.title) ?? 'Untitled',
      place: full ? r.place : deskText(r.place),
      onPoint: r.owner?.name ?? null,
      mine: r.owner?.id === input.viewerId,
      support: deskText(r.support),
      notes: deskText(r.notes),
    }))
}

/** The viewer's own event-day jobs as the desk keeps them: title and place stripped for non-FULL viewers (QA A3). */
export function deskJobs(jobs: DeskJob[], access: 'FULL' | 'DESK'): DeskJob[] {
  if (access === 'FULL') return jobs.map((j) => ({ ...j }))
  return jobs.map((j) => ({ ...j, title: deskText(j.title) ?? 'Untitled', place: deskText(j.place) }))
}

// ============================================
// The Today view
// ============================================

export function hhmmToMinutes(hhmm: string): number {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm ?? '')
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0
}

/** Minutes since midnight in `zone`. */
export function minutesInZone(zone: string, now: Date = new Date()): number {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now)
    const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0) % 24
    const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0)
    return h * 60 + m
  } catch {
    return now.getUTCHours() * 60 + now.getUTCMinutes()
  }
}

export type JobState = 'DONE' | 'NOW' | 'NEXT' | 'LATER'

/**
 * The viewer's jobs for the event day with Done / Now / Next. Before the event day everything is Later (the
 * first one Next); after it, everything is Done.
 */
export function jobStates(
  jobs: DeskJob[],
  input: { today: string; eventDay: string; nowMinutes: number }
): { job: DeskJob; state: JobState; startsInMinutes: number | null }[] {
  const sorted = [...jobs].sort((a, b) => a.day.localeCompare(b.day) || hhmmToMinutes(a.startTime) - hhmmToMinutes(b.startTime))
  let nextGiven = false
  return sorted.map((job) => {
    const start = hhmmToMinutes(job.startTime)
    const end = start + Math.max(0, job.minutes)
    let state: JobState
    let startsIn: number | null = null
    if (job.day < input.today) state = 'DONE'
    else if (job.day > input.today) state = 'LATER'
    else if (input.nowMinutes >= end) state = 'DONE'
    else if (input.nowMinutes >= start) state = 'NOW'
    else {
      state = 'LATER'
      startsIn = start - input.nowMinutes
    }
    if (state === 'LATER' && !nextGiven) {
      state = 'NEXT'
      nextGiven = true
    }
    return { job, state, startsInMinutes: state === 'NEXT' ? startsIn : null }
  })
}

/** "in 50 min", "in 1 h 10 min". */
export function inWords(minutes: number): string {
  if (minutes < 60) return `in ${minutes} min`
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return m ? `in ${h} h ${m} min` : `in ${h} h`
}
