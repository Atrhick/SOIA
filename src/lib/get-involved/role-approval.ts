/**
 * Release B: the parent approves the role and terms for a 17-and-under. Server only, NOT 'use server'
 * (nothing here is a public endpoint; the actions are in src/lib/actions/role-approval.ts and
 * journey-join.ts). Pure rules in role-approval-core.ts.
 */
import { GetInvolvedRole, Prisma } from '@prisma/client'
import prisma from '@/lib/prisma'
import { sendEmail } from '@/lib/email'
import { GetInvolvedRoleValue, isGetInvolvedRole, isPaidRole, journeyPosition, priceLabel, roleDefaultsWritten, roleHasLogin, stagePath, userRoleFor } from './core'
import { appUrl } from './emails'
import { ensureLiveTerms, getLiveTerms, getRoleConfig, prospectRoleConfig, termsById } from './roles'
import { termsNotReady } from './terms-check'
import { callsPathFor, notifyAdmins, userDisplayName } from './server'
import { extendJourneyLink, journeyFactsFor } from './journey'
import {
  ApprovalState, answerOutcome, approvalAllowsLogin, approvalBlockers, approvalState, firstWord, hashApprovalToken,
  looksLikeApprovalToken, needsRoleApproval, newLinkNonce, reminderDue, roleActivities, rowIsCurrent, sendPlan, tokenFromNonce, coachWaitLine, showCoachWaitLine } from './role-approval-core'
import { hostRoleDeclinedEmail, roleApprovalRequestEmail, teenRoleApprovedEmail, teenRoleDeclinedEmail } from './emails/role-approval'

/** Statuses where nothing more happens on the journey: no link is sent and no answer is taken. */
const CLOSED = new Set(['NOT_A_FIT', 'PAUSED', 'DONATION_HANDOFF', 'ACCOUNT_CREATED', 'AWAITING_PARENT_CONSENT', 'FORM_SUBMITTED', 'DISCOVERY_BOOKED'])

export const NEEDS_PARENT_ERROR = "We're waiting for your parent or guardian to say yes to your role. We'll make your login as soon as they do."

export const approvalUrl = (token: string) => appUrl(`/role-approval/${token}`)

const rowSelect = {
  id: true, role: true, roleChosenAt: true, termsId: true, termsVersion: true, linkNonce: true, tokenHash: true, requestedAt: true, lastSentAt: true,
  sendCount: true, reminder1SentAt: true, reminder2SentAt: true, approvedAt: true, signature: true, relationship: true, publicInvitePage: true, declinedAt: true,
} satisfies Prisma.ProspectRoleApprovalSelect

const prospectSelect = {
  id: true, firstName: true, lastName: true, email: true, ageRange: true, status: true, userId: true, parentName: true, parentEmail: true,
  journeyRole: true, journeyRoleChosenAt: true, journeyRoleChosenById: true, roleConfigSnapshot: true, journeyToken: true, emailOptOutAt: true,
  assessmentSubmittedAt: true, orientationWatchedAt: true, roleTermsAcceptedAt: true, payment: { select: { status: true } },
  roleApproval: { select: rowSelect },
} satisfies Prisma.ProspectSelect

type ApprovalProspect = Prisma.ProspectGetPayload<{ select: typeof prospectSelect }>

/** The host of the prospect's kept call, else whoever chose the role. */
async function hostFor(p: Pick<ApprovalProspect, 'id' | 'journeyRoleChosenById'>) {
  const call = await prisma.discoveryCall.findFirst({ where: { prospectId: p.id, status: 'KEPT', hostId: { not: null } }, orderBy: { startsAt: 'desc' }, select: { id: true, hostId: true } })
  const userId = call?.hostId ?? p.journeyRoleChosenById
  if (!userId) return null
  const name = await userDisplayName(userId)
  return name ? { userId, callId: call?.id ?? null, first: name.first, full: name.full, email: name.email, role: name.role } : null
}

