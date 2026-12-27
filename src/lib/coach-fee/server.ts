/**
 * The coach fee: coach roles with a one-time price get their login at Join and pay once approved (Ready).
 * Pervis 2026-12-27: the background check moved to the end, "the last point of being turned down before they
 * pay the fee". Server only, NOT 'use server'.
 *
 * - The fee row is a ProspectPayment with dueAfterJoin = true, opened at Join with the role snapshot's price.
 * - dueAt is set while the coach is Ready and cleared again while they are not (only for an open fee):
 *   syncCoachFeeDue, run from refreshCoachReady after every step change. The fee never affects Ready.
 * - Until it is settled, a fee-row coach takes no NEW ambassadors (NEW_AMBASSADOR_COACH_WHERE); under-18 calls
 *   and being a second adult are unaffected.
 * - Settled = COMPLETED: paid (INVO or MANUAL) or covered by a discount (COVERED).
 * - Existing coaches have no such row, so they never see a fee.
 */
import { Prisma, PaymentMethod } from '@prisma/client'
import prisma from '@/lib/prisma'
import { sendEmail } from '@/lib/email'
import { RoleConfig, coachFeeAfterJoinCents } from '@/lib/get-involved/core'
import { prospectRoleConfig } from '@/lib/get-involved/roles'
import { notifyAdmins } from '@/lib/get-involved/server'
import { onlinePaymentAvailableFor } from '@/lib/payments'
import { COACH_FEE_REMINDER_DAYS, STAFF_REFUND_LINE, coachFeeShowing, coveredRestCents, discountFor, dollars } from '@/lib/discounts/core'
import { listCentsOf, settleDiscount, lockPayment } from '@/lib/discounts/server'
import { coachFeeReceiptEmail, coachFeeReminderEmail } from './emails'

type Tx = Prisma.TransactionClient
const DAY = 86400_000
const fmtDay = (d: Date) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Chicago' }).format(d)

/** At Join, inside the terms transaction: open the fee row (nothing is due yet). */
export async function openCoachFee(tx: Tx, prospectId: string, cfg: RoleConfig) {
  const cents = coachFeeAfterJoinCents(cfg)
  if (!cents) return null
  const data = {
    method: 'MANUAL' as const, status: 'PENDING' as const, amount: new Prisma.Decimal(cents).div(100), currency: 'USD',
    journeyRole: cfg.role, billing: cfg.billing, listPriceCents: cents, discountCents: 0, amountDueCents: cents, dueAfterJoin: true,
    failedAt: null, failureReason: null, checkoutUrl: null, invoSessionId: null, invoClientRequestId: null,
  }
  // Never reopen a fee that was paid or refunded.
  const existing = await tx.prospectPayment.findUnique({ where: { prospectId }, select: { status: true } })
  if (existing && existing.status !== 'PENDING' && existing.status !== 'FAILED') return null
  return tx.prospectPayment.upsert({ where: { prospectId }, create: { prospectId, ...data }, update: data })
}

/**
 * A coach role that accepted the terms under the old rules (paid at Join): at login time, inside the
 * login transaction, their payment row moves to the new rules. Unpaid: it becomes the coach fee, due after
 * Meet us (an old open checkout that gets paid is still accepted: same row, same amount). Already paid:
 * kept as COMPLETED, never charged again. Rows already on the new rules are left alone.
 */
export async function moveOldFeeToNewRules(tx: Tx, prospectId: string, cfg: RoleConfig) {
  if (!coachFeeAfterJoinCents(cfg)) return
  const pay = await tx.prospectPayment.findUnique({ where: { prospectId } })
  if (!pay || pay.dueAfterJoin || !pay.journeyRole) return
  const cents = pay.amountDueCents ?? Math.round(Number(pay.amount) * 100)
  const list = pay.listPriceCents ?? cents
  if (pay.status === 'COMPLETED' || pay.status === 'REFUNDED') {
    await tx.prospectPayment.update({ where: { id: pay.id }, data: { dueAfterJoin: true, listPriceCents: list, amountDueCents: cents, discountCents: pay.discountCents ?? Math.max(0, list - cents) } })
  } else {
    await tx.prospectPayment.update({ where: { id: pay.id }, data: { dueAfterJoin: true, status: 'PENDING', failedAt: null, failureReason: null, listPriceCents: list, amountDueCents: cents, discountCents: pay.discountCents ?? Math.max(0, list - cents) } })
  }
}

