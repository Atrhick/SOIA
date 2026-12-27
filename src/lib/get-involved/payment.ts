/**
 * Payment hand-off for paid roles. Server only, not 'use server'. Reuses the ProspectPayment row
 * (one per prospect) with journeyRole/billing set, so the old coach pipeline's rows (journeyRole null)
 * are untouched. Provider seam: src/lib/payments.ts (Invo); webhook: src/app/api/webhooks/invo.
 */
import { PaymentMethod, Prisma } from '@prisma/client'
import prisma from '@/lib/prisma'
import { RoleConfig, isPaidRole } from './core'
import { StatusConflictError, isStatusConflict, mustTransition, transitionStatus } from './server'
import { completeJourney } from './login'
import { settleDiscount } from '@/lib/discounts/server'

/**
 * After a paid role's terms are accepted: create or reset the PENDING payment for the role's price
 * (from the prospect's snapshot config) and move ORIENTATION_COMPLETED -> PAYMENT_PENDING.
 * Run inside the same transaction that records the terms acceptance.
 */
export async function openJourneyPayment(tx: Prisma.TransactionClient, prospectId: string, cfg: RoleConfig, method: PaymentMethod = 'STRIPE', changedBy: string | null = null) {
  if (!isPaidRole(cfg)) throw new Error('openJourneyPayment called for a free role')
  const p = await tx.prospect.findUnique({ where: { id: prospectId }, select: { status: true } })
  if (!p) throw new Error('Prospect not found')
  const data = { method, status: 'PENDING' as const, amount: new Prisma.Decimal(cfg.priceCents).div(100), currency: 'USD', journeyRole: cfg.role, billing: cfg.billing, listPriceCents: cfg.priceCents, discountCents: 0, amountDueCents: cfg.priceCents, failedAt: null, failureReason: null, checkoutUrl: null, invoSessionId: null, invoClientRequestId: null }
  if (p.status !== 'PAYMENT_PENDING') await mustTransition(tx, prospectId, p.status, 'PAYMENT_PENDING', changedBy, 'Terms accepted: waiting for payment')
  const payment = await tx.prospectPayment.upsert({ where: { prospectId }, create: { prospectId, ...data }, update: data })
  return payment
}

/**
 * The provider (webhook / return page / admin "mark paid") confirmed payment. Idempotent: a second
 * call for an already-completed payment does nothing. Moves PAYMENT_PENDING -> PAYMENT_COMPLETED, then
 * completeJourney() creates the login and sends the welcome emails.
 */
export async function markJourneyPaid(prospectId: string, opts: { method?: PaymentMethod; attemptId?: string | null; reference?: string | null; stripePaymentIntentId?: string | null; stripeSessionId?: string | null; stripeSubscriptionId?: string | null; invoOrderId?: string | null; invoSessionId?: string | null; byUserId?: string | null } = {}) {
  const changed = await prisma.$transaction(async (tx) => {
    const p = await tx.prospect.findUnique({ where: { id: prospectId }, select: { status: true, payment: { select: { id: true, status: true } } } })
    if (!p || !p.payment || p.payment.status === 'COMPLETED' || p.status !== 'PAYMENT_PENDING') return false
    // Guarded: a Not a fit (or a second confirmation) committed meanwhile wins and nothing is written here.
    const note = opts.method === 'COVERED' ? 'Fee covered by a discount code' : 'Payment received'
    if (!(await transitionStatus(tx, prospectId, 'PAYMENT_PENDING', 'PAYMENT_COMPLETED', opts.byUserId ?? null, note))) return false
    // Discount code: the attempt's use (or the held one) becomes USED and the amounts become what was paid.
    await settleDiscount(tx, p.payment.id, { attemptId: opts.attemptId ?? null })
    const paid = await tx.prospectPayment.updateMany({
      where: { prospectId, status: { not: 'COMPLETED' } },
      data: {
        status: 'COMPLETED', paidAt: new Date(),
        ...(opts.method ? { method: opts.method } : {}),
        ...(opts.reference ? { manualReference: opts.reference, manualApprovedBy: opts.byUserId ?? null, manualApprovedAt: new Date() } : {}),
        ...(opts.stripePaymentIntentId ? { stripePaymentIntentId: opts.stripePaymentIntentId } : {}),
        ...(opts.stripeSessionId ? { stripeSessionId: opts.stripeSessionId } : {}),
        ...(opts.stripeSubscriptionId ? { stripeSubscriptionId: opts.stripeSubscriptionId } : {}),
        ...(opts.invoOrderId ? { invoOrderId: opts.invoOrderId } : {}),
        ...(opts.invoSessionId ? { invoSessionId: opts.invoSessionId } : {}),
      },
    })
    if (paid.count !== 1) throw new StatusConflictError('PAYMENT_PENDING', 'PAYMENT_COMPLETED')
    return true
  }).catch((e) => { if (isStatusConflict(e)) return false; throw e })
  if (!changed) return { ok: false as const, error: 'This payment is not waiting to be completed.' }
  return completeJourney(prospectId, { byUserId: opts.byUserId ?? null })
}
