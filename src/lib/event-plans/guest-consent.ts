/**
 * Event plans Phase 3: guest links and parent consent rules (SPEC P3-4, P3-4a). Server only (Node crypto),
 * no database. Tested in consent.test.ts.
 *
 * Links: the database keeps only SHA-256 of a link token (consentTokenHash, manageTokenHash). The raw token is
 * an HMAC (32 bytes, hex) of the guest id and the request it belongs to, keyed with the server secret, so the
 * day-3 / day-10 reminders can send the SAME link again without storing it. "Resend" bumps
 * consentRequestCount and consentRequestedAt, which gives a new token and kills the old link (its hash no longer
 * matches). The same idea signs the email Stop links (email-links.ts).
 */
import crypto from 'crypto'
import { z } from 'zod'
import { zonedInstant, dayKeyInZone } from './dates'
import { isOwnChild } from './guests'

export const CONSENT_LINK_DAYS = 14
/** Reminders G5 go out this many days after the request, while consent is still PENDING. */
export const CONSENT_REMINDER_DAYS = [3, 10] as const
const DAY_MS = 86_400_000

function linkSecret(): string {
  const s = process.env.GUEST_LINK_SECRET || process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET
  if (s) return s
  if (process.env.NODE_ENV === 'production') throw new Error('NEXTAUTH_SECRET is not set')
  return 'local-only-guest-link-secret'
}

/** SHA-256 hex: what the database stores for a link token. */
export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex')
}

const hmac = (msg: string) => crypto.createHmac('sha256', linkSecret()).update(msg, 'utf8').digest('hex')

/** The consent link token for one request (a resend is a new request, so a new token). */
export function consentTokenFor(g: { id: string; consentRequestCount: number; consentRequestedAt: Date }): string {
  return hmac(`event-consent:${g.id}:${g.consentRequestCount}:${g.consentRequestedAt.getTime()}`)
}

/** The "my place" link token for a guest (never changes for that guest). */
export function placeTokenFor(g: { id: string; createdAt: Date }): string {
  return hmac(`event-place:${g.id}:${g.createdAt.getTime()}`)
}

/** Looks like one of our tokens (64 hex characters); anything else is refused before a database read. */
export const TOKEN_RE = /^[a-f0-9]{64}$/

// ---------------------------------------------------------------------------
// "Add these children to your sign-up?" links (QA A1)
// ---------------------------------------------------------------------------
//
// A sign-up whose email is already on the list changes nothing. The email's owner gets a one-use link that
// carries the children typed on the form, sealed (AES-256-GCM, so it can't be read or changed) with a key made
// from the server secret. No schema change: SHA-256 of the link sits in the ADULT guest's consentTokenHash,
// which adults never use for consent (their consent is NOT_NEEDED). The link works when that hash still
// matches (a newer request replaces it; the click clears it, so it works once), within ADD_LINK_DAYS.

export const ADD_LINK_DAYS = 7
/** Sealed add-request links: base64url, longer than a consent token and never 64 hex. */
export const ADD_TOKEN_RE = /^[A-Za-z0-9_-]{60,8000}$/

const addKid = z.object({
  firstName: z.string().min(1).max(60),
  lastName: z.string().min(1).max(60),
  mine: z.boolean(),
  parentName: z.string().max(120),
  parentEmail: z.string().max(200),
}).strict()

const addPayload = z.object({
  v: z.literal(1),
  planId: z.string().min(1).max(64),
  adultId: z.string().min(1).max(64),
  /** The address the request went to (the adult's email when it was made). */
  email: z.string().min(3).max(200),
  /** When the request was made (ms). */
  iat: z.number().int().positive(),
  /** The name typed on the form (never the stored one): used in emails to other parents typed on that form. */
  by: z.object({ firstName: z.string().max(60), lastName: z.string().max(60) }).strict(),
  kids: z.array(addKid).min(1).max(5),
}).strict()

export type AddRequest = z.infer<typeof addPayload>

const addKey = () => crypto.createHash('sha256').update(`event-add-request:${linkSecret()}`, 'utf8').digest()