/** The coach's fee row (via the prospect whose login they are), with what the fee card needs. */
async function feeRowForUser(userId: string) {
  return prisma.prospectPayment.findFirst({
    where: { dueAfterJoin: true, prospect: { userId } },
    include: {
      prospect: { select: { id: true, firstName: true, lastName: true, email: true, userId: true, roleConfigSnapshot: true, journeyRole: true } },
      discountUses: { where: { status: { in: ['HELD', 'USED'] } }, orderBy: { createdAt: 'desc' }, take: 1, include: { code: { select: { code: true, givenToProspectId: true, kind: true, value: true } } } },
    },
  })
}

/** Ready for the fee's purposes: readyAt set and the check still CLEAR (same as READY_COACH_WHERE). */
const isReady = (p: { readyAt: Date | null; bgStatus: string } | null | undefined) => !!p?.readyAt && p.bgStatus === 'CLEAR'

/**
 * Ready: an open fee becomes due (dueAt set once). Not Ready: an open fee is hidden again (dueAt cleared), which
 * also hides any fee made due under the old Meet us rule until the coach is Ready. Paid, covered or refunded
 * rows are never touched. Idempotent; never touches Ready.
 */
export async function syncCoachFeeDue(coachProfileId: string): Promise<boolean> {
  const coach = await prisma.coachProfile.findUnique({ where: { id: coachProfileId }, select: { userId: true, coachPath: { select: { readyAt: true, bgStatus: true } } } })
  if (!coach) return false
  const open = { dueAfterJoin: true, status: 'PENDING' as const, prospect: { userId: coach.userId } }
  const r = isReady(coach.coachPath)
    ? await prisma.prospectPayment.updateMany({ where: { ...open, dueAt: null }, data: { dueAt: new Date() } })
    : await prisma.prospectPayment.updateMany({ where: { ...open, dueAt: { not: null } }, data: { dueAt: null } })
  return r.count > 0
}

export interface CoachFeeView {
  paymentId: string
  roleLabel: string
  listCents: number
  discountCents: number
  dueCents: number
  coveredRestCents: number
  code: string | null
  /** Given by staff: the coach can't remove it and types nothing. */
  givenByStaff: boolean
  online: boolean
  status: 'DUE' | 'PAID' | 'COVERED' | 'REFUNDED'
  paidAt: string | null
}

/** For /coach/onboarding and the coach home: null = no fee card (not due yet, none, or a NOT_CLEAR check). */
export async function loadCoachFee(userId: string, coachProfileId: string | null): Promise<CoachFeeView | null> {
  if (coachProfileId) await syncCoachFeeDue(coachProfileId).catch(() => false)
  const row = await feeRowForUser(userId)
  if (!row) return null
  const path = coachProfileId ? await prisma.coachPath.findUnique({ where: { coachId: coachProfileId }, select: { readyAt: true, bgStatus: true } }) : null
  const settled = row.status === 'COMPLETED'
  if (!settled && !coachFeeShowing(row, isReady(path))) return null
  const cfg = await prospectRoleConfig(row.prospect)
  const list = listCentsOf(row)
  const use = row.discountUses[0] ?? null
  const due = row.amountDueCents ?? list
  // What the code itself takes off; the rest of the discount is the leftover under the card minimum.
  const codeOff = use ? discountFor(use.code.kind, use.code.value, list) : 0
  return {
    paymentId: row.id,
    roleLabel: cfg?.label ?? 'Coach',
    listCents: list,
    discountCents: row.discountCents ?? 0,
    dueCents: due,
    coveredRestCents: use ? coveredRestCents(list, due, codeOff) : 0,
    code: use?.code.code ?? null,
    givenByStaff: !!use && use.code.givenToProspectId === row.prospectId,
    online: onlinePaymentAvailableFor('ONE_TIME'),
    status: row.status === 'REFUNDED' ? 'REFUNDED' : settled ? (row.method === 'COVERED' ? 'COVERED' : 'PAID') : 'DUE',
    paidAt: row.paidAt?.toISOString() ?? null,
  }
}

export type SettleResult = { ok: true; paidCents: number } | { ok: false; error: string }

/**
 * Settle the coach fee: paid online (webhook), recorded by staff, or covered (nothing left to pay).
 * One transaction: payment row locked, discount settled, status COMPLETED. Then the receipt email.
 */
