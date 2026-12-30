'use server'

/**
 * Get Involved: the Join step (/journey/[token]/join). Accept the role's terms, choose a password,
 * then either create the login at once (free roles) or open a payment (paid roles). Plus the admin
 * "payment received" action that finishes a paid prospect's journey.
 *
 * Every export here is a public endpoint. Token actions validate the token, the link's 14 days and
 * the step predicate, are rate limited, Zod-validate input and never reveal whether an email exists.
 * The admin action requires ADMIN and is blocked while impersonating.
 */
import { z } from 'zod'
import { revalidatePath } from 'next/cache'
import prisma from '@/lib/prisma'
import { auth } from '@/lib/auth'
import { sendEmail } from '@/lib/email'
import {
  billingLabel, canAcceptTerms, canCreateLogin, canPay, defaultTermsBody, formatDollars, paysAtJoin, priceLabel, roleHasLogin, termsStillMatch,
} from '@/lib/get-involved/core'
import { openCoachFee, settleCoachFee } from '@/lib/coach-fee/server'
import { endHoldOnCancel, GIVEN_BY_TEAM, prepareCheckout, removeCode, typedCode } from '@/lib/discounts/server'
import { termsNotReady, TERMS_NOT_READY } from '@/lib/get-involved/terms-ready'
import { paymentArrangedEmail } from '@/lib/get-involved/emails/account'
import { clientIp, emailInviter, isStatusConflict, notifyAdmins, rateLimited } from '@/lib/get-involved/server'
import { ensureLiveTerms, getLiveTerms, prospectRoleConfig } from '@/lib/get-involved/roles'
import { extendJourneyLink, journeyLink, journeyLinkUsable, prospectForJourney } from '@/lib/get-involved/journey'
import { completeJourney, hashJourneyPassword } from '@/lib/get-involved/login'
import { NEEDS_PARENT_ERROR, roleApprovalGate, sendRoleApproval } from '@/lib/get-involved/role-approval'
import { markJourneyPaid, openJourneyPayment } from '@/lib/get-involved/payment'
import { afterLoginExtras } from '@/lib/get-involved/after-login'
import { CheckoutError, getPaymentProvider, onlinePaymentAvailableFor } from '@/lib/payments'
import { newClientRequestId } from '@/lib/payments/invo'

export type JoinResult =
  | { ok: true; next: 'welcome' | 'payment' | 'coach' | 'parent' }
  | { ok: false; error: string; fieldErrors?: { accept?: string; password?: string } }

const GENERIC = 'This link is no longer valid. Please ask for a new one below.'
export type CodeResult = { ok: true } | { ok: false; error: string }
const TERMS_CHANGED = 'TERMS_CHANGED'
const TERMS_UPDATED = 'The terms were updated while you were reading. Please reload the page and read the new version.'

// Same rule as src/lib/actions/password-reset.ts
const passwordSchema = z.string()
  .min(8, 'Password must be at least 8 characters')
  .max(200, 'Password is too long')
  .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
  .regex(/[a-z]/, 'Password must contain at least one lowercase letter')
  .regex(/[0-9]/, 'Password must contain at least one number')

const tokenSchema = z.string().min(16).max(100)

const acceptSchema = z.object({
  accept: z.boolean(),
  password: z.string().max(200),
  termsVersion: z.number().int().min(0).max(100000),
})

function limited(token: string, ip: string) {
  return rateLimited(`join:${ip}`, 20, 15 * 60_000) || rateLimited(`join-t:${token}`, 8, 15 * 60_000)
}

/**
 * Accept the role's live terms and choose a password.
 * Free roles: the login is created straight away (completeJourney). Paid roles: the password is kept
 * as pendingPasswordHash and a PENDING payment is opened: INVO when online payment is on for the
 * role's billing (ONE_TIME only; the Join page then shows the Pay button), otherwise MANUAL and staff
 * are told to arrange payment.
 */
