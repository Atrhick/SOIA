'use server'

/**
 * The coach's fee card (/coach/onboarding, coach home): apply or remove a discount code, pay or finish.
 * Coach session only, never while an admin is viewing as them. The amount is always worked out on the server.
 */
import { revalidatePath } from 'next/cache'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { clientIp, notifyAdmins, rateLimited } from '@/lib/get-involved/server'
import { appUrl } from '@/lib/get-involved/emails'
import { coachFeeShowing, dollars } from '@/lib/discounts/core'
import { GIVEN_BY_TEAM, prepareCheckout, removeCode, typedCode } from '@/lib/discounts/server'
import { settleCoachFee } from '@/lib/coach-fee/server'
import { CheckoutError, getPaymentProvider } from '@/lib/payments'
import { newClientRequestId } from '@/lib/payments/invo'

export type FeeResult = { ok: true; url?: string; message?: string } | { ok: false; error: string }

const NOT_OPEN = 'There is no fee to pay right now. Please reload the page.'

async function myOpenFee() {
  const session = await auth()
  if (!session || session.user.role !== 'COACH') return { error: 'Unauthorized' as const }
  if (session.user.isImpersonating) return { error: 'This is view-only while you are viewing as someone.' as const }
  const pay = await prisma.prospectPayment.findFirst({
    where: { dueAfterJoin: true, prospect: { userId: session.user.id } },
    include: { prospect: { select: { id: true, firstName: true, lastName: true, email: true } } },
  })
  const coach = await prisma.coachProfile.findUnique({ where: { userId: session.user.id }, select: { coachPath: { select: { readyAt: true, bgStatus: true } } } })
  const ready = !!coach?.coachPath?.readyAt && coach.coachPath.bgStatus === 'CLEAR'
  if (!pay || !coachFeeShowing(pay, ready)) return { error: NOT_OPEN }
  return { session, pay }
}

function refresh() {
  revalidatePath('/coach/onboarding')
  revalidatePath('/coach')
  revalidatePath('/admin/journey-payments')
}

export async function applyFeeCode(code: unknown): Promise<FeeResult> {
  const g = await myOpenFee()
  if ('error' in g) return { ok: false, error: g.error as string }
  const r = await typedCode({ raw: String(code ?? ''), ctx: { paymentId: g.pay.id, prospectId: g.pay.prospectId, role: g.pay.journeyRole ?? '' }, ip: await clientIp(), online: !!getPaymentProvider() })
  if (!r.ok) return r
  refresh()
  return { ok: true }
}

export async function removeFeeCode(): Promise<FeeResult> {
  const g = await myOpenFee()
  if ('error' in g) return { ok: false, error: g.error as string }
  const given = await prisma.discountUse.findFirst({ where: { paymentId: g.pay.id, status: 'HELD', code: { givenToProspectId: g.pay.prospectId } }, select: { id: true } })
  if (given) return { ok: false, error: GIVEN_BY_TEAM }
  await removeCode(g.pay.id)
  refresh()
  return { ok: true }
}

/** "Pay $Y" (online) or "Finish" ($0). On the manual path with something to pay, staff contact the coach. */
export async function payCoachFee(): Promise<FeeResult> {
  const g = await myOpenFee()
  if ('error' in g) return { ok: false, error: g.error as string }
  const ip = await clientIp()
  if (rateLimited(`fee-pay:${ip}`, 15, 15 * 60_000) || rateLimited(`fee-pay-u:${g.session.user.id}`, 6, 15 * 60_000)) {
    return { ok: false, error: 'Too many payment attempts. Please wait a few minutes and try again.' }
  }
  const provider = getPaymentProvider()
  const online = !!provider && provider.supports('ONE_TIME')
  const prep = await prepareCheckout(g.pay.id, { online, newClientRequestId })
  if (!prep.ok) {
    refresh()
    if (prep.why === 'PRICE_CHANGED') return { ok: false, error: `Your price has changed to ${dollars(prep.dueCents)}. Please check it, then tap Pay again.` }
    return { ok: false, error: prep.why === 'CODE_DROPPED' ? "That code isn't working any more, so your price is back to the full fee." : NOT_OPEN }
  }
  if (prep.dueCents === 0) {
    const s = await settleCoachFee(g.pay.id, { method: 'COVERED', reference: 'Covered by a discount code', byUserId: g.session.user.id })
    refresh()
    return s.ok ? { ok: true, message: "You're all set. There's nothing to pay." } : { ok: false, error: s.error }
  }
  if (!online || !provider || !prep.attempt) return { ok: false, error: 'Our team will contact you about payment.' }
  await prisma.prospectPayment.update({ where: { id: g.pay.id }, data: { invoClientRequestId: prep.attempt.clientRequestId, method: 'INVO' } })
  try {
    const s = await provider.createCheckout({
      paymentId: g.pay.id, prospectId: g.pay.prospectId, clientRequestId: prep.attempt.clientRequestId,
      email: g.pay.prospect.email, name: `${g.pay.prospect.firstName} ${g.pay.prospect.lastName}`.trim(),
      description: 'Coach fee', itemId: `coach-fee-${g.pay.journeyRole ?? 'COACH'}`,
      amountCents: prep.dueCents, currency: 'USD', billing: 'ONE_TIME',
      successUrl: appUrl('/coach/onboarding?paid=1'), cancelUrl: appUrl('/coach/onboarding?cancelled=1'),
    })
    await prisma.paymentAttempt.update({ where: { id: prep.attempt.id }, data: { invoSessionId: s.sessionId } })
    return { ok: true, url: s.url }
  } catch (e) {
    console.error('[COACH-FEE] checkout failed', { paymentId: g.pay.id, error: e instanceof Error ? e.message : String(e) })
    if (e instanceof CheckoutError && e.needsStaff && !rateLimited(`fee-alert:${g.pay.id}`, 1, 60 * 60_000)) {
      await notifyAdmins('Online payment failed', `${g.pay.prospect.firstName} ${g.pay.prospect.lastName} tried to pay their coach fee online, but Invo refused to start the checkout. Check the Invo settings, or contact them and mark it received.`, g.pay.prospectId).catch(() => {})
    }
    return { ok: false, error: e instanceof CheckoutError ? e.safeMessage : 'We could not start the payment. Please try again in a minute.' }
  }
}

/** Back from checkout with "cancelled": the 30-minute hold ends now. */
export async function coachFeeCheckoutCancelled(): Promise<void> {
  const g = await myOpenFee()
  if ('error' in g) return
  const { endHoldOnCancel } = await import('@/lib/discounts/server')
  await endHoldOnCancel(g.pay.id)
}
