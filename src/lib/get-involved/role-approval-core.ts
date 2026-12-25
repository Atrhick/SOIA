/**
 * Release B: the parent approves the role and terms for a 17-and-under. Pure rules, tested in
 * role-approval-core.test.ts. Server code is in role-approval.ts; the parent's page is /role-approval/[token].
 *
 * One ProspectRoleApproval row per prospect, bound to the current role choice (role + roleChosenAt) and
 * the terms version the parent read. No login is made for a 17-and-under without a current approval.
 */
import crypto from 'crypto'
import { LINK_VALID_DAYS } from './core'

export const APPROVAL_LINK_DAYS = LINK_VALID_DAYS
/** Reminders to the parent, counted from when the link was issued. */
export const REMINDER_DAYS = [2, 7] as const
/** "Send again": not twice within a minute (plus per-prospect rate limits in the actions). */
export const RESEND_GAP_MS = 60_000
export const RELATIONSHIPS = ['Parent', 'Legal guardian'] as const
/** Shown where the invite tools would be, for a 17-and-under whose public invite page is off. */
export const INVITE_PAGE_OFF = "Your invite page is turned off, so there's no invite link to share. Your parent or guardian decided this when they said yes to your role. If they'd like it turned on, they can ask our team."

const DAY = 86400_000

// ---------- link token ----------

function secret(): string {
  const s = process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET || ''
  if (!s && process.env.NODE_ENV === 'production') throw new Error('NEXTAUTH_SECRET is not set')
  return s || 'dev-only-role-approval-secret'
}
export const newLinkNonce = () => crypto.randomBytes(24).toString('hex')
/** The emailed token: HMAC of the stored nonce, so a reminder can repeat the same link without storing it. */
export const tokenFromNonce = (nonce: string) => crypto.createHmac('sha256', secret()).update(`role-approval:v1:${nonce}`).digest('hex')
export const hashApprovalToken = (token: string) => crypto.createHash('sha256').update(String(token)).digest('hex')
/** A well-formed link token: 64 hex characters. Anything else is never looked up. */
export const looksLikeApprovalToken = (token: unknown): token is string => typeof token === 'string' && /^[0-9a-f]{64}$/.test(token)

// ---------- who needs it ----------

/** A 17-and-under without a login needs the parent's approval before the login is made. Existing logins are unchanged. */
export function needsRoleApproval(p: { ageRange: string | null; userId: string | null }): boolean {
  return p.ageRange === 'UNDER_18' && !p.userId
}

// ---------- state ----------

export interface ApprovalRow {
  role: string
  roleChosenAt: Date
  termsVersion: number
  requestedAt: Date
  lastSentAt: Date
  approvedAt: Date | null
  declinedAt: Date | null
}

export type ApprovalState =
  /** Never sent for the current role choice. */
  | 'NONE'
  | 'WAITING'
  | 'EXPIRED'
  | 'APPROVED'
  | 'DECLINED'
  /** Approved, but the role's terms have a newer version since: the parent has to approve the new one. */
  | 'TERMS_CHANGED'

/** True when the row belongs to the prospect's current role choice (a new role choice starts over). */
export function rowIsCurrent(row: Pick<ApprovalRow, 'role' | 'roleChosenAt'> | null | undefined, p: { journeyRole: string | null; journeyRoleChosenAt: Date | null }): boolean {
  return !!row && !!p.journeyRole && !!p.journeyRoleChosenAt && row.role === p.journeyRole && row.roleChosenAt.getTime() === p.journeyRoleChosenAt.getTime()
}

export function linkExpired(row: Pick<ApprovalRow, 'requestedAt'>, now: Date): boolean {
  return now.getTime() - row.requestedAt.getTime() > APPROVAL_LINK_DAYS * DAY
}

export function approvalState(
  row: ApprovalRow | null | undefined,
  p: { journeyRole: string | null; journeyRoleChosenAt: Date | null },
  liveTermsVersion: number,
  now: Date,
): ApprovalState {
  if (!row || !rowIsCurrent(row, p)) return 'NONE'
  if (row.approvedAt) return row.termsVersion === liveTermsVersion ? 'APPROVED' : 'TERMS_CHANGED'
  if (row.declinedAt) return 'DECLINED'
  // QA round 1: a link sent for older terms is dead (the parent page refuses it), so say so instead of "waiting".
  if (row.termsVersion !== liveTermsVersion) return 'TERMS_CHANGED'
  return linkExpired(row, now) ? 'EXPIRED' : 'WAITING'
}