export async function acceptTermsAndJoin(token: string, input: unknown): Promise<JoinResult> {
  const t = tokenSchema.safeParse(token)
  if (!t.success) return { ok: false, error: GENERIC }
  if (limited(t.data, await clientIp())) return { ok: false, error: 'Too many attempts. Please wait a few minutes and try again.' }
  const parsed = acceptSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: 'Please check the form and try again.' }

  const p = await prospectForJourney(t.data)
  if (!p || !journeyLinkUsable(p)) return { ok: false, error: GENERIC }
  const cfg = await prospectRoleConfig(p)
  if (!cfg || !roleHasLogin(cfg.role)) return { ok: false, error: 'This step is not open for your role.' }
  if (!canAcceptTerms(p.status) || p.roleTermsAcceptedAt) {
    return { ok: false, error: p.roleTermsAcceptedAt ? 'You have already accepted the terms. Please reload the page.' : 'This step is not open yet. Please reload the page.' }
  }
  // Release B: a 17-and-under accepts the terms only after their parent has approved the role.
  const gate = await roleApprovalGate(p.id)
  if (gate.needed && !gate.allowed) return { ok: false, error: NEEDS_PARENT_ERROR }

  const fieldErrors: { accept?: string; password?: string } = {}
  if (!parsed.data.accept) fieldErrors.accept = `Please tick the box to accept the ${cfg.label} terms.`
  const pw = passwordSchema.safeParse(parsed.data.password)
  if (!pw.success) fieldErrors.password = pw.error.issues[0]?.message ?? 'Please choose a stronger password.'
  if (fieldErrors.accept || fieldErrors.password) return { ok: false, error: 'Please fix the highlighted fields.', fieldErrors }

  const live = await getLiveTerms(cfg.role)
  // Terms still in [placeholder] text can't be accepted, for any role (the page says so too).
  if (termsNotReady(live.body)) return { ok: false, error: TERMS_NOT_READY }
  if (live.version !== parsed.data.termsVersion) return { ok: false, error: TERMS_UPDATED }

  const paid = paysAtJoin(cfg)
  const passwordHash = await hashJourneyPassword(pw.data!)
  const online = paid && onlinePaymentAvailableFor(cfg.billing)

  let termsVersion = live.version
  let accepted: boolean
  try {
    accepted = await prisma.$transaction(async (tx) => {
      const terms = await ensureLiveTerms(tx, cfg.role)
      // Checked again here, after the password hash: the prospect is only ever bound to the text they read.
      if (!termsStillMatch(parsed.data.termsVersion, terms, defaultTermsBody(cfg.role), !live.id)) throw new Error(TERMS_CHANGED)
      termsVersion = terms.version
      // Conditional write: a double submit or a second tab can only accept once. The chosen password is
      // kept for every role, so it still works if the login has to wait (paid roles, or an ambassador
      // who needs a coach matched first). It is cleared when the login is made.
      const r = await tx.prospect.updateMany({
        where: { id: p.id, status: 'ORIENTATION_COMPLETED', roleTermsAcceptedAt: null, userId: null },
        data: { roleTermsAcceptedAt: new Date(), acceptedTermsId: terms.id, pendingPasswordHash: passwordHash },
      })
      if (r.count !== 1) return false
      // Coach roles with a one-time fee: the login comes now, the fee once approved (Ready).
      await openCoachFee(tx, p.id, cfg)
      if (paid) {
        await openJourneyPayment(tx, p.id, cfg, online ? 'INVO' : 'MANUAL', null)
        // Same token: the prospect is on this page now and the email below links back to it.
        await extendJourneyLink(tx, p.id)
      }
      return true
    })
  } catch (e) {
    if (e instanceof Error && e.message === TERMS_CHANGED) return { ok: false, error: TERMS_UPDATED }
    if (isStatusConflict(e)) return { ok: false, error: 'This step just changed. Please reload the page.' }
    throw e
  }
  if (!accepted) return { ok: false, error: 'You have already accepted the terms. Please reload the page.' }

  if (!paid) {
    const r = await completeJourney(p.id, { passwordHash })
    // Waiting for a coach: the terms and password are saved; the Join page explains what happens next.
    if (!r.ok && r.code === 'NEEDS_COACH') return { ok: true, next: 'coach' }
    if (!r.ok && r.code === 'NEEDS_PARENT') return { ok: true, next: 'parent' }
    if (!r.ok) return { ok: false, error: r.error }
    await afterLoginExtras(p.id)
    return { ok: true, next: 'welcome' }
  }

  // Paid role.
  const amountLabel = `${formatDollars(cfg.priceCents)} (${billingLabel(cfg.billing)})`
  // Online: nothing to send; the Join page shows the Pay button, which creates a fresh checkout per click.
  if (!online) {
    await notifyPaymentToCollect(p.id, `${p.firstName} ${p.lastName}`, cfg.label, priceLabel(cfg))
    try {
      await sendEmail({ to: p.email, ...paymentArrangedEmail({ firstName: p.firstName, roleLabel: cfg.label, amountLabel, termsVersion, statusUrl: journeyLink(t.data, 'join') }) })
    } catch (e) {
      console.error('[JOURNEY-JOIN] payment email failed', e)
    }
  }
  await emailInviter(p.invitedById, `${p.firstName} ${p.lastName}`, `accepted the ${cfg.label} terms and is about to finish joining`)
  revalidatePath('/admin/journey-payments')
  return { ok: true, next: 'payment' }
}