export async function settleCoachFee(paymentId: string, opts: { method: PaymentMethod; attemptId?: string | null; invoOrderId?: string | null; invoSessionId?: string | null; reference?: string | null; byUserId?: string | null }): Promise<SettleResult> {
  let info: Awaited<ReturnType<typeof settleDiscount>> | null = null
  const done = await prisma.$transaction(async (tx) => {
    await lockPayment(tx, paymentId)
    const pay = await tx.prospectPayment.findUnique({ where: { id: paymentId }, select: { status: true, dueAfterJoin: true } })
    if (!pay || !pay.dueAfterJoin || pay.status !== 'PENDING') return false
    info = await settleDiscount(tx, paymentId, { attemptId: opts.attemptId ?? null })
    await tx.prospectPayment.update({
      where: { id: paymentId },
      data: {
        status: 'COMPLETED', paidAt: new Date(), method: opts.method,
        ...(opts.invoOrderId ? { invoOrderId: opts.invoOrderId } : {}),
        ...(opts.invoSessionId ? { invoSessionId: opts.invoSessionId } : {}),
        ...(opts.reference ? { manualReference: opts.reference, manualApprovedBy: opts.byUserId ?? null, manualApprovedAt: new Date() } : {}),
      },
    })
    return true
  })
  if (!done || !info) return { ok: false, error: 'This fee is not waiting to be paid.' }
  const s = info as Awaited<ReturnType<typeof settleDiscount>>
  const row = await prisma.prospectPayment.findUnique({ where: { id: paymentId }, include: { prospect: true } })
  if (row) {
    const cfg = await prospectRoleConfig(row.prospect)
    const label = cfg?.label ?? 'Coach'
    await prisma.auditLog.create({
      data: { userId: opts.byUserId ?? null, action: opts.method === 'COVERED' ? 'COACH_FEE_COVERED' : 'COACH_FEE_PAID', entityType: 'Prospect', entityId: row.prospectId, details: JSON.stringify({ method: opts.method, paid: s.paidCents, discount: s.discountCents, codeId: s.codeId, orderId: opts.invoOrderId ?? null }) },
    }).catch(() => {})
    if (s.overLimit) {
      await notifyAdmins('Discount code over its limit', `${row.prospect.firstName} ${row.prospect.lastName} paid with a discount code after its hold ended, and that took the code past its limit (or it had been turned off or ended). The payment was accepted. Check the code in Discount codes.`, row.prospectId).catch(() => {})
    }
    try {
      await sendEmail({ to: row.prospect.email, ...coachFeeReceiptEmail({ firstName: row.prospect.firstName, roleLabel: label, listCents: s.listCents, discountCents: s.discountCents, paidCents: s.paidCents }) })
    } catch (e) {
      console.error('[COACH-FEE] receipt email failed', e)
    }
  }
  return { ok: true, paidCents: s.paidCents }
}

/** Staff view of a coach's fee (coach record, journey payments). */
export async function staffFeeLine(prospectId: string) {
  const row = await prisma.prospectPayment.findFirst({
    where: { prospectId, dueAfterJoin: true },
    include: { prospect: { select: { userId: true } }, discountUses: { where: { status: { in: ['HELD', 'USED'] } }, include: { code: { select: { code: true, kind: true, value: true, reason: true } } }, orderBy: { createdAt: 'desc' }, take: 1 } },
  })
  if (!row) return null
  const coach = row.prospect.userId ? await prisma.coachProfile.findUnique({ where: { userId: row.prospect.userId }, select: { id: true, coachPath: { select: { readyAt: true, bgStatus: true } } } }) : null
  const p = coach?.coachPath ?? null
  return {
    paymentId: row.id,
    status: row.status,
    method: row.method,
    showing: row.status === 'PENDING' && coachFeeShowing(row, isReady(p)),
    /** Ready with the fee still open: no new ambassadors until it is settled. */
    readyFeeDue: row.status === 'PENDING' && isReady(p),
    dueAt: row.dueAt?.toISOString() ?? null,
    listCents: listCentsOf(row),
    discountCents: row.discountCents ?? 0,
    dueCents: row.amountDueCents ?? listCentsOf(row),
    code: row.discountUses[0]?.code.code ?? null,
    paidAt: row.paidAt?.toISOString() ?? null,
    refundedAt: row.refundedAt?.toISOString() ?? null,
    refundReason: row.refundReason,
    refundRule: STAFF_REFUND_LINE,
  }
}