/** The server check before any login is made for a 17-and-under. */
export function approvalAllowsLogin(state: ApprovalState): boolean {
  return state === 'APPROVED'
}

/** What the parent's buttons may do with this link right now. Opening the page never changes anything. */
export function answerOutcome(
  row: ApprovalRow | null | undefined,
  p: { journeyRole: string | null; journeyRoleChosenAt: Date | null; userId: string | null } | null,
  now: Date,
): 'OK' | 'ALREADY_APPROVED' | 'ALREADY_DECLINED' | 'INVALID' | 'EXPIRED' {
  if (!row || !p || !rowIsCurrent(row, p) || p.userId) return row?.approvedAt && p && rowIsCurrent(row, p) ? 'ALREADY_APPROVED' : 'INVALID'
  if (row.approvedAt) return 'ALREADY_APPROVED'
  if (row.declinedAt) return 'ALREADY_DECLINED'
  if (linkExpired(row, now)) return 'EXPIRED'
  return 'OK'
}

/**
 * Sending (first time or again). Same link while it still works for this role choice and terms
 * version; a fresh link otherwise (new role, new terms, expired, or asking again after a no).
 */
export function sendPlan(
  row: ApprovalRow | null | undefined,
  p: { journeyRole: string | null; journeyRoleChosenAt: Date | null },
  liveTermsVersion: number,
  now: Date,
  opts: { askAgainAfterNo?: boolean } = {},
): { ok: true; fresh: boolean } | { ok: false; reason: 'APPROVED' | 'DECLINED' | 'TOO_SOON' } {
  const state = approvalState(row, p, liveTermsVersion, now)
  if (state === 'APPROVED') return { ok: false, reason: 'APPROVED' }
  if (state === 'DECLINED' && !opts.askAgainAfterNo) return { ok: false, reason: 'DECLINED' }
  if (row && rowIsCurrent(row, p) && now.getTime() - row.lastSentAt.getTime() < RESEND_GAP_MS) return { ok: false, reason: 'TOO_SOON' }
  const reuse = state === 'WAITING' && !!row && row.termsVersion === liveTermsVersion
  return { ok: true, fresh: !reuse }
}

/** Which reminder (1 = day 2, 2 = day 7) is due now, if any. Only while the link is open and unanswered. */
export function reminderDue(row: ApprovalRow & { reminder1SentAt: Date | null; reminder2SentAt: Date | null }, now: Date): 1 | 2 | null {
  if (row.approvedAt || row.declinedAt || linkExpired(row, now)) return null
  const age = now.getTime() - row.requestedAt.getTime()
  if (!row.reminder2SentAt && age >= REMINDER_DAYS[1] * DAY) return 2
  if (!row.reminder1SentAt && !row.reminder2SentAt && age >= REMINDER_DAYS[0] * DAY) return 1
  return null
}

// ---------- what may be sent ----------

/** Text an admin still has to write: "[Who the ambassador role is for]", "[Youth ambassador terms: ... To be written.]". */
export function hasPlaceholder(text: string | null | undefined): boolean {
  return /\[[^\]\n]{2,}\]/.test(String(text ?? ''))
}

/**
 * Why the approval link can't go out yet (empty = it can). Shown to the host instead of emailing the
 * parent: we never send or accept terms or a role description that still has [placeholder] text.
 */
export function approvalBlockers(input: {
  roleLabel: string
  settingsSaved: boolean
  whoFor: string | null
  orientationPoints: string[]
  terms: { saved: boolean; body: string }
}): string[] {
  const out: string[] = []
  const r = input.roleLabel
  if (!input.settingsSaved) out.push(`Role Settings for ${r} have never been saved. An admin needs to fill them in and save them.`)
  else {
    if (!String(input.whoFor ?? '').trim()) out.push(`"Who it's for" is empty in Role Settings for ${r}.`)
    else if (hasPlaceholder(input.whoFor)) out.push(`"Who it's for" in Role Settings for ${r} still has [placeholder] text.`)
    if (input.orientationPoints.some(hasPlaceholder)) out.push(`The orientation points in Role Settings for ${r} still have [placeholder] text.`)
  }
  if (!input.terms.saved) out.push(`The ${r} terms have never been saved. An admin needs to write them in Role Settings.`)
  else if (hasPlaceholder(input.terms.body)) out.push(`The ${r} terms still have [placeholder] text. An admin needs to finish them in Role Settings.`)
  return out
}

