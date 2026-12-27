/**
 * Discount codes and the coach fee: pure rules (no Prisma, no Next), tested in core.test.ts.
 * Server side: ./server.ts (claims with row locks), src/lib/coach-fee/server.ts (the coach fee).
 *
 * Money is always worked out here, on the server, from the payment's list price and the code.
 * Nothing priced by the browser is ever trusted.
 */

export type DiscountKindValue = 'PERCENT' | 'AMOUNT' | 'FULL'
export type DiscountReasonValue = 'SCHOLARSHIP' | 'PARTNER' | 'EVENT' | 'STAFF' | 'OTHER'
export type DiscountUseStatusValue = 'HELD' | 'USED' | 'RELEASED'

export const DISCOUNT_KINDS: { value: DiscountKindValue; label: string }[] = [
  { value: 'PERCENT', label: 'Percent off' },
  { value: 'AMOUNT', label: 'Amount off' },
  { value: 'FULL', label: 'Whole fee' },
]
export const DISCOUNT_REASONS: { value: DiscountReasonValue; label: string }[] = [
  { value: 'SCHOLARSHIP', label: 'Scholarship' },
  { value: 'PARTNER', label: 'Partner' },
  { value: 'EVENT', label: 'Event' },
  { value: 'STAFF', label: 'Staff' },
  { value: 'OTHER', label: 'Other' },
]
export const reasonLabel = (r: string) => DISCOUNT_REASONS.find((x) => x.value === r)?.label ?? r

/** Every failure a person can hit when typing a code shows this one line (never which check failed). */
export const CODE_NOT_WORKING = "That code isn't working. Check the spelling, or ask the person who gave it to you."
export const TOO_MANY_TRIES = 'Too many tries. Please wait 15 minutes and try again.'

/** A card payment smaller than this can't be taken, so anything left under it counts as fully covered. */
export const CARD_MIN_CENTS = 299 // = INVO_CARD_MINIMUM_CENTS (checked in core.test.ts; kept here so the browser can use these rules)

/** How long a code is held for an online checkout (Invo links last about 15 minutes). */
export const HOLD_MINUTES = 30

/** Failed tries allowed per person and per IP in TRY_WINDOW_MS (recorded in the database). */
export const MAX_TRIES = 10
export const TRY_WINDOW_MS = 15 * 60_000

// ---------- codes ----------

/** Trim, drop inner spaces, ignore capitals. */
export function normalizeCode(raw: unknown): string {
  return String(raw ?? '').replace(/\s+/g, '').toUpperCase().slice(0, 40)
}

/** No look-alikes: no 0/O, 1/I/L, 5/S, 2/Z, 8/B. */
export const CODE_ALPHABET = 'ACDEFGHJKMNPQRTUVWXY34679'
export const APP_CODE_LENGTH = 10

/** An app-made code: crypto random from CODE_ALPHABET. `randomInt(n)` returns 0..n-1 (crypto.randomInt on the server). */
export function generateCode(randomInt: (n: number) => number, length = APP_CODE_LENGTH): string {
  let s = ''
  for (let i = 0; i < length; i++) s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]
  return s
}

/** A code typed by staff: 6 to 40 letters, numbers or hyphens once normalized. */
export function staffCodeProblem(raw: string): string | null {
  const c = normalizeCode(raw)
  if (c.length < 6) return 'Use at least 6 characters, or leave it empty and the app will make one.'
  if (!/^[A-Z0-9-]+$/.test(c)) return 'Use only letters, numbers and hyphens.'
  return null
}

// ---------- amounts ----------

/** What the code takes off a list price, never more than the price. */
export function discountFor(kind: DiscountKindValue, value: number, listCents: number): number {
  const list = Math.max(0, Math.round(listCents))
  if (kind === 'FULL') return list
  if (kind === 'PERCENT') return Math.min(list, Math.round((list * Math.max(0, Math.min(100, value))) / 100))
  return Math.min(list, Math.max(0, Math.round(value)))
}

export interface Price {
  listCents: number
  /** What is taken off, including any leftover under the card minimum. listCents - dueCents. */
  discountCents: number
  dueCents: number
  /** Part of discountCents that is only the leftover under the card minimum (for the note). */
  coveredRestCents: number
}

/** List price minus the code. Anything left under the card minimum is covered too. */
export function priceAfter(listCents: number, codeCents: number): Price {
  const list = Math.max(0, Math.round(listCents))
  const off = Math.max(0, Math.min(list, Math.round(codeCents)))
  let due = list - off
  let rest = 0
  if (off > 0 && due > 0 && due < CARD_MIN_CENTS) { rest = due; due = 0 }
  return { listCents: list, discountCents: list - due, dueCents: due, coveredRestCents: rest }
}

/**
 * The "we cover anything under $2.99" note: only when nothing is left to pay and what the code alone would
 * have left is more than 0 and under the card minimum. Otherwise 0 (no note). Shared by Join and the fee card.
 */
export function coveredRestCents(listCents: number, dueCents: number, codeOffCents: number): number {
  if (dueCents !== 0) return 0
  const rest = Math.round(listCents) - Math.round(codeOffCents)
  return rest > 0 && rest < CARD_MIN_CENTS ? rest : 0
}

export const dollars = (cents: number) => `$${(cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)}`

// ---------- who may use a code ----------

export interface CodeFacts {
  active: boolean
  endsAt: Date | null
  maxUses: number
  roles: string[]
  givenToProspectId: string | null
}
export interface UseFacts { status: DiscountUseStatusValue; heldUntil: Date | null; paymentId: string; prospectId: string }