/**
 * Terms already accepted and the login still missing (payment recorded but the automatic login
 * failed, or a free role whose login could not be made the first time): choose a password and try again.
 */
export async function createMyLogin(token: string, input: unknown): Promise<JoinResult> {
  const t = tokenSchema.safeParse(token)
  if (!t.success) return { ok: false, error: GENERIC }
  if (limited(t.data, await clientIp())) return { ok: false, error: 'Too many attempts. Please wait a few minutes and try again.' }
  const parsed = z.object({ password: z.string().max(200) }).safeParse(input)
  if (!parsed.success) return { ok: false, error: 'Please check the form and try again.' }

  const p = await prospectForJourney(t.data)
  if (!p || !journeyLinkUsable(p)) return { ok: false, error: GENERIC }
  const cfg = await prospectRoleConfig(p)
  if (!cfg) return { ok: false, error: 'This step is not open for your role.' }
  if (!p.roleTermsAcceptedAt || !canCreateLogin({ status: p.status, paid: paysAtJoin(cfg), userId: p.userId, journeyRole: p.journeyRole })) {
    return { ok: false, error: p.userId ? 'Your login already exists. Please sign in.' : 'This step is not open yet. Please reload the page.' }
  }
  const pw = passwordSchema.safeParse(parsed.data.password)
  if (!pw.success) return { ok: false, error: 'Please fix the highlighted field.', fieldErrors: { password: pw.error.issues[0]?.message ?? 'Please choose a stronger password.' } }

  const passwordHash = await hashJourneyPassword(pw.data)
  const r = await completeJourney(p.id, { passwordHash })
  if (!r.ok && (r.code === 'NEEDS_COACH' || r.code === 'NEEDS_PARENT')) {
    // Keep this password for when an admin places them with a coach, or the parent says yes.
    await prisma.prospect.updateMany({ where: { id: p.id, userId: null }, data: { pendingPasswordHash: passwordHash } })
    return { ok: true, next: r.code === 'NEEDS_COACH' ? 'coach' : 'parent' }
  }
  if (!r.ok) return { ok: false, error: r.error }
  await afterLoginExtras(p.id)
  return { ok: true, next: 'welcome' }
}

/**
 * Release B: the young person's "Send to <parent>" / "Send again" on the Join page. Rate limited per
 * link and per IP; the same link is re-sent while it still works. Never reveals the parent's address.
 */
export async function sendParentRoleApproval(token: string): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  const t = tokenSchema.safeParse(token)
  if (!t.success) return { ok: false, error: GENERIC }
  const ip = await clientIp()
  if (rateLimited(`role-approval-teen:${ip}`, 10, 60 * 60_000) || rateLimited(`role-approval-teen-t:${t.data}`, 3, 60 * 60_000)) {
    return { ok: false, error: 'We have sent it a few times already. Please wait an hour, or ask them to check their spam folder.' }
  }
  const p = await prospectForJourney(t.data)
  if (!p || !journeyLinkUsable(p)) return { ok: false, error: GENERIC }
  const parentFirst = (p.parentName ?? '').trim().split(/\s+/)[0] || 'your parent'
  const r = await sendRoleApproval(p.id, { byUserId: null, source: 'TEEN' })
  if (r.ok) return { ok: true, message: r.emailed ? `Sent. Ask ${parentFirst} to check their email.` : `We couldn't send the email just now. Please try again in a few minutes.` }
  if (r.code === 'BLOCKED' || r.code === 'NO_EMAIL') {
    // Something the team has to fix first: tell admins (at most once a day per person), not the young person's problem.
    if (!rateLimited(`role-approval-blocked:${p.id}`, 1, 24 * 60 * 60_000)) {
      await notifyAdmins('Parent approval link can\'t be sent', `${p.firstName} is waiting for their parent's approval, but the link can't go out: ${r.code === 'NO_EMAIL' ? 'there is no parent email on file.' : (r.blockers ?? []).join(' ')}`, p.id).catch(() => {})
    }
    return { ok: false, error: "We're still getting a couple of things ready for your role. Our team has been told and will email you." }
  }
  if (r.code === 'DECLINED') return { ok: false, error: `${parentFirst} has said no to this role for now.` }
  if (r.code === 'APPROVED') return { ok: true, message: `${parentFirst} has already said yes. Please reload the page.` }
  return { ok: false, error: r.error }
}