/** Everything needed to decide and to show: role settings (live), terms (live), the row and its state. */
async function factsFor(p: ApprovalProspect, now = new Date()) {
  const role = isGetInvolvedRole(p.journeyRole) ? p.journeyRole : null
  const snapshot = role ? await prospectRoleConfig(p) : null
  const [live, saved, terms] = role
    ? await Promise.all([getRoleConfig(role), prisma.getInvolvedRoleConfig.findUnique({ where: { role: role as GetInvolvedRole }, select: { id: true } }), getLiveTerms(role)])
    : [null, null, null]
  const row = p.roleApproval
  const state: ApprovalState = terms ? approvalState(row, p, terms.version, now) : 'NONE'
  const blockers = live && terms
    // Approved built-in text counts as filled in (roleDefaultsWritten), and so do approved built-in terms: sending the
    // link saves them as a real version first (sendRoleApproval), so the parent always approves a real row.
    ? approvalBlockers({ roleLabel: live.label, settingsSaved: !!saved || roleDefaultsWritten(role!), whoFor: live.whoFor, orientationPoints: live.orientationPoints, terms: { saved: !!terms.id || !termsNotReady(terms.body), body: terms.body } })
    : []
  return { role, snapshot, live, terms, row, state, blockers }
}

async function loadProspect(prospectId: string) {
  return prisma.prospect.findUnique({ where: { id: prospectId }, select: prospectSelect })
}

// ---------- the gate ----------

/**
 * The server check before a login is made. `allowed` is true for anyone who doesn't need it
 * (18+, or already has a login). `publicInvitePage` is the parent's optional tick.
 */
export async function roleApprovalGate(prospectId: string): Promise<{ needed: false } | { needed: true; allowed: boolean; state: ApprovalState; publicInvitePage: boolean; parentFirst: string; blocked: boolean }> {
  const p = await loadProspect(prospectId)
  if (!p || !needsRoleApproval(p)) return { needed: false }
  const f = await factsFor(p)
  return {
    needed: true,
    allowed: approvalAllowsLogin(f.state),
    state: f.state,
    publicInvitePage: f.state === 'APPROVED' && !!f.row?.publicInvitePage,
    parentFirst: firstWord(p.parentName),
    blocked: f.blockers.length > 0,
  }
}

/** For the call record and the prospect record: plain, serialisable. */
export interface ApprovalSummary {
  needed: boolean
  state: ApprovalState
  parentFirst: string
  hasParentEmail: boolean
  sentAt: string | null
  sendCount: number
  approvedAt: string | null
  signature: string | null
  relationship: string | null
  publicInvitePage: boolean
  declinedAt: string | null
  blockers: string[]
  roleLabel: string | null
}

export async function approvalSummary(prospectId: string): Promise<ApprovalSummary | null> {
  const p = await loadProspect(prospectId)
  if (!p) return null
  const needed = needsRoleApproval(p) && !!p.journeyRole && isGetInvolvedRole(p.journeyRole) && roleHasLogin(p.journeyRole) && !CLOSED.has(p.status)
  const f = await factsFor(p)
  const cur = f.row && rowIsCurrent(f.row, p) ? f.row : null
  return {
    needed,
    state: f.state,
    parentFirst: firstWord(p.parentName),
    hasParentEmail: !!p.parentEmail,
    sentAt: cur?.lastSentAt.toISOString() ?? null,
    sendCount: cur?.sendCount ?? 0,
    approvedAt: cur?.approvedAt?.toISOString() ?? null,
    signature: cur?.approvedAt ? cur.signature : null,
    relationship: cur?.approvedAt ? cur.relationship : null,
    publicInvitePage: !!cur?.approvedAt && cur.publicInvitePage,
    declinedAt: cur?.declinedAt?.toISOString() ?? null,
    blockers: f.blockers,
    roleLabel: f.live?.label ?? null,
  }
}

// ---------- sending ----------

export type SendResult =
  | { ok: true; emailed: boolean; fresh: boolean }
  | { ok: false; error: string; code: 'NOT_NEEDED' | 'NO_EMAIL' | 'BLOCKED' | 'APPROVED' | 'DECLINED' | 'TOO_SOON'; blockers?: string[] }

