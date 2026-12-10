/**
 * Event plans Phase 3: guests (docs/conference-planning/SPEC.md P3-3 to P3-6). Pure and client-safe: no database,
 * no Node modules. Tested in guests.test.ts. The database side is guests-server.ts; tokens are guest-consent.ts.
 *
 * - Who sees what about guests: guestAccessFor (FULL / DESK / COUNTS / NONE) and guestForViewer, which removes
 *   emails and phones below FULL. Under-18 viewers get NONE whatever team they are on.
 * - Places: placeFor (REGISTERED until full, then WAITLISTED; under-18s waiting for consent hold their place),
 *   waitlistOrder and promotionsFor.
 * - dedupeKey, the public sign-up schema and the staff "Add guest" schema.
 */
import { z } from 'zod'
import { stripContactText } from './safeguarding'
import { dayKeyInZone, zonedInstant } from './dates'
import type {
  GuestAccess, GuestConsentValue, GuestCountsDTO, GuestRowDTO, GuestSourceValue, GuestStatusValue, PlanViewerRole,
} from './types'

// ---------------------------------------------------------------------------
// Limits and words
// ---------------------------------------------------------------------------

export const GUEST_NAME_MAX = 60
export const GUEST_NEEDS_MAX = 300
/** "Bringing someone under 18?" adds up to this many. */
export const MAX_BRING = 5
/** The public page says "12 places left" below this many. */
export const FEW_PLACES = 20
/** Guest names, emails and phones are erased this many days after the event day (P3-13 Q3). */
export const GUEST_ERASE_AFTER_DAYS = 180
/** What an erased guest is called (counts and check-in times stay). */
export const ERASED_FIRST = 'Guest'
export const ERASED_LAST = '(details erased)'

export const CANCEL_REASON = {
  GUEST: 'Guest cancelled',
  EXPIRED: 'Consent expired',
  STAFF: 'Removed by staff',
} as const

/** Plain text with a plain hyphen; screens show it through `<NoBreak>` (src/components/ui/no-break.tsx) so "under-18s" never splits (QA B16, D1). */
export const MINORS_NOT_WELCOME = "This event can't take sign-ups from under-18s yet."
export const SIGNUP_CLOSED = 'Sign-up for this event is closed.'
export const COMING_SOON = "Coming soon. Sign-up opens once it's ready."
/** QA B1: the one screen after EVERY accepted public sign-up (place, waiting list, under-18, already on the list). */
export const SIGNUP_DONE_HEADING = "Thanks, we've got your sign-up"
export const SIGNUP_DONE_BODY =
  'Check your email: it says whether you have a place or are on the waiting list, and what to do next. If anyone under 18 is coming, their parent or guardian will get an email to confirm.'

/** Consent as colour + shape + word (P3-10). */
export const CONSENT_META: Record<GuestConsentValue, { word: string; shape: string; className: string }> = {
  NOT_NEEDED: { word: 'Not needed', shape: '', className: 'bg-gray-100 text-gray-700' },
  CONFIRMED: { word: 'Confirmed', shape: '✓', className: 'bg-green-50 text-green-700' },
  PENDING: { word: 'Waiting for parent', shape: '◆', className: 'bg-amber-50 text-amber-700' },
  MISSING: { word: 'Consent missing', shape: '▲', className: 'bg-red-50 text-red-700' },
  DECLINED: { word: 'Declined', shape: '▲', className: 'bg-red-50 text-red-700' },
  EXPIRED: { word: 'Expired', shape: '▲', className: 'bg-red-50 text-red-700' },
}

/** Guest status as colour + shape + word (P3-10). */
export const GUEST_STATUS_META: Record<GuestStatusValue, { word: string; shape: string; className: string }> = {
  REGISTERED: { word: 'Registered', shape: '●', className: 'bg-green-50 text-green-700' },
  WAITLISTED: { word: 'Waiting list', shape: '◷', className: 'bg-amber-50 text-amber-700' },
  CANCELLED: { word: 'Cancelled', shape: '✕', className: 'bg-gray-100 text-gray-700' },
}

export const SOURCE_WORD: Record<GuestSourceValue, string> = {
  SIGNUP: 'Signed up',
  ADDED: 'Added by staff',
  UPLOAD: 'Uploaded',
  WALK_UP: 'Walk-up',
}

// ---------------------------------------------------------------------------
// Who sees what
// ---------------------------------------------------------------------------

/** A team that runs sign-ups and check-in: the flag, or a name like "Registration" (fallback for old plans). */
export function isGuestTeam(team: { name: string; handlesGuests?: boolean | null }): boolean {
  return Boolean(team.handlesGuests) || /registration/i.test(team.name)
}