export type CheckoutResult = { ok: true; url: string } | { ok: false; error: string }

/**
 * The Join page's "Pay" button (online payment, ONE_TIME roles). Creates a FRESH Invo checkout on
 * every click, because Invo checkout links are single use and expire in about 15 minutes. Validates the
 * token, the link's 14 days, PAYMENT_PENDING and the amount from the prospect's snapshot config; rate
 * limited. Saves the attempt's client_request_id before calling Invo (so a webhook can always be
 * matched) and the session id after. The client then navigates to `url`.
 */
export async function startJourneyCheckout(token: string): Promise<CheckoutResult> {
  const t = tokenSchema.safeParse(token)
  if (!t.success) return { ok: false, error: GENERIC }
  const ip = await clientIp()
  if (rateLimited(`pay:${ip}`, 15, 15 * 60_000) || rateLimited(`pay-t:${t.data}`, 6, 15 * 60_000)) {
    return { ok: false, error: 'Too many payment attempts. Please wait a few minutes and try again.' }
  }

  const p = await prospectForJourney(t.data)
  if (!p || !journeyLinkUsable(p)) return { ok: false, error: GENERIC }
  const cfg = await prospectRoleConfig(p)
  if (!cfg || !paysAtJoin(cfg) || !p.roleTermsAcceptedAt || p.userId) return { ok: false, error: 'This step is not open. Please reload the page.' }
  const pay = p.payment
  if (!canPay(p.status) || !pay || !pay.journeyRole) return { ok: false, error: 'This payment is not waiting to be made. Please reload the page.' }
  if (pay.status === 'COMPLETED') return { ok: false, error: 'Your payment is already recorded. Please reload the page.' }
  if (pay.status !== 'PENDING') return { ok: false, error: 'Our team will be in touch about your payment.' }

  const provider = getPaymentProvider()
  const online = !!provider && provider.supports(cfg.billing)
  // The amount is worked out here from the payment's list price and any code held on it (never from the browser).
  const prep = await prepareCheckout(pay.id, { online, newClientRequestId })
  if (!prep.ok && prep.why === 'PRICE_CHANGED') return { ok: false, error: `Your price has changed to ${formatDollars(prep.dueCents)}. Please reload the page to check it, then pay again.` }
  if (!prep.ok) return { ok: false, error: prep.why === 'CODE_DROPPED' ? `${CODE_NOT_WORKING_SHORT} Your price is back to the full fee. Please reload the page.` : 'This payment is not waiting to be made. Please reload the page.' }
  if (prep.listCents !== cfg.priceCents || pay.currency !== 'USD') {
    console.error('[JOURNEY-PAY] list price mismatch', { prospectId: p.id, listCents: prep.listCents, priceCents: cfg.priceCents })
    return { ok: false, error: 'We could not start the payment. Our team has been told and will contact you.' }
  }
  // Nothing to pay (a code covers it, or what's left is under the card minimum): finish now, no checkout, no staff step.
  if (prep.dueCents === 0) {
    const r = await markJourneyPaid(p.id, { method: 'COVERED', reference: 'Covered by a discount code' })
    if (r.ok) await afterLoginExtras(p.id)
    else if (!('code' in r) || (r.code !== 'NEEDS_COACH' && r.code !== 'NEEDS_PARENT')) {
      const now = await prisma.prospect.findUnique({ where: { id: p.id }, select: { status: true } })
      if (now?.status !== 'PAYMENT_COMPLETED') return { ok: false, error: r.error }
    }
    revalidatePath('/admin/journey-payments')
    return { ok: true, url: `${journeyLink(t.data, 'join')}?covered=1` }
  }
  if (!online || !provider || !prep.attempt) return { ok: false, error: 'Online payment is not available for this role. Our team will contact you about payment.' }

  const clientRequestId = prep.attempt.clientRequestId
  await prisma.prospectPayment.update({ where: { id: pay.id }, data: { invoClientRequestId: clientRequestId, method: 'INVO' } })
  try {
    const s = await provider.createCheckout({
      paymentId: pay.id, prospectId: p.id, clientRequestId,
      email: p.email, name: `${p.firstName} ${p.lastName}`.trim(),
      description: `${cfg.label} program`, itemId: `get-involved-${cfg.role}`,
      amountCents: prep.dueCents, currency: 'USD', billing: cfg.billing,
      successUrl: `${journeyLink(t.data, 'join')}?paid=1`, cancelUrl: `${journeyLink(t.data, 'join')}?cancelled=1`,
    })
    await prisma.prospectPayment.update({ where: { id: pay.id }, data: { invoSessionId: s.sessionId, checkoutUrl: null } })
    await prisma.paymentAttempt.update({ where: { id: prep.attempt.id }, data: { invoSessionId: s.sessionId } })
    return { ok: true, url: s.url }
  } catch (e) {
    console.error('[JOURNEY-PAY] checkout failed', { prospectId: p.id, error: e instanceof Error ? e.message : String(e) })
    // A setup problem (bad key, account not platform-tagged, amount refused) needs staff: tell admins, at most hourly per prospect.
    if (e instanceof CheckoutError && e.needsStaff && !rateLimited(`pay-alert:${p.id}`, 1, 60 * 60_000)) {
      await notifyAdmins('Online payment failed', `${p.firstName} ${p.lastName} tried to pay ${formatDollars(prep.dueCents)} for ${cfg.label} online, but Invo refused to start the checkout (${e.message.slice(0, 200)}). Check the Invo settings, or contact them about payment and mark it received.`, p.id).catch(() => {})
    }
    return { ok: false, error: e instanceof CheckoutError ? e.safeMessage : 'We could not start the payment. Please try again in a minute.' }
  }
}