/**
 * Email the parent the approval link: the same link while it still works for this role choice and
 * terms version, a fresh one otherwise. Refused while the role settings or terms still have
 * [placeholder] text (the blockers are returned for the host). Callers check who may ask.
 */
export async function sendRoleApproval(prospectId: string, opts: { byUserId: string | null; source: 'HOST' | 'TEEN'; askAgainAfterNo?: boolean }): Promise<SendResult> {
  const p = await loadProspect(prospectId)
  if (!p || !needsRoleApproval(p) || !p.journeyRole || !isGetInvolvedRole(p.journeyRole) || !roleHasLogin(p.journeyRole) || CLOSED.has(p.status) || !p.journeyRoleChosenAt) {
    return { ok: false, code: 'NOT_NEEDED', error: 'This person does not need a parent approval link right now.' }
  }
  if (!p.parentEmail) return { ok: false, code: 'NO_EMAIL', error: 'There is no parent email on file, so the link can\'t be sent.' }
  const now = new Date()
  let f = await factsFor(p, now)
  // Approved built-in terms with no row yet: save them as the next version, so the link is bound to a real row.
  if (!f.blockers.length && f.live && f.terms && !f.terms.id) {
    await prisma.$transaction((tx) => ensureLiveTerms(tx, p.journeyRole as GetInvolvedRoleValue))
    f = await factsFor(p, now)
  }
  if (f.blockers.length || !f.terms?.id || !f.live) return { ok: false, code: 'BLOCKED', error: 'The approval link can\'t be sent yet.', blockers: f.blockers }
  const plan = sendPlan(f.row, p, f.terms.version, now, { askAgainAfterNo: opts.askAgainAfterNo })
  if (!plan.ok) {
    const error = plan.reason === 'APPROVED' ? 'The parent has already said yes.' : plan.reason === 'DECLINED' ? 'The parent said no.' : 'A link was sent less than a minute ago. Please wait a moment.'
    return { ok: false, code: plan.reason, error }
  }

  let nonce: string
  if (plan.fresh) {
    nonce = newLinkNonce()
    const data = {
      role: p.journeyRole as GetInvolvedRole, roleChosenAt: p.journeyRoleChosenAt, termsId: f.terms.id, termsVersion: f.terms.version,
      linkNonce: nonce, tokenHash: hashApprovalToken(tokenFromNonce(nonce)), requestedAt: now, lastSentAt: now,
      reminder1SentAt: null, reminder2SentAt: null, approvedAt: null, signature: null, relationship: null, publicInvitePage: false, declinedAt: null,
    }
    await prisma.prospectRoleApproval.upsert({ where: { prospectId: p.id }, create: { prospectId: p.id, ...data }, update: { ...data, sendCount: { increment: 1 } } })
  } else {
    const row = f.row!
    // Guarded: only while the link is still the one we read (an answer or a fresh link meanwhile wins).
    const r = await prisma.prospectRoleApproval.updateMany({ where: { id: row.id, tokenHash: row.tokenHash, approvedAt: null, declinedAt: null }, data: { lastSentAt: now, sendCount: { increment: 1 } } })
    if (r.count !== 1) return { ok: false, code: 'TOO_SOON', error: 'This just changed. Please reload the page.' }
    nonce = row.linkNonce
  }

  const host = await hostFor(p)
  let emailed = false
  try {
    const m = roleApprovalRequestEmail({ parentFirst: firstWord(p.parentName), childFirst: p.firstName, roleLabel: f.live.label, hostName: host?.full ?? null, url: approvalUrl(tokenFromNonce(nonce)) })
    emailed = (await sendEmail({ to: p.parentEmail, ...m })).sent
  } catch (e) {
    console.error('[ROLE-APPROVAL] email failed', e)
  }
  await prisma.auditLog.create({
    data: { userId: opts.byUserId, action: 'ROLE_APPROVAL_SENT', entityType: 'Prospect', entityId: p.id, details: JSON.stringify({ source: opts.source, fresh: plan.fresh, termsVersion: f.terms.version, emailed, afterNo: !!opts.askAgainAfterNo }) },
  }).catch(() => {})
  return { ok: true, emailed, fresh: plan.fresh }
}