/**
 * P3-3. Under-18s get NONE whatever else is true. Admin, event lead, safeguarding lead and a guest team's lead
 * get FULL; an adult member of a guest team DESK; every other adult on the plan COUNTS. The caller has already
 * checked the viewer is on the plan (role is their PlanViewerRole there).
 */
export function guestAccessFor(input: {
  role: PlanViewerRole
  viewerId: string
  guestTeams: { leadId: string; memberIds: string[] }[]
  minorIds: string[]
}): GuestAccess {
  const { role, viewerId, guestTeams, minorIds } = input
  if (role === 'MINOR' || minorIds.includes(viewerId)) return 'NONE'
  if (role === 'ADMIN' || role === 'EVENT_LEAD' || role === 'SAFEGUARDING_LEAD') return 'FULL'
  if (guestTeams.some((t) => t.leadId === viewerId)) return 'FULL'
  if (guestTeams.some((t) => t.memberIds.includes(viewerId))) return 'DESK'
  return 'COUNTS'
}

/** May see guest names (the list). */
export const seesGuestNames = (access: GuestAccess) => access === 'FULL' || access === 'DESK'
/** Add, edit, resend, cancel (P3-3 "Actions"). */
export const canManageGuests = (access: GuestAccess) => access === 'FULL' || access === 'DESK'
/** Open/close sign-up and its settings; erase a guest. */
export const canEditSignup = (role: PlanViewerRole) => role === 'ADMIN' || role === 'EVENT_LEAD'
/** "Add even though the event is full" (skipping the waiting list): FULL access only, checked on the server (QA N1). */
export const canOverrideCapacity = (access: GuestAccess) => access === 'FULL'

export const OVER_CAPACITY_FULL_ONLY = 'Only the event lead, an admin or the Registration lead can add someone past the waiting list.'

/**
 * Staff "Add guest": where the new guest goes. Nobody skips the waiting list unless `overCapacity` is ticked,
 * and only FULL access may tick it (a DESK viewer calling the action directly is refused, QA N1).
 */
export function addGuestPlacement(input: {
  access: GuestAccess
  overCapacity: boolean
  capacity: number | null
  registered: number
  waiting: number
}): { status: 'REGISTERED' | 'WAITLISTED' } | { error: string } {
  if (input.overCapacity && !canOverrideCapacity(input.access)) return { error: OVER_CAPACITY_FULL_ONLY }
  const status = placeFor({ capacity: input.capacity, registered: input.registered, waiting: input.waiting })
  return { status: status === 'WAITLISTED' && input.overCapacity ? 'REGISTERED' : status }
}

/**
 * Why a new guest would wait, for the staff forms (QA F5): 'FULL' (no free place), 'BEHIND' (a place is free,
 * but people are already waiting and nobody skips them), or null (they get a place).
 */
export function waitReason(c: { capacity: number | null; registered: number; waitlisted: number }, size = 1): 'FULL' | 'BEHIND' | null {
  if (placeFor({ capacity: c.capacity, registered: c.registered, waiting: c.waitlisted, size }) === 'REGISTERED') return null
  const free = placesFree(c.capacity, c.registered) ?? 0
  return c.waitlisted > 0 && free >= size ? 'BEHIND' : 'FULL'
}

/** Upload a CSV: admin, event lead, guest-team lead. */
export function canUploadGuests(input: { role: PlanViewerRole; viewerId: string; guestTeams: { leadId: string }[] }): boolean {
  if (input.role === 'MINOR') return false
  return canEditSignup(input.role) || input.guestTeams.some((t) => t.leadId === input.viewerId)
}

/** The database row fields guestForViewer reads (an EventGuest, dates as Date or ISO). */
export type GuestSourceRow = {
  id: string
  firstName: string
  lastName: string
  isMinor: boolean
  status: GuestStatusValue
  consent: GuestConsentValue
  source: GuestSourceValue
  email: string | null
  phone: string | null
  parentName: string | null
  parentEmail: string | null
  parentPhone: string | null
  pickupName: string | null
  photoConsent: boolean | null
  needs: string | null
  createdAt: Date | string
  checkedInAt: Date | string | null
  checkedOutAt: Date | string | null
}

const iso = (d: Date | string | null): string | null => (d === null ? null : typeof d === 'string' ? d : d.toISOString())

/**
 * One guest for a viewer with `access` (FULL or DESK; COUNTS and NONE never get rows). Below FULL the email,
 * phone, parent email and parent phone are null and `needs` and `pickupName` go through stripContactText.
 */