const CODE_NOT_WORKING_SHORT = "That code isn't working any more."

/** Join page, one-time paid roles: apply a discount code to the open payment. Adults only; same failure line for everything. */
export async function applyJoinDiscount(token: string, code: unknown): Promise<CodeResult> {
  const t = tokenSchema.safeParse(token)
  if (!t.success) return { ok: false, error: GENERIC }
  const p = await prospectForJourney(t.data)
  if (!p || !journeyLinkUsable(p)) return { ok: false, error: GENERIC }
  const cfg = await prospectRoleConfig(p)
  const pay = p.payment
  if (!cfg || p.ageRange === 'UNDER_18' || !paysAtJoin(cfg) || cfg.billing !== 'ONE_TIME' || !canPay(p.status) || !pay || pay.status !== 'PENDING') {
    return { ok: false, error: 'This step is not open. Please reload the page.' }
  }
  const r = await typedCode({ raw: String(code ?? ''), ctx: { paymentId: pay.id, prospectId: p.id, role: cfg.role }, ip: await clientIp(), online: onlinePaymentAvailableFor(cfg.billing) })
  if (!r.ok) return r
  revalidatePath('/admin/journey-payments')
  return { ok: true }
}

/** Join page: remove the code (back to the full fee). */
export async function removeJoinDiscount(token: string): Promise<CodeResult> {
  const t = tokenSchema.safeParse(token)
  if (!t.success) return { ok: false, error: GENERIC }
  const p = await prospectForJourney(t.data)
  if (!p || !journeyLinkUsable(p) || !p.payment || p.payment.status !== 'PENDING' || !canPay(p.status)) return { ok: false, error: 'This step is not open. Please reload the page.' }
  // A code staff gave this person stays (they can't remove a gift by accident).
  const given = await prisma.discountUse.findFirst({ where: { paymentId: p.payment.id, status: 'HELD', code: { givenToProspectId: p.id } }, select: { id: true } })
  if (given) return { ok: false, error: GIVEN_BY_TEAM }
  await removeCode(p.payment.id)
  revalidatePath('/admin/journey-payments')
  return { ok: true }
}