// ---------- the parent's page ----------

/** Who the parent can contact (emails come from noreply@, so "reply to our emails" is never promised). */
export type ApprovalContact = { name: string; email: string } | null

export type ApprovalPage =
  | { kind: 'INVALID'; host?: ApprovalContact }
  | { kind: 'EXPIRED' | 'DECLINED'; childFirst: string; host: ApprovalContact }
  | { kind: 'APPROVED'; childFirst: string; signature: string | null; host: ApprovalContact; coachWait: string | null }
  | {
      kind: 'OPEN'
      childFirst: string
      parentFirst: string
      relationship: 'Parent' | 'Legal guardian'
      roleLabel: string
      whoFor: string | null
      points: string[]
      activities: string[]
      price: string
      free: boolean
      terms: { version: number; body: string }
      host: { name: string; email: string } | null
      /** Coach path line for the thank-you screen (null when it doesn't apply). */
      coachWait: string | null
    }

const rowByToken = (token: string) => prisma.prospectRoleApproval.findUnique({ where: { tokenHash: hashApprovalToken(token) }, select: { ...rowSelect, prospectId: true } })

/**
 * Same rule as afterLoginExtras: the parent is added to group chats only through a PARENT login linked to
 * this child. An existing account of another kind, or a parent login already linked to another child, isn't.
 */
async function parentCanJoinChats(email: string | null): Promise<boolean> {
  const e = email?.trim().toLowerCase()
  if (!e) return false
  const u = await prisma.user.findFirst({ where: { email: { equals: e, mode: 'insensitive' } }, select: { role: true, parentOfAmbassador: { select: { id: true } } } })
  return !u || (u.role === 'PARENT' && !u.parentOfAmbassador)
}

/** Read-only: opening the link (or an email scanner fetching it) changes nothing. */
export async function loadApprovalPage(token: string, now = new Date()): Promise<ApprovalPage> {
  if (!looksLikeApprovalToken(token)) return { kind: 'INVALID' }
  const row = await rowByToken(token)
  if (!row) return { kind: 'INVALID' }
  const p = await loadProspect(row.prospectId)
  if (!p) return { kind: 'INVALID' }
  const outcome = answerOutcome(row, p, now)
  const host = await hostFor(p)
  const contact: ApprovalContact = host ? { name: host.full, email: host.email } : null
  const coachWait = showCoachWaitLine({ role: row.role, userId: p.userId, parentEmail: p.parentEmail }) ? coachWaitLine(p.firstName) : null
  if (outcome === 'ALREADY_APPROVED') return { kind: 'APPROVED', childFirst: p.firstName, signature: row.signature, host: contact, coachWait }
  if (outcome === 'ALREADY_DECLINED') return { kind: 'DECLINED', childFirst: p.firstName, host: contact }
  if (outcome === 'EXPIRED') return { kind: 'EXPIRED', childFirst: p.firstName, host: contact }
  if (outcome !== 'OK' || CLOSED.has(p.status)) return { kind: 'INVALID', host: contact }
  const f = await factsFor(p, now)
  // Terms changed since this link was sent, or settings went back to placeholders: never show or accept them.
  if (!f.live || !f.terms || f.terms.version !== row.termsVersion || f.blockers.length) return { kind: 'INVALID', host: contact }
  const terms = await termsById(row.termsId)
  if (!terms) return { kind: 'INVALID', host: contact }
  const snap = f.snapshot ?? f.live
  return {
    kind: 'OPEN',
    childFirst: p.firstName,
    parentFirst: firstWord(p.parentName),
    relationship: p.roleApproval?.relationship === 'Legal guardian' ? 'Legal guardian' : 'Parent',
    roleLabel: f.live.label,
    whoFor: f.live.whoFor,
    points: f.live.orientationPoints.filter(Boolean),
    activities: roleActivities(userRoleFor(f.live.role), p.firstName, { parentInChats: await parentCanJoinChats(p.parentEmail) }),
    price: priceLabel(snap),
    free: !isPaidRole(snap),
    terms: { version: terms.version, body: terms.body },
    host: contact,
    coachWait,
  }
}