export function guestForViewer(
  row: GuestSourceRow,
  access: GuestAccess,
  extra: { signedUpOn: string; waitlistPosition: number | null; checkedInByName: string | null; cantEmailParent: boolean }
): GuestRowDTO {
  const full = access === 'FULL'
  const desk = full || access === 'DESK'
  return {
    id: row.id,
    firstName: row.firstName,
    lastName: row.lastName,
    isMinor: row.isMinor,
    status: row.status,
    consent: row.consent,
    source: row.source,
    signedUpOn: extra.signedUpOn,
    waitlistPosition: extra.waitlistPosition,
    email: full && !row.isMinor ? row.email : null,
    phone: full && !row.isMinor ? row.phone : null,
    // P3-3: DESK sees names and consent only; the parent's name is FULL only (like their email and phone).
    parentName: full ? row.parentName : null,
    parentEmail: full ? row.parentEmail : null,
    parentPhone: full ? row.parentPhone : null,
    // QA B2: the parent types the pickup line freely ("Pam 312-555-0144 pam@..."), so below FULL it goes through
    // stripContactText, as the desk copy does.
    pickupName: row.pickupName ? (full ? row.pickupName : desk ? stripContactText(row.pickupName) : null) : null,
    photoConsent: desk ? row.photoConsent : null,
    needs: row.needs ? (full ? row.needs : desk ? stripContactText(row.needs) : null) : null,
    checkedInAt: iso(row.checkedInAt),
    checkedInByName: desk ? extra.checkedInByName : null,
    checkedOutAt: iso(row.checkedOutAt),
    cantEmailParent: row.isMinor && extra.cantEmailParent,
  }
}

// ---------------------------------------------------------------------------
// Places and the waiting list
// ---------------------------------------------------------------------------

/**
 * REGISTERED until `capacity` REGISTERED guests (under-18s waiting for consent count), then WAITLISTED.
 * `size` = how many people the one sign-up form brings: they get places together or wait together (owner
 * decision 2026-12-10). With anyone already waiting (`waiting` > 0), a new sign-up never jumps the queue.
 */
export function placeFor(input: { capacity: number | null; registered: number; waiting?: number; size?: number }): 'REGISTERED' | 'WAITLISTED' {
  if (input.capacity === null || input.capacity === undefined) return 'REGISTERED'
  if ((input.waiting ?? 0) > 0) return 'WAITLISTED'
  return input.registered + Math.max(1, input.size ?? 1) <= input.capacity ? 'REGISTERED' : 'WAITLISTED'
}

/** Free places, or null with no limit. Never negative. */
export function placesFree(capacity: number | null, registered: number): number | null {
  if (capacity === null || capacity === undefined) return null
  return Math.max(0, capacity - registered)
}

const ms = (d: Date | string | null | undefined) => (d ? new Date(d).getTime() : Number.MAX_SAFE_INTEGER)