/** Back from checkout with "cancelled": the hold ends now, so the use goes back until they tap Pay again. */
export async function journeyCheckoutCancelled(token: string): Promise<void> {
  const t = tokenSchema.safeParse(token)
  if (!t.success) return
  const p = await prospectForJourney(t.data)
  if (p?.payment?.status === 'PENDING') await endHoldOnCancel(p.payment.id)
}

// ---------- admin ----------

const markPaidSchema = z.object({
  prospectId: z.string().min(1).max(100),
  reference: z.string().trim().max(200),
})

/**
 * Staff recorded the payment (cash, cheque, bank transfer, card taken by phone). Moves
 * PAYMENT_PENDING -> PAYMENT_COMPLETED and creates the login (markJourneyPaid -> completeJourney),
 * which emails the prospect "Your login is ready" with a receipt line. Safe to click twice.
 */
export async function markJourneyPaymentReceived(input: unknown): Promise<{ success: true; message: string } | { error: string }> {
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN') return { error: 'Unauthorized' }
  if (session.user.isImpersonating) return { error: 'Switch back to your admin account first.' }
  const parsed = markPaidSchema.safeParse(input)
  if (!parsed.success) return { error: 'Please check the reference and try again.' }
  const { prospectId, reference } = parsed.data

  const p = await prisma.prospect.findUnique({ where: { id: prospectId }, select: { id: true, journeyToken: true, status: true, firstName: true, lastName: true, payment: { select: { id: true, status: true, journeyRole: true, dueAfterJoin: true } } } })
  if (!p || !p.journeyToken || !p.payment?.journeyRole) return { error: 'This is not a Get Involved payment.' }
  if (p.payment.status === 'COMPLETED') return { error: 'This payment is already recorded.' }
  // Coach fee (login made at Join): record it; any code held on it becomes used, and the receipt is emailed.
  if (p.payment.dueAfterJoin) {
    const s = await settleCoachFee(p.payment.id, { method: 'MANUAL', reference: reference || 'Recorded by staff', byUserId: session.user.id })
    revalidatePath('/admin/journey-payments')
    revalidatePath(`/admin/prospects/${p.id}`)
    if (!s.ok) return { error: s.error }
    return { success: true, message: `Coach fee recorded. ${p.firstName} has been emailed a receipt.` }
  }
  if (p.status !== 'PAYMENT_PENDING') return { error: 'This prospect is not waiting for payment.' }

  const r = await markJourneyPaid(p.id, { method: 'MANUAL', reference: reference || `Recorded by staff`, byUserId: session.user.id })
  await prisma.auditLog.create({
    data: { userId: session.user.id, action: 'JOURNEY_PAYMENT_RECEIVED', entityType: 'Prospect', entityId: p.id, details: JSON.stringify({ reference, loginCreated: r.ok }) },
  }).catch(() => {})
  revalidatePath('/admin/journey-payments')
  revalidatePath(`/admin/prospects/${p.id}`)
  if (!r.ok) {
    // markJourneyPaid only fails before anything changes if the payment was not pending.
    const now = await prisma.prospect.findUnique({ where: { id: p.id }, select: { status: true } })
    if (now?.status === 'PAYMENT_COMPLETED') return { success: true, message: `Payment recorded, but the login could not be created: ${r.error} ${p.firstName} can finish from their Join link.` }
    return { error: r.error }
  }
  await afterLoginExtras(p.id)
  return { success: true, message: `Payment recorded. ${p.firstName}'s login is ready and they have been emailed.` }
}

// ---------- helpers (not exported, so not endpoints) ----------

async function notifyPaymentToCollect(prospectId: string, name: string, roleLabel: string, price: string) {
  try {
    const admins = await prisma.user.findMany({ where: { role: 'ADMIN', status: 'ACTIVE' }, select: { id: true } })
    if (!admins.length) return
    await prisma.adminNotification.createMany({
      data: admins.map((a) => ({
        userId: a.id, type: 'PROSPECT_STATUS_CHANGED' as const, title: 'Payment to collect',
        message: `${name} accepted the ${roleLabel} terms (${price}). Please contact them about payment, then mark it received.`,
        entityType: 'Prospect', entityId: prospectId, actionUrl: '/admin/journey-payments',
      })),
    })
  } catch (e) {
    console.error('[JOURNEY-JOIN] admin notification failed', e)
  }
}