/** The parent's yes, from the page's button only. Safe to click twice. */
export async function recordApproval(token: string, input: { signature: string; relationship: string; publicInvitePage: boolean }): Promise<{ ok: true } | { ok: false; error: string }> {
  const INVALID = 'This link is no longer valid. Please ask for a new one.'
  if (!looksLikeApprovalToken(token)) return { ok: false, error: INVALID }
  const row = await rowByToken(token)
  const p = row ? await loadProspect(row.prospectId) : null
  const now = new Date()
  const outcome = answerOutcome(row, p, now)
  if (outcome === 'ALREADY_APPROVED') return { ok: true }
  if (outcome === 'EXPIRED') return { ok: false, error: 'This link has expired. Please ask for a new one.' }
  if (outcome !== 'OK' || !row || !p || CLOSED.has(p.status)) return { ok: false, error: INVALID }
  const f = await factsFor(p, now)
  // Never accept terms that changed since the page was sent, or that still have [placeholder] text.
  if (!f.terms || f.terms.version !== row.termsVersion || f.blockers.length) return { ok: false, error: 'The terms have changed. Please ask for a new link.' }

  const r = await prisma.prospectRoleApproval.updateMany({
    where: { id: row.id, tokenHash: row.tokenHash, approvedAt: null, declinedAt: null, roleChosenAt: row.roleChosenAt },
    data: { approvedAt: now, signature: input.signature, relationship: input.relationship, publicInvitePage: input.publicInvitePage },
  })
  if (r.count !== 1) {
    const again = await prisma.prospectRoleApproval.findUnique({ where: { id: row.id }, select: { approvedAt: true } })
    return again?.approvedAt ? { ok: true } : { ok: false, error: INVALID }
  }
  await prisma.auditLog.create({
    data: { userId: null, action: 'ROLE_APPROVAL_GIVEN', entityType: 'Prospect', entityId: p.id, details: JSON.stringify({ signature: input.signature, relationship: input.relationship, role: row.role, termsVersion: row.termsVersion, publicInvitePage: input.publicInvitePage, at: now.toISOString() }) },
  }).catch(() => {})

  // Tell the young person, with a working link to the step they are on.
  try {
    const token2 = await extendJourneyLink(prisma, p.id)
    const pos = journeyPosition(journeyFactsFor(p, f.snapshot))
    const path = stagePath(pos.stage, token2) ?? `/journey/${token2}/join`
    if (!p.emailOptOutAt) await sendEmail({ to: p.email, ...teenRoleApprovedEmail({ firstName: p.firstName, parentFirst: firstWord(p.parentName), url: appUrl(path) }) })
  } catch (e) {
    console.error('[ROLE-APPROVAL] teen email failed', e)
  }
  return { ok: true }
}