/** Earliest first: when they joined the waiting list, then when they signed up, then id (stable). */
export function waitlistOrder<T extends { id: string; waitlistedAt: Date | string | null; createdAt: Date | string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => ms(a.waitlistedAt) - ms(b.waitlistedAt) || ms(a.createdAt) - ms(b.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

/**
 * The ONE definition of a group (QA B6): everyone on that sign-up form. The adult's id for every under-18 they
 * brought (their own children AND a child whose parent is someone else, like Pia on Ned's form), else the
 * guest's own id.
 */
export const signupGroupKey = (g: { id: string; bookedById?: string | null }) => g.bookedById || g.id

type WaitRow = { id: string; waitlistedAt: Date | string | null; createdAt: Date | string; bookedById?: string | null }

/** The waiting list as sign-up groups, in queue order (a group queues at its earliest member's place). */
export function waitlistGroups<T extends WaitRow>(rows: T[]): T[][] {
  const groups = new Map<string, T[]>()
  for (const g of waitlistOrder(rows)) {
    const k = signupGroupKey(g)
    groups.set(k, [...(groups.get(k) ?? []), g])
  }
  return Array.from(groups.values())
}

/**
 * Which waiting-list guests move up (owner decision 2026-12-10): whole sign-up groups, in queue order. When the
 * group at the head needs more places than are free, it stays at the head and nobody behind it moves (it is never
 * skipped). With no limit, everyone moves up.
 */
export function promotionsFor<T extends WaitRow>(input: { capacity: number | null; registered: number; waitlist: T[] }): string[] {
  let free = placesFree(input.capacity, input.registered)
  const out: string[] = []
  for (const group of waitlistGroups(input.waitlist)) {
    if (free !== null) {
      if (group.length > free) break
      free -= group.length
    }
    out.push(...group.map((g) => g.id))
  }
  return out
}

/**
 * An adult already on the list signs up again and brings under-18s (QA N3): the new children join the adult's
 * sign-up group. An adult on the waiting list keeps their children with them (they wait together); an adult
 * with a place: the new children get places only if all of them fit and nobody is waiting (placeFor), else
 * they wait as one group.
 */
export function addedChildrenPlacement(input: {
  adultStatus: GuestStatusValue
  capacity: number | null
  registered: number
  waiting: number
  size: number
}): 'REGISTERED' | 'WAITLISTED' {
  if (input.adultStatus === 'WAITLISTED') return 'WAITLISTED'
  return placeFor({ capacity: input.capacity, registered: input.registered, waiting: input.waiting, size: input.size })
}

/**
 * Who else is in each guest's sign-up group (the adult and the under-18s they brought), by id, cancelled
 * guests left out. The Guests tab uses it for "with Riley" on the waiting list (QA F2) and to offer to cancel
 * an adult's children with them (QA N3).
 */
export function signupGroupsOf(rows: { id: string; bookedById: string | null; status: GuestStatusValue }[]): Record<string, string[]> {
  const live = rows.filter((r) => r.status !== 'CANCELLED')
  const ids = new Set(live.map((r) => r.id))
  const byKey = new Map<string, string[]>()
  for (const r of live) {
    // A child whose booker is gone (cancelled or erased) is its own group.
    const k = r.bookedById && ids.has(r.bookedById) ? r.bookedById : r.id
    byKey.set(k, [...(byKey.get(k) ?? []), r.id])
  }
  const out: Record<string, string[]> = {}
  for (const list of Array.from(byKey.values())) for (const id of list) out[id] = list.filter((x) => x !== id)
  return out
}

/**
 * "with Riley" / "with Riley and Sam" for a waiting-list guest whose sign-up group waits with them, else null.
 * The adult comes first, then the children (QA A4).
 */
export function waitGroupWords(
  g: { id: string; status: GuestStatusValue },
  groups: Record<string, string[]>,
  byId: Map<string, { firstName: string; status: GuestStatusValue; isMinor?: boolean }>
): string | null {
  if (g.status !== 'WAITLISTED') return null
  type W = { firstName: string; status: GuestStatusValue; isMinor?: boolean }
  const others = (groups[g.id] ?? []).map((id) => byId.get(id)).filter((x): x is W => !!x && x.status === 'WAITLISTED')
  if (!others.length) return null
  const ordered = [...others.filter((o) => !o.isMinor), ...others.filter((o) => o.isMinor)]
  return `with ${listWords(ordered.map((o) => o.firstName))}`
}

/**
 * Each waiting-list guest's number (QA A4): a sign-up group has ONE number, its place in the queue, and every
 * member shows it. Numbers count groups, so a solo person behind a family of three is #2, not #4.
 */
export function waitlistNumbers<T extends WaitRow>(rows: T[]): Map<string, number> {
  const out = new Map<string, number>()
  waitlistGroups(rows).forEach((group, i) => group.forEach((g) => out.set(g.id, i + 1)))
  return out
}

/** How many sign-up groups are waiting (a new group would be this + 1). */
export const waitlistGroupCount = <T extends WaitRow>(rows: T[]) => waitlistGroups(rows).length

/** Free places and the size of the group at the head of the waiting list (QA A10). */
export function waitlistHead<T extends WaitRow>(input: { capacity: number | null; registered: number; waitlist: T[] }): { free: number | null; nextGroupSize: number | null } {
  const head = waitlistGroups(input.waitlist)[0]
  return { free: placesFree(input.capacity, input.registered), nextGroupSize: head ? head.length : null }
}

// ---------------------------------------------------------------------------
// Lists, plurals and hyphens: the one helper set for guest pages and emails (QA A9, A15)
// ---------------------------------------------------------------------------

/** "Tia", "Tia and Uli", "Tia, Uli and Vin" (never "Tia and Uli and Vin"). */
export function listWords(names: string[]): string {
  const n = names.filter((x) => x !== '')
  if (n.length <= 1) return n[0] ?? ''
  return `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`
}

/** "Max's", "Uli's and Vin's", "Tia's, Uli's and Vin's": each name owns its own place. */
export const possessiveList = (names: string[]) => listWords(names.map((n) => possessive(n)))

/** "Ana, Ben and Cal" back into ["Ana", "Ben", "Cal"] (for text built with listWords). */
export const splitNames = (names: string) => (names ? names.split(/, | and /) : [])

/** The plural helper: `one` for 1, else `many` ("the place is" / "the places are"). */
export const plural = (n: number, one: string, many: string) => (n === 1 ? one : many)

/** "1 place" / "2 places". */
export const countWords = (n: number, one: string, many: string) => `${n} ${plural(n, one, many)}`

/**
 * QA B7: when a waiting sign-up group can move up, sized by the WHOLE group (everyone on that sign-up form).
 * "a place opens" for one person; "enough places open for all of you (3)" when the reader is in the group,
 * "... for all of them (2)" when not.
 */
export function placesOpenWords(groupSize: number, reader: 'IN_GROUP' | 'NOT_IN_GROUP'): string {
  if (groupSize <= 1) return 'a place opens'
  return `enough places open for all of ${reader === 'IN_GROUP' ? 'you' : 'them'} (${groupSize})`
}

/**
 * QA B6: the size of a guest's waiting sign-up group (everyone on that form still waiting, including a child
 * brought by another family's adult), or 0 when they are not waiting.
 */
export function waitGroupSize<T extends WaitRow>(rows: T[], guestId: string): number {
  return waitlistGroups(rows).find((g) => g.some((x) => x.id === guestId))?.length ?? 0
}

/** "1 place is free" / "2 places are free" (QA A9, the F5 dialog). */
export function freePlacesWords(c: { capacity: number | null; registered: number }): string {
  const free = placesFree(c.capacity, c.registered) ?? 0
  return free === 1 ? '1 place is free' : `${free} places are free`
}

/** "Max's place" / "Uli's and Vin's places". */
export const placesOf = (names: string[]) => `${possessiveList(names)} ${names.length > 1 ? 'places' : 'place'}`

/** "Your place and Kit's and Max's places are cancelled." / "Kit's place is cancelled." (QA A11). */
export function cancelledWords(isMinor: boolean, firstName: string, kids: string[]): string {
  if (isMinor) return `${possessive(firstName)} place is cancelled.`
  return kids.length ? `Your place and ${placesOf(kids)} are cancelled.` : 'Your place is cancelled.'
}

/** QA B9: "6 pm CT" never breaks between "6" and "pm" (or before the zone): the spaces become non-breaking. */
export const nbClock = (s: string) =>
  s.replace(/(\d) (am|pm)\b( [A-Z]{1,5}(?:[+-]\d{1,2}(?::\d\d)?)?\b)?/g, (_m, d: string, ap: string, z?: string) => `${d}\u00a0${ap}${z ? `\u00a0${z.trim()}` : ''}`)


/**
 * The Guests tab's top line (QA A10): "41 of 150 registered · 3 on the waiting list · 2 places free · the next
 * group needs 3 · 2 under-18s on the waiting list". "no under-18s" only when none are registered OR waiting.
 */
export function guestsTopLine(
  c: Pick<GuestCountsDTO, 'registered' | 'capacity' | 'waitlisted' | 'minors' | 'checkedIn'>,
  x: { minorsWaiting: number; free: number | null; nextGroupSize: number | null; showCheckedIn: boolean }
): string {
  const stuck = c.waitlisted > 0 && x.free !== null && x.free > 0 && x.nextGroupSize !== null && x.nextGroupSize > x.free
  return [
    registeredWords(c),
    c.waitlisted ? `${c.waitlisted} on the waiting list` : null,
    stuck ? `${countWords(x.free as number, 'place', 'places')} free` : null,
    stuck ? `the next group needs ${x.nextGroupSize}` : null,
    c.minors === 0 && x.minorsWaiting === 0 ? 'no under-18s' : null,
    x.minorsWaiting > 0 ? `${countWords(x.minorsWaiting, 'under-18', 'under-18s')} on the waiting list` : null,
    x.showCheckedIn ? `${c.checkedIn} checked in` : null,
  ].filter(Boolean).join(' · ')
}

/**
 * The public page's "12 places left" (null = no limit or FEW_PLACES or more) and "full". With anyone waiting
 * (`waiting` > 0) it is "full" whatever is free (QA B5): a new sign-up never jumps the queue (placeFor), so
 * "1 place left" would be untrue for them.
 */
export function publicPlaces(capacity: number | null, registered: number, waiting = 0): { placesLeft: number | null; full: boolean } {
  const free = placesFree(capacity, registered)
  if (free === null) return { placesLeft: null, full: false }
  if (waiting > 0) return { placesLeft: null, full: true }
  return { placesLeft: free > 0 && free < FEW_PLACES ? free : null, full: free === 0 }
}

// ---------------------------------------------------------------------------
// Counts (no names, so COUNTS viewers get the same numbers)
// ---------------------------------------------------------------------------

/** Adults on duty needed for `minors` under-18 guests: at least 1 for every 10. */
export const adultsNeededFor = (minors: number) => Math.ceil(minors / 10)

export function countGuests(
  rows: { isMinor: boolean; status: GuestStatusValue; consent: GuestConsentValue; checkedInAt: Date | string | null }[],
  plan: { capacity: number | null; adultsOnDuty: number; priceNote: string | null; signupOpen: boolean }
): GuestCountsDTO {
  const reg = rows.filter((r) => r.status === 'REGISTERED')
  const minors = reg.filter((r) => r.isMinor)
  const confirmed = minors.filter((r) => r.consent === 'CONFIRMED').length
  const pending = minors.filter((r) => r.consent === 'PENDING').length
  return {
    capacity: plan.capacity,
    registered: reg.length,
    waitlisted: rows.filter((r) => r.status === 'WAITLISTED').length,
    adults: reg.length - minors.length,
    minors: minors.length,
    consentConfirmed: confirmed,
    consentPending: pending,
    consentMissing: minors.length - confirmed - pending,
    checkedIn: reg.filter((r) => r.checkedInAt).length,
    minorsCheckedIn: minors.filter((r) => r.checkedInAt).length,
    adultsOnDuty: plan.adultsOnDuty,
    ratioOk: plan.adultsOnDuty >= adultsNeededFor(minors.length),
    priceNote: plan.priceNote,
    signupOpen: plan.signupOpen,
  }
}

/** "41 of 150 registered", "41 registered" with no limit. */
export function registeredWords(c: { registered: number; capacity: number | null }): string {
  return c.capacity !== null ? `${c.registered} of ${c.capacity} registered` : `${c.registered} registered`
}

/**
 * "parent consent: 24 ✓ · 3 waiting for parent ◆ · 2 missing ▲". "Missing" is only for under-18s with no request
 * yet (no parent email, or not sent); a request sent and not answered is "waiting for parent" (P3-10 shapes).
 */
export function consentWords(c: Pick<GuestCountsDTO, 'consentConfirmed' | 'consentMissing'> & { consentPending?: number }): string {
  const pending = c.consentPending ?? 0
  return [
    `parent consent: ${c.consentConfirmed} ✓`,
    pending > 0 ? `${pending} waiting for parent ◆` : null,
    c.consentMissing > 0 ? `${c.consentMissing} missing ▲` : null,
  ].filter(Boolean).join(' · ')
}

/** The under-18 line shared by People, Run of show and the Guests tab. */
export function minorGuestLine(c: GuestCountsDTO): string {
  const need = adultsNeededFor(c.minors)
  const consent = consentWords(c)
  const duty = c.ratioOk
    ? `adults on duty: ${c.adultsOnDuty} (at least 1 for every 10 under-18s)`
    : `adults on duty: ${c.adultsOnDuty} ▲ need at least ${need}`
  return `Under-18 guests: ${c.minors} registered · ${consent} · ${duty}`
}

// ---------------------------------------------------------------------------
// Duplicates, slugs, small parsing helpers
// ---------------------------------------------------------------------------

export const normEmail = (v: string | null | undefined) => (v ?? '').trim().toLowerCase()

/**
 * QA C1: is this under-18 the booker's OWN child? Decided ONLY by the child's parent email matching the booker's
 * email (both trimmed + lower-cased). Never by parentRelationship: another family's parent sets that to "Parent"
 * when THEY confirm consent, which made a later self-cancel skip that parent's email.
 */
export function isOwnChild(booker: { email: string | null | undefined } | null | undefined, child: { parentEmail: string | null | undefined }): boolean {
  const mine = normEmail(booker?.email)
  return !!mine && mine === normEmail(child.parentEmail)
}

/** Adult: lower(email). Under-18: lower(parentEmail)|lower(first)|lower(last). Null when there is nothing to match on. */
export function dedupeKey(g: { isMinor: boolean; email?: string | null; parentEmail?: string | null; firstName: string; lastName: string }): string | null {
  if (!g.isMinor) return normEmail(g.email) || null
  const parent = normEmail(g.parentEmail)
  if (!parent) return null
  return `${parent}|${g.firstName.trim().toLowerCase()}|${g.lastName.trim().toLowerCase()}`
}

/**
 * "Max's", "James's", "Ana and Ben's" (QA F4: never "Max'" or "James'"). Every guest email and page builds the
 * possessive of a first name (or a list of them) with this.
 */
export function possessive(name: string): string {
  return name ? `${name}'s` : name
}

/** One in-app "parent consent not given" notice per guest per plan-zone day (QA N7), like the desk's notice. */
export function lapsedNoticeKey(guestId: string, zone: string, now: Date): { key: string; day: string; dayStart: Date } {
  const day = dayKeyInZone(zone, now)
  return { key: `guest-lapsed-${guestId}-${day}`, day, dayStart: zonedInstant(day, '00:00', zone) }
}

/**
 * An old one-per-plan-per-day notice, "<Event>: parent consent not given for Kit (expired), Sam (declined)",
 * without `firstName`'s entry (QA N7, staff erase). The same text back when they aren't in it; null when nobody
 * is left (delete the notice).
 */
export function removeLapsedItem(message: string, firstName: string): string | null {
  const marker = ': parent consent not given for '
  const at = message.lastIndexOf(marker)
  if (at < 0) return message
  const head = message.slice(0, at + marker.length)
  const items = message.slice(at + marker.length).split(', ')
  const left = items.filter((i) => i !== `${firstName} (declined)` && i !== `${firstName} (expired)`)
  if (left.length === items.length) return message
  return left.length ? head + left.join(', ') : null
}

/** "Leadership Summit 2027!" -> "leadership-summit-2027". */
export function slugifyEvent(name: string): string {
  const s = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '')
  return s || 'event'
}

export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,78}[a-z0-9])?$/