// ---------- what the parent reads ----------

/**
 * What the young person would do, for the parent's page. Only things the app really does for that
 * login type (ambassador: coach, groups and chats with the parent added, business idea, inviting people
 * they know; public posts are adults only). Other roles show only their Role Settings text.
 */
/**
 * parentInChats: whether this parent email can get the linked parent login that puts them in the group
 * chats (after-login.ts). False when the address already has another kind of account, or a parent login
 * already linked to another child (one child per parent login today), so the page must not promise it.
 */
export function roleActivities(userRole: string | null, childFirst: string, opts: { parentInChats?: boolean } = {}): string[] {
  if (userRole !== 'AMBASSADOR') return []
  const chats = opts.parentInChats !== false
    ? `${childFirst} joins group meetings and a group chat with their coach and other ambassadors. As their parent, you are added to their group chats too.`
    : `${childFirst} joins group meetings and a group chat with their coach and other ambassadors. We can't add this email address to the group chat automatically, so please ask their coach how you can follow along.`
  return [
    `${childFirst} is matched with a NowTransformed coach, who guides them.`,
    chats,
    `${childFirst} works on a business idea with their coach.`,
    `${childFirst} can invite people they know with their own link, but only if you turn on their invite page below. Public posts and messages to people they haven't met are for adults only, so we won't ask ${childFirst} to do that.`,
  ]
}

/**
 * One line for the admin prospect record (QA round 1): where the parent's approval stands. Null when
 * there is nothing to show (not needed and never asked). Dates are already formatted by the caller.
 */
export function approvalStatusLine(s: {
  needed: boolean; state: ApprovalState; parentFirst: string; hasParentEmail: boolean; sentAt: string | null
  approvedAt: string | null; signature: string | null; relationship: string | null; publicInvitePage: boolean; declinedAt: string | null; blockers: string[]
}, fmt: (iso: string) => string): { text: string; tone: 'ok' | 'wait' | 'no' } | null {
  const who = s.parentFirst || 'The parent'
  if (s.state === 'APPROVED' && s.approvedAt) {
    return { tone: 'ok', text: `Role approved by ${s.signature ?? who}${s.relationship ? ` (${s.relationship})` : ''} on ${fmt(s.approvedAt)} · public invite page ${s.publicInvitePage ? 'on' : 'off'}` }
  }
  if (s.state === 'DECLINED' && s.declinedAt) return { tone: 'no', text: `${who} said no to the role on ${fmt(s.declinedAt)}. No login will be made. The host can ask again from the call record.` }
  if (!s.needed) return null
  if (!s.hasParentEmail) return { tone: 'no', text: 'Role approval can\'t be sent: there is no parent email on file.' }
  if (s.blockers.length) return { tone: 'wait', text: 'Role approval can\'t be sent until Role Settings are finished.' }
  if (s.state === 'WAITING' && s.sentAt) return { tone: 'wait', text: `Waiting for ${who} to approve the role (link sent ${fmt(s.sentAt)}).` }
  if (s.state === 'EXPIRED') return { tone: 'wait', text: `${who}'s approval link expired. Send a new one from the call record.` }
  if (s.state === 'TERMS_CHANGED') return { tone: 'wait', text: `The terms changed since ${who} was asked. Send a new link from the call record.` }
  return { tone: 'wait', text: `${who} hasn't been asked to approve the role yet. Send the link from the call record.` }
}

/** "Hi Sam" when we know the parent's first name. */
export const firstWord = (name: string | null | undefined) => String(name ?? '').trim().split(/\s+/)[0] || ''

/**
 * Coach path: the line on the parent's "Thank you. You said yes." screen about waiting for a coach.
 * Only for the Youth ambassador role (Volunteers have no coach), only while the child has no login (after
 * that it is out of date), and only with a parent email on file: the "login ready" email copies the parent
 * on every route (straight away, placed by an admin, after payment), because Join always saves a password,
 * and completeJourney copies parentEmail for 17 and under.
 */
export function showCoachWaitLine(p: { role: string | null; userId: string | null; parentEmail: string | null }): boolean {
  return p.role === 'YOUTH_AMBASSADOR' && !p.userId && !!p.parentEmail?.trim()
}
export function coachWaitLine(childFirst: string): string {
  return `Every youth ambassador is placed with a coach. If ${childFirst} has to wait for one, we'll email them as soon as their login is ready, and copy you.`
}