/** Seals an add request into a link token. */
export function sealAddRequest(p: AddRequest): string {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', addKey(), iv)
  const body = Buffer.concat([cipher.update(JSON.stringify(addPayload.parse(p)), 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url')
}

/** Opens a sealed add-request token; null when it is malformed, tampered with or made with another key. */
export function openAddRequest(token: string): AddRequest | null {
  if (!ADD_TOKEN_RE.test(String(token ?? ''))) return null
  try {
    const raw = Buffer.from(token, 'base64url')
    if (raw.length < 29) return null
    const decipher = crypto.createDecipheriv('aes-256-gcm', addKey(), raw.subarray(0, 12))
    decipher.setAuthTag(raw.subarray(12, 28))
    const json = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8')
    const parsed = addPayload.safeParse(JSON.parse(json))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/** An add-request link works for ADD_LINK_DAYS from when it was made. */
export const addRequestExpired = (p: { iat: number }, now: Date) => now.getTime() >= p.iat + ADD_LINK_DAYS * DAY_MS

// ---------------------------------------------------------------------------
// Expiry and the release day (P3-4a)
// ---------------------------------------------------------------------------

/**
 * A request sent less than a day before the event day starts (a late sign-up, or a walk-up on the day). Its
 * release day is the event day itself, never later: the parent's OK is needed by the time the event starts (no
 * under-18 is checked in without it), and the link keeps working until the end of the event day so a parent at
 * the door can still confirm.
 */
export function isLateRequest(input: { requestedAt: Date; eventDay: string; zone: string }): boolean {
  return zonedInstant(input.eventDay, '00:00', input.zone).getTime() - input.requestedAt.getTime() < DAY_MS
}

/** yyyy-mm-dd + 1 day. */
function nextDayKey(day: string): string {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10)
}

/**
 * When a pending consent request lapses: 14 days after it was sent, or the start of the event day if that is
 * sooner (so the place is released the day before the event). A late request (less than a day before the event
 * day) lapses at the end of the event day, so its release day is the event day and never falls after the event.
 */
export function consentExpiresAt(input: { requestedAt: Date; eventDay: string; zone: string }): Date {
  const full = new Date(input.requestedAt.getTime() + CONSENT_LINK_DAYS * DAY_MS)
  const eventStart = zonedInstant(input.eventDay, '00:00', input.zone)
  if (isLateRequest(input)) {
    const endOfEventDay = zonedInstant(nextDayKey(input.eventDay), '00:00', input.zone)
    return endOfEventDay < full ? endOfEventDay : full
  }
  return eventStart < full ? eventStart : full
}

/** The day shown as "If it isn't confirmed by <day>, the place is released" (yyyy-mm-dd in the plan zone). */
export function releaseDayKey(input: { requestedAt: Date; eventDay: string; zone: string }): string {
  const at = consentExpiresAt(input)
  return dayKeyInZone(input.zone, new Date(at.getTime() - 1))
}

/** "Tuesday 22 December" for a day key. */
export function releaseDayWords(key: string): string {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
}

export type ConsentGuestState = {
  status: 'REGISTERED' | 'WAITLISTED' | 'CANCELLED'
  consent: 'NOT_NEEDED' | 'PENDING' | 'MISSING' | 'CONFIRMED' | 'DECLINED' | 'EXPIRED'
  consentRequestedAt: Date | null
}

/**
 * What the consent page shows for the guest its token points at.
 * - CONFIRM: show the form;
 * - ALREADY: "Already confirmed";
 * - EXPIRED: "This link has expired. Ask the event team to send a new one";
 * - GONE: the "no longer valid" page (cancelled, declined, no such link).
 */
export function consentLinkState(
  g: ConsentGuestState | null,
  ctx: { now: Date; eventDay: string; zone: string }
): 'CONFIRM' | 'ALREADY' | 'EXPIRED' | 'GONE' {
  if (!g) return 'GONE'
  if (g.consent === 'CONFIRMED') return 'ALREADY'
  if (g.status === 'CANCELLED' || g.consent === 'DECLINED') return 'GONE'
  if (g.consent === 'EXPIRED') return 'EXPIRED'
  if (g.consent !== 'PENDING' || !g.consentRequestedAt) return 'GONE'
  return ctx.now >= consentExpiresAt({ requestedAt: g.consentRequestedAt, eventDay: ctx.eventDay, zone: ctx.zone }) ? 'EXPIRED' : 'CONFIRM'
}

/** The job: is this REGISTERED, PENDING under-18 past its release time? */
export function consentExpiryDue(g: ConsentGuestState, ctx: { now: Date; eventDay: string; zone: string }): boolean {
  if (g.status !== 'REGISTERED' || g.consent !== 'PENDING' || !g.consentRequestedAt) return false
  return ctx.now >= consentExpiresAt({ requestedAt: g.consentRequestedAt, eventDay: ctx.eventDay, zone: ctx.zone })
}

/**
 * The job: which reminder is due now (the day-3 or day-10 one), or null. A reminder is skipped once it is too
 * late (the link has lapsed), and each one goes out once (consentRemindedAt after its due time).
 */
export function consentReminderDue(
  g: ConsentGuestState & { consentRemindedAt: Date | null },
  ctx: { now: Date; eventDay: string; zone: string }
): 3 | 10 | null {
  if (g.status !== 'REGISTERED' || g.consent !== 'PENDING' || !g.consentRequestedAt) return null
  if (consentExpiryDue(g, ctx)) return null
  const req = g.consentRequestedAt.getTime()
  const now = ctx.now.getTime()
  const reminded = g.consentRemindedAt?.getTime() ?? 0
  for (const day of [...CONSENT_REMINDER_DAYS].reverse()) {
    const due = req + day * DAY_MS
    if (now >= due) return reminded >= due ? null : day
  }
  return null
}

/** Names erased this many ms after the event day (P3-13 Q3). */
export function eraseDue(input: { eventDay: string; now: Date; afterDays: number }): boolean {
  const [y, m, d] = input.eventDay.split('-').map(Number)
  return input.now.getTime() >= Date.UTC(y, m - 1, d) + (input.afterDays + 1) * DAY_MS
}

export type PlaceChildRow = {
  id: string
  firstName: string
  status: ConsentGuestState['status']
  consent: ConsentGuestState['consent']
  parentEmail: string | null
  consentTokenHash: string | null
  consentRequestCount: number
  consentRequestedAt: Date | null
}

const lower = (v: string | null | undefined) => (v ?? '').trim().toLowerCase()

/**
 * QA F1: the confirm links an adult's "my place" page offers for the under-18s they signed up AS THEIR PARENT
 * (QA C1: ONLY when the child's parent email is the adult's own; parentRelationship never decides it). Each link is the same signed link as in
 * the email (rebuilt from the request, never stored), only while it still works; a child without a link of
 * their own is confirmed through their sibling's link, as at sign-up. Children with another parent get nothing.
 */
export function ownChildConsentLinks(
  adult: { email: string | null },
  kids: PlaceChildRow[],
  ctx: { now: Date; eventDay: string; zone: string }
): { names: string[]; token: string }[] {
  const mine = kids.filter((k) =>
    k.status === 'REGISTERED' && k.consent === 'PENDING' && !!k.consentRequestedAt &&
    isOwnChild(adult, k))
  const byParent = new Map<string, PlaceChildRow[]>()
  for (const k of mine) byParent.set(lower(k.parentEmail), [...(byParent.get(lower(k.parentEmail)) ?? []), k])
  const out: { names: string[]; token: string }[] = []
  for (const list of Array.from(byParent.values())) {
    const links: { names: string[]; token: string }[] = []
    for (const k of list) {
      if (!k.consentTokenHash || !k.consentRequestedAt) continue
      const token = consentTokenFor({ id: k.id, consentRequestCount: k.consentRequestCount, consentRequestedAt: k.consentRequestedAt })
      if (hashToken(token) !== k.consentTokenHash || consentLinkState(k, ctx) !== 'CONFIRM') continue
      links.push({ names: [k.firstName], token })
    }
    if (!links.length) continue
    // Siblings with no link of their own ride on the first link (consentGroup in the public actions does the same).
    links[0].names.push(...list.filter((k) => !k.consentTokenHash).map((k) => k.firstName))
    out.push(...links)
  }
  return out
}

/**
 * Does an opened add-request link still work for the adult whose consentTokenHash matched it (the caller looked
 * the adult up by the link's hash, so a used or replaced link finds nobody)? GONE when the adult doesn't match
 * the link (another guest, an under-18, cancelled, or the email changed since); EXPIRED after ADD_LINK_DAYS.
 */
export function checkAddRequest<A extends { id: string; planId: string; isMinor: boolean; status: string; email: string | null }>(
  req: AddRequest,
  adult: A | null,
  now: Date
): { state: 'GONE' } | { state: 'EXPIRED' } | { state: 'OK'; req: AddRequest; adult: A } {
  if (!adult || adult.id !== req.adultId || adult.planId !== req.planId || adult.isMinor || adult.status === 'CANCELLED') return { state: 'GONE' }
  if (!adult.email || adult.email.trim().toLowerCase() !== req.email.trim().toLowerCase()) return { state: 'GONE' }
  if (addRequestExpired(req, now)) return { state: 'EXPIRED' }
  return { state: 'OK', req, adult }
}