/** The parent's no. Tells the host and admins, tells the young person kindly, deletes nothing. */
export async function recordDecline(token: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const INVALID = 'This link is no longer valid.'
  if (!looksLikeApprovalToken(token)) return { ok: false, error: INVALID }
  const row = await rowByToken(token)
  const p = row ? await loadProspect(row.prospectId) : null
  const now = new Date()
  const outcome = answerOutcome(row, p, now)
  if (outcome === 'ALREADY_DECLINED') return { ok: true }
  if (outcome === 'ALREADY_APPROVED') {
    const host = p ? await hostFor(p) : null
    return { ok: false, error: host ? `You have already said yes. If you have changed your mind, please contact ${host.full} at ${host.email}.` : 'You have already said yes. If you have changed your mind, please contact the person who ran the call.' }
  }
  if (outcome === 'EXPIRED') return { ok: false, error: 'This link has expired.' }
  if (outcome !== 'OK' || !row || !p) return { ok: false, error: INVALID }
  const r = await prisma.prospectRoleApproval.updateMany({ where: { id: row.id, tokenHash: row.tokenHash, approvedAt: null, declinedAt: null }, data: { declinedAt: now } })
  if (r.count !== 1) {
    const again = await prisma.prospectRoleApproval.findUnique({ where: { id: row.id }, select: { declinedAt: true } })
    return again?.declinedAt ? { ok: true } : { ok: false, error: INVALID }
  }
  await prisma.auditLog.create({ data: { userId: null, action: 'ROLE_APPROVAL_DECLINED', entityType: 'Prospect', entityId: p.id, details: JSON.stringify({ role: row.role, at: now.toISOString() }) } }).catch(() => {})

  const label = (isGetInvolvedRole(row.role) ? (await getRoleConfig(row.role)).label : 'chosen')
  const host = await hostFor(p)
  try {
    await notifyAdmins(`${p.firstName}'s parent said no to the role`, `${p.firstName}'s parent or guardian said no to the ${label} role. No login will be made. Nothing has been deleted.`, p.id)
    if (host && host.role !== 'ADMIN') {
      await prisma.adminNotification.create({ data: { userId: host.userId, type: 'PROSPECT_STATUS_CHANGED', title: `${p.firstName}'s parent said no to the role`, message: `No login will be made. Nothing has been deleted.`, entityType: 'Prospect', entityId: p.id, actionUrl: host.callId ? `${callsPathFor(host.role)}/${host.callId}` : callsPathFor(host.role) } })
    }
    if (host) await sendEmail({ to: host.email, ...hostRoleDeclinedEmail({ hostFirst: host.first, childFirst: p.firstName, roleLabel: label, recordUrl: appUrl(host.callId ? `${callsPathFor(host.role)}/${host.callId}` : callsPathFor(host.role)) }) })
    await sendEmail({ to: p.email, ...teenRoleDeclinedEmail({ firstName: p.firstName, hostName: host?.full ?? null }) })
  } catch (e) {
    console.error('[ROLE-APPROVAL] decline notices failed', e)
  }
  return { ok: true }
}

// ---------- reminders (cron) ----------

/** Day 2 and day 7 reminders to the parent, same link. Each claimed with a conditional update before sending. */
export async function runRoleApprovalReminders(now = new Date()): Promise<number> {
  const DAY = 86400_000
  const rows = await prisma.prospectRoleApproval.findMany({
    where: {
      approvedAt: null, declinedAt: null,
      requestedAt: { lte: new Date(now.getTime() - 2 * DAY), gt: new Date(now.getTime() - 14 * DAY) },
      OR: [{ reminder1SentAt: null }, { reminder2SentAt: null }],
      prospect: { userId: null, ageRange: 'UNDER_18' },
    },
    select: { ...rowSelect, prospectId: true },
    take: 200,
  })
  let sent = 0
  for (const row of rows) {
    const which = reminderDue(row, now)
    if (!which) continue
    const p = await loadProspect(row.prospectId)
    // "Stop emails about this" (emailOptOutAt) stops the automatic reminders too; Send again still works.
    if (!p || !p.parentEmail || p.emailOptOutAt || CLOSED.has(p.status) || !rowIsCurrent(row, p)) continue
    const f = await factsFor(p, now)
    if (f.blockers.length || !f.live || f.terms?.version !== row.termsVersion) continue
    const claim = await prisma.prospectRoleApproval.updateMany({
      where: { id: row.id, approvedAt: null, declinedAt: null, ...(which === 2 ? { reminder2SentAt: null } : { reminder1SentAt: null }) },
      data: which === 2 ? { reminder2SentAt: now, reminder1SentAt: row.reminder1SentAt ?? now } : { reminder1SentAt: now },
    })
    if (claim.count === 0) continue
    const host = await hostFor(p)
    try {
      await sendEmail({ to: p.parentEmail, ...roleApprovalRequestEmail({ parentFirst: firstWord(p.parentName), childFirst: p.firstName, roleLabel: f.live.label, hostName: host?.full ?? null, url: approvalUrl(tokenFromNonce(row.linkNonce)), reminder: which }) })
      sent++
    } catch (e) {
      console.error('[ROLE-APPROVAL] reminder failed', e)
    }
  }
  return sent
}