/** The honeypot: real people never fill the hidden "website" field. */
export const honeypotFilled = (v: unknown) => String(v ?? '').trim().length > 0

const phoneDigits = (v: string) => v.replace(/\D/g, '').length

// ---------------------------------------------------------------------------
// Who gets which email when a waiting-list group moves up (M3, owner decision 2026-12-10)
// ---------------------------------------------------------------------------

/** Children who share one consent link: the same sign-up (booker) and the same parent email. */
export const consentGroupKey = (g: { id: string; bookedById: string | null; parentEmail: string | null }) =>
  g.bookedById && g.parentEmail ? `${g.bookedById}|${g.parentEmail.trim().toLowerCase()}` : g.id

/** The adult who signed a child up, as "First Last", when that adult is not the child's parent (S6). */
export function bookedByName(
  child: { bookedById: string | null; parentEmail: string | null },
  booker: { firstName: string; lastName: string; email: string | null } | null | undefined
): string | null {
  if (!child.bookedById || !booker) return null
  if (normEmail(booker.email) && normEmail(booker.email) === normEmail(child.parentEmail)) return null
  return `${booker.firstName} ${booker.lastName}`.trim() || null
}

export type PromotionRow = {
  id: string
  isMinor: boolean
  firstName: string
  email: string | null
  parentEmail: string | null
  consent: GuestConsentValue
  consentRequestedAt: Date | string | null
  bookedById: string | null
}

