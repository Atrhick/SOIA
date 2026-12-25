/**
 * Parent consent for under-18 ambassadors made with the admin "Create ambassador" form (2026-12-25).
 * Pure rules, tested in core.test.ts. The parent confirms on /parent-consent/[token]; until then the
 * young person can't sign in. Accounts made before this (no AmbassadorParentConsent row) are untouched.
 */
import crypto from 'crypto'
import { LINK_VALID_DAYS } from '@/lib/get-involved/core'

/** Same life as the Get Involved consent link. */
export const CONSENT_LINK_DAYS = LINK_VALID_DAYS
/** "Send again": at most this many in RESEND_WINDOW_MS per ambassador, and not twice within a minute. */
export const RESEND_MAX = 3
export const RESEND_WINDOW_MS = 60 * 60_000
export const RESEND_GAP_MS = 60_000

export interface ConsentRow {
  tokenHash: string | null
  requestedAt: Date
  givenAt: Date | null
  declinedAt: Date | null
}

export type ConsentState = 'WAITING' | 'EXPIRED' | 'GIVEN' | 'DECLINED'

export const newConsentToken = () => crypto.randomBytes(32).toString('hex')
export const hashConsentToken = (token: string) => crypto.createHash('sha256').update(String(token)).digest('hex')
/** A well-formed link token: 64 hex characters. Anything else is never looked up. */
export const looksLikeToken = (token: unknown): token is string => typeof token === 'string' && /^[0-9a-f]{64}$/.test(token)

export function linkExpired(row: Pick<ConsentRow, 'requestedAt'>, now: Date): boolean {
  return now.getTime() - row.requestedAt.getTime() > CONSENT_LINK_DAYS * 86400_000
}

export function consentState(row: ConsentRow, now: Date): ConsentState {
  if (row.givenAt) return 'GIVEN'
  if (row.declinedAt) return 'DECLINED'
  return linkExpired(row, now) ? 'EXPIRED' : 'WAITING'
}

/**
 * The sign-in check. No row = an account from before this change (or 18+, or Get Involved): never blocked.
 * A row without givenAt blocks, whatever the user's status says, so re-activating the login or resetting
 * the password can't get round it.
 */
export function consentBlocksSignIn(row: Pick<ConsentRow, 'givenAt'> | null | undefined): boolean {
  return !!row && !row.givenAt
}

/** What the parent's button may do with this link right now. */
export function confirmOutcome(row: ConsentRow | null, now: Date): 'OK' | 'ALREADY_GIVEN' | 'INVALID' | 'EXPIRED' {
  if (!row) return 'INVALID'
  if (row.givenAt) return 'ALREADY_GIVEN'
  if (row.declinedAt) return 'INVALID'
  if (linkExpired(row, now)) return 'EXPIRED'
  return 'OK'
}

export function declineOutcome(row: ConsentRow | null, now: Date): 'OK' | 'ALREADY_DECLINED' | 'ALREADY_GIVEN' | 'INVALID' | 'EXPIRED' {
  if (!row) return 'INVALID'
  if (row.givenAt) return 'ALREADY_GIVEN'
  if (row.declinedAt) return 'ALREADY_DECLINED'
  if (linkExpired(row, now)) return 'EXPIRED'
  return 'OK'
}

/** An admin may send a new link until the parent has said yes (also after a no or an expired link). */
export function canResend(row: Pick<ConsentRow, 'givenAt' | 'requestedAt'>, now: Date): { ok: true } | { ok: false; reason: string } {
  if (row.givenAt) return { ok: false, reason: 'The parent has already said yes.' }
  if (now.getTime() - row.requestedAt.getTime() < RESEND_GAP_MS) return { ok: false, reason: 'A link was sent less than a minute ago. Please wait a moment.' }
  return { ok: true }
}

/**
 * The admin's words for the ambassador row. `lastNoAt` = when the parent last said no (from the audit log):
 * after "Send again" the row keeps showing it until the parent answers the new link.
 */
export function consentLabel(row: ConsentRow, now: Date, fmt: (d: Date) => string, lastNoAt: Date | null = null): string {
  const state = consentState(row, now)
  if (state === 'GIVEN') return `Parent said yes on ${fmt(row.givenAt as Date)}`
  if (state === 'DECLINED') return `Parent said no on ${fmt(row.declinedAt as Date)}`
  const askedAgain = lastNoAt && row.requestedAt > lastNoAt ? `Asked again on ${fmt(row.requestedAt)}, said no on ${fmt(lastNoAt)}` : null
  if (state === 'EXPIRED') return askedAgain ? `${askedAgain} · link expired` : 'Parent link expired'
  return askedAgain ?? 'Waiting for parent'
}

/** Approving needs the parent's yes, but only for accounts with a consent request (everyone else unchanged). */
export function approvalBlocked(row: Pick<ConsentRow, 'givenAt' | 'declinedAt'> | null | undefined, firstName: string): string | null {
  if (!row || row.givenAt) return null
  return row.declinedAt
    ? `${firstName}'s parent said no, so ${firstName} can't be approved. If the parent changes their mind, use "Send again".`
    : `${firstName}'s parent hasn't confirmed by email yet, so ${firstName} can't be approved until they say yes.`
}

export const RELATIONSHIPS = ['Parent', 'Legal guardian'] as const