/** One reminder COACH_FEE_REMINDER_DAYS after the fee became due (cron). Skipped while the check is NOT_CLEAR. */
export async function coachFeeReminders(now = new Date()): Promise<number> {
  const rows = await prisma.prospectPayment.findMany({
    where: { dueAfterJoin: true, status: 'PENDING', feeReminderSentAt: null, dueAt: { lte: new Date(now.getTime() - COACH_FEE_REMINDER_DAYS * DAY) } },
    include: { prospect: { select: { firstName: true, email: true, userId: true, roleConfigSnapshot: true, journeyRole: true } } },
    take: 200,
  })
  let sent = 0
  for (const r of rows) {
    if (!r.prospect.userId) continue
    // Only a login that is still ACTIVE (never an INACTIVE or SUSPENDED one).
    const login = await prisma.user.findUnique({ where: { id: r.prospect.userId }, select: { status: true } })
    if (login?.status !== 'ACTIVE') continue
    const coach = await prisma.coachProfile.findUnique({ where: { userId: r.prospect.userId }, select: { coachPath: { select: { readyAt: true, bgStatus: true } } } })
    if (!coachFeeShowing(r, isReady(coach?.coachPath))) continue
    const claim = await prisma.prospectPayment.updateMany({ where: { id: r.id, status: 'PENDING', feeReminderSentAt: null }, data: { feeReminderSentAt: now } })
    if (!claim.count) continue
    const cfg = await prospectRoleConfig(r.prospect)
    await sendEmail({ to: r.prospect.email, ...coachFeeReminderEmail({ firstName: r.prospect.firstName, roleLabel: cfg?.label ?? 'Coach', dueCents: r.amountDueCents ?? listCentsOf(r), online: onlinePaymentAvailableFor('ONE_TIME') }) })
    sent++
  }
  return sent
}

export { dollars }

/** The card's data, for the coach pages (serializable; read-only while an admin is viewing as the coach). */
export async function coachFeeCard(userId: string, readOnly: boolean): Promise<import('@/components/fees/coach-fee-card').CoachFeeCardData | null> {
  const coach = await prisma.coachProfile.findUnique({ where: { userId }, select: { id: true } })
  const v = await loadCoachFee(userId, coach?.id ?? null)
  if (!v) return null
  const { dollars, REFUND_RULE_LINE } = await import('@/lib/discounts/core')
  return {
    roleLabel: v.roleLabel, list: dollars(v.listCents), discount: v.discountCents > 0 ? dollars(v.discountCents) : null,
    due: dollars(v.dueCents), dueCents: v.dueCents, coveredRest: v.coveredRestCents > 0 ? dollars(v.coveredRestCents) : null,
    code: v.code, givenByStaff: v.givenByStaff, online: v.online, refundLine: REFUND_RULE_LINE, status: v.status,
    paidOn: v.paidAt ? new Date(v.paidAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/Chicago' }) : null,
    readOnly,
  }
}

/** The coach record's fee panel (admin), or null when this coach has no coach fee (coaches from before have none). */
export async function staffFeePanel(userId: string | null) {
  if (!userId) return null
  const prospect = await prisma.prospect.findUnique({ where: { userId }, select: { id: true, firstName: true } })
  if (!prospect) return null
  const f = await staffFeeLine(prospect.id)
  if (!f) return null
  const { dollars } = await import('@/lib/discounts/core')
  const split = f.discountCents > 0 ? ` (fee ${dollars(f.listCents)}, discount ${dollars(f.discountCents)})` : ''
  const line = f.status === 'REFUNDED' ? `Refunded${f.refundedAt ? ` on ${fmtDay(new Date(f.refundedAt))}` : ''}: ${dollars(f.dueCents)}${split}`
    : f.status === 'COMPLETED' ? (f.method === 'COVERED' ? `Covered, nothing to pay${split}` : `Paid ${dollars(f.dueCents)}${f.paidAt ? ` on ${fmtDay(new Date(f.paidAt))}` : ''}${split}`)
    : f.readyFeeDue ? `Ready, fee due: ${dollars(f.dueCents)}${split}${f.dueAt ? ` since ${fmtDay(new Date(f.dueAt))}` : ''}. No new ambassadors until it's paid, covered or recorded.`
    : `Coach fee: ${dollars(f.dueCents)}${split}. Due once they're approved (Ready).`
  return {
    prospectId: prospect.id, paymentId: f.paymentId, firstName: prospect.firstName, line,
    refundRule: f.status === 'PENDING' || (f.status === 'COMPLETED' && f.method !== 'COVERED') ? f.refundRule : null,
    refundReason: f.refundReason, pending: f.status === 'PENDING', code: f.status === 'PENDING' ? f.code : null,
    refundable: f.status === 'COMPLETED' && f.method !== 'COVERED' && f.dueCents > 0, amount: dollars(f.dueCents),
  }
}