export type PromotionMail =
  /** To an adult; `children` = their own under-18s who moved up with them, confirmed through one link. */
  | { kind: 'ADULT'; guestId: string; children: { ids: string[]; firstNames: string[]; token: string } | null }
  /** To a parent: every child of one consent group, one link; `bookedBy` names the adult when not the parent. */
  | { kind: 'PARENT'; guestId: string; ids: string[]; firstNames: string[]; token: string; bookedBy: string | null }
  /** The plain "a place opened up" email to the guest's mailbox. */
  | { kind: 'PLAIN'; guestId: string }

/**
 * Plans the G7 emails for promoted guests (`rows` in sign-up order; `tokens` = the consent links promoteWaitlist
 * made). An adult whose own children moved up with them gets one email with the confirm link for all of them;
 * each other consent group gets one email to its parent naming every child; anyone else the plain email.
 */
export function planPromotionEmails(
  rows: PromotionRow[],
  tokens: Map<string, string | null>,
  bookers: Map<string, { firstName: string; lastName: string; email: string | null }>
): PromotionMail[] {
  const groups = new Map<string, PromotionRow[]>()
  for (const g of rows) {
    if (!g.isMinor || g.consent !== 'PENDING' || !g.consentRequestedAt) continue
    const k = consentGroupKey(g)
    groups.set(k, [...(groups.get(k) ?? []), g])
  }
  const linkOf = (list: PromotionRow[]) => list.map((g) => tokens.get(g.id)).find((t): t is string => !!t) ?? null
  const done = new Set<string>()
  const out: PromotionMail[] = []
  for (const a of rows.filter((r) => !r.isMinor)) {
    const own = Array.from(groups.entries()).find(([, list]) => list[0].bookedById === a.id && !!normEmail(a.email) && normEmail(a.email) === normEmail(list[0].parentEmail) && linkOf(list))
    if (own) {
      const [k, list] = own
      done.add(k)
      list.forEach((g) => done.add(g.id))
      out.push({ kind: 'ADULT', guestId: a.id, children: { ids: list.map((g) => g.id), firstNames: list.map((g) => g.firstName), token: linkOf(list) as string } })
    } else out.push({ kind: 'ADULT', guestId: a.id, children: null })
    done.add(a.id)
  }
  for (const [k, list] of Array.from(groups.entries())) {
    if (done.has(k)) continue
    const token = linkOf(list)
    if (!token) continue
    const first = list[0]
    out.push({
      kind: 'PARENT', guestId: first.id, ids: list.map((g) => g.id), firstNames: list.map((g) => g.firstName), token,
      bookedBy: bookedByName(first, first.bookedById ? bookers.get(first.bookedById) : null),
    })
    list.forEach((g) => done.add(g.id))
  }
  for (const g of rows) if (!done.has(g.id)) out.push({ kind: 'PLAIN', guestId: g.id })
  return out
}

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