/** A use counts toward maxUses while USED, or HELD with no end (manual payment) or an end still to come. */
export function countsTowardLimit(u: Pick<UseFacts, 'status' | 'heldUntil'>, now: Date): boolean {
  if (u.status === 'USED') return true
  return u.status === 'HELD' && (!u.heldUntil || u.heldUntil.getTime() > now.getTime())
}

export type Refusal = 'OFF' | 'ENDED' | 'WRONG_ROLE' | 'SOMEONE_ELSE' | 'USED_UP' | 'ALREADY_USED'

/**
 * Why this person can't take a NEW use of the code (null = they can). `uses` = every use of the code.
 * This payment's own uses don't count against it (re-applying, or renewing an expired hold).
 * Every reason shows the person the same CODE_NOT_WORKING line.
 */
export function codeRefusal(code: CodeFacts, ctx: { role: string; prospectId: string; paymentId: string; now: Date }, uses: UseFacts[]): Refusal | null {
  if (!code.active) return 'OFF'
  if (code.endsAt && code.endsAt.getTime() <= ctx.now.getTime()) return 'ENDED'
  if (!code.roles.includes(ctx.role)) return 'WRONG_ROLE'
  if (code.givenToProspectId && code.givenToProspectId !== ctx.prospectId) return 'SOMEONE_ELSE'
  // One live use per code per person (a second payment, should one ever exist, can't reuse it).
  if (uses.some((u) => u.prospectId === ctx.prospectId && u.paymentId !== ctx.paymentId && countsTowardLimit(u, ctx.now))) return 'ALREADY_USED'
  const live = uses.filter((u) => u.paymentId !== ctx.paymentId && countsTowardLimit(u, ctx.now)).length
  if (live >= code.maxUses) return 'USED_UP'
  return null
}

// ---------- staff editing ----------

/** Once a code has been used, only on/off, the end date and total uses may change, and never below uses so far. */
export function codeEditProblem(usedSoFar: number, change: { kindOrValueOrRolesChanged: boolean; maxUses: number }): string | null {
  if (usedSoFar > 0 && change.kindOrValueOrRolesChanged) return 'This code has been used, so only on/off, the end date and total uses can change.'
  if (change.maxUses < Math.max(1, usedSoFar)) return `Total uses can't be lower than ${Math.max(1, usedSoFar)} (uses so far).`
  return null
}

/** Describes a code's discount in plain words: "25% off", "$40 off", "Whole fee". */
export function discountWords(kind: DiscountKindValue, value: number): string {
  if (kind === 'FULL') return 'Whole fee'
  if (kind === 'PERCENT') return `${value}% off`
  return `${dollars(value)} off`
}

// ---------- refund rule (Pervis 2026-12-27: they pay only once approved) ----------

export const REFUND_RULE_LINE = "You only pay once you're approved, so the fee isn't refunded."
/** Staff hint: same rule; "Record a refund" stays for mistakes and double payments. */
export const STAFF_REFUND_LINE = `${REFUND_RULE_LINE} Record a refund only for a mistake or a double payment.`
/** Join: the price and the order, up front. */
export const COACH_ORDER_LINE = 'First: meet us (a call and two references), the Coach Ready course and a practice night. Then a background check, last. Once you pass it, you are approved and the fee is due.'
export const REFUND_RECORD_CONFIRM = 'This only records the refund. Send the money back yourself first.'
export const REFUND_DEACTIVATE_LINE = "If they're no longer coaching, deactivate their login."


// ---------- coach fee visibility ----------

/**
 * The coach sees the fee card (and staff see "Fee due") only while the coach is Ready (Pervis 2026-12-27: the fee
 * is due once approved), the fee is due (dueAt, set when first Ready) and still open. A coach who stops being
 * Ready before paying loses the card again (a NOT_CLEAR check always takes Ready away).
 */
export function coachFeeShowing(pay: { dueAfterJoin: boolean; status: string; dueAt: Date | null } | null, ready: boolean): boolean {
  return !!pay && pay.dueAfterJoin && pay.status === 'PENDING' && !!pay.dueAt && ready
}

/** Coach fee reminder: one, this many days after the fee became due. */
export const COACH_FEE_REMINDER_DAYS = 7

// ---------- end dates (America/Chicago, daylight time handled) ----------

export const CODE_TZ = 'America/Chicago'

/** Minutes the zone is ahead of UTC at this moment (Chicago: -360 in winter, -300 in summer). */
function zoneOffsetMinutes(at: Date, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(at)
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value)
  return (Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second')) - Math.floor(at.getTime() / 1000) * 1000) / 60000
}

/** "2027-03-31" -> 23:59:59 on March 31 in Chicago, as a Date. null for anything that isn't a real date. */
export function chicagoEndOfDay(ymd: string, tz = CODE_TZ): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim())
  if (!m) return null
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const wall = Date.UTC(y, mo - 1, d, 23, 59, 59)
  const check = new Date(wall)
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null
  // Two passes: the offset at the guessed moment, then at the corrected one (covers the daylight-time switch).
  let t = wall - zoneOffsetMinutes(new Date(wall), tz) * 60000
  t = wall - zoneOffsetMinutes(new Date(t), tz) * 60000
  return new Date(t)
}

/** The calendar date in Chicago, "YYYY-MM-DD" (fills the date box, so saving unchanged keeps the same day). */
export function chicagoYmd(at: Date, tz = CODE_TZ): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)
}