const name = (what: string) =>
  z.string().trim().min(1, `Please enter ${what}`).max(GUEST_NAME_MAX, `Keep it under ${GUEST_NAME_MAX} characters`)
const email = (what: string) => z.string().trim().toLowerCase().max(200).email(`Please enter ${what}`)
const optionalPhone = z
  .string()
  .trim()
  .max(40)
  .optional()
  .default('')
  .refine((v) => !v || (phoneDigits(v) >= 7 && phoneDigits(v) <= 15), 'Please enter a full phone number, or leave it empty')
const needs = z.string().trim().max(GUEST_NEEDS_MAX, `Keep it under ${GUEST_NEEDS_MAX} characters`).optional().default('')

/** One under-18 an adult brings: theirs ("mine"), or with another parent's name and email. */
const bringSchema = z
  .object({
    firstName: name('their first name'),
    lastName: name('their last name'),
    mine: z.boolean(),
    parentName: z.string().trim().max(120).optional().default(''),
    parentEmail: z.string().trim().toLowerCase().max(200).optional().default(''),
  })
  .strict()
  .superRefine((b, ctx) => {
    if (b.mine) return
    if (!b.parentName) ctx.addIssue({ code: 'custom', path: ['parentName'], message: "Please enter their parent's name" })
    if (!z.string().email().safeParse(b.parentEmail).success)
      ctx.addIssue({ code: 'custom', path: ['parentEmail'], message: "Please enter their parent's email" })
  })

const adultSignup = z
  .object({
    age: z.literal('ADULT'),
    firstName: name('your first name'),
    lastName: name('your last name'),
    email: email('a valid email'),
    phone: optionalPhone,
    needs,
    bring: z.array(bringSchema).max(MAX_BRING, `You can bring up to ${MAX_BRING} people under 18 on one sign-up`).default([]),
  })
  .strict()

/** An under-18 signing up alone: no email or phone of their own (strict: those fields are refused). */
const minorSignup = z
  .object({
    age: z.literal('MINOR'),
    firstName: name('your first name'),
    lastName: name('your last name'),
    parentName: name("your parent or guardian's name").pipe(z.string().max(120)),
    parentEmail: email("your parent or guardian's email"),
    parentPhone: optionalPhone,
    parentKnows: z.literal(true, { message: 'Please tick that your parent or guardian knows you are signing up' }),
  })
  .strict()

export const signupSchema = z.discriminatedUnion('age', [adultSignup, minorSignup])
export type SignupInput = z.infer<typeof signupSchema>

/** Staff "Add guest": the public fields plus "send consent request now" and "add even though full". */
export const addGuestSchema = z
  .object({
    firstName: name('a first name'),
    lastName: name('a last name'),
    isMinor: z.boolean(),
    email: z.string().trim().toLowerCase().max(200).optional().default(''),
    phone: optionalPhone,
    parentName: z.string().trim().max(120).optional().default(''),
    parentEmail: z.string().trim().toLowerCase().max(200).optional().default(''),
    parentPhone: optionalPhone,
    needs,
    sendConsentNow: z.boolean().default(true),
    overCapacity: z.boolean().default(false),
  })
  .strict()
  .superRefine((g, ctx) => {
    if (g.email && !z.string().email().safeParse(g.email).success)
      ctx.addIssue({ code: 'custom', path: ['email'], message: 'Please enter a valid email, or leave it empty' })
    if (g.parentEmail && !z.string().email().safeParse(g.parentEmail).success)
      ctx.addIssue({ code: 'custom', path: ['parentEmail'], message: "Please enter a valid email for the parent, or leave it empty" })
    if (g.isMinor && (g.email || g.phone))
      ctx.addIssue({ code: 'custom', path: ['email'], message: "We don't keep an under-18's own email or phone. Use the parent's." })
    if (g.isMinor && g.parentEmail && !g.parentName)
      ctx.addIssue({ code: 'custom', path: ['parentName'], message: "Please enter the parent's name" })
  })
export type AddGuestInput = z.infer<typeof addGuestSchema>

/** The first issue as { error, field } for a form ("bring.1.parentEmail" names the field). */
export function firstIssue(err: z.ZodError): { error: string; field: string | undefined } {
  const i = err.issues[0]
  return { error: i?.message ?? 'Please check the form', field: i?.path.length ? i.path.map(String).join('.') : undefined }
}

/** Every issue at once: the first as { error, field } plus `errors`, one message per field (the first for each). */
export function allIssues(err: z.ZodError): { error: string; field: string | undefined; errors: Record<string, string> } {
  const errors: Record<string, string> = {}
  for (const i of err.issues) {
    const k = i.path.length ? i.path.map(String).join('.') : ''
    if (k && !(k in errors)) errors[k] = i.message
  }
  return { ...firstIssue(err), errors }
}
