/**
 * Discount codes on a payment (server only, NOT 'use server': nothing here is a public endpoint).
 *
 * Every claim runs in one transaction and takes row locks in ONE fixed order: the payment row first,
 * then the code row (SELECT ... FOR UPDATE), so two claims can never deadlock. Limits are counted
 * inside the code lock (USED + unexpired HELD), so two people can't both take the last use.
 * Rules (amounts, who may use a code) are pure, in ./core.ts.
 */
import crypto from 'crypto'
import { Prisma } from '@prisma/client'
import prisma from '@/lib/prisma'
import {
  CodeFacts, HOLD_MINUTES, MAX_TRIES, Price, Refusal, TRY_WINDOW_MS, UseFacts,
  codeRefusal, countsTowardLimit, discountFor, normalizeCode, priceAfter,
} from './core'

type Tx = Prisma.TransactionClient

export async function lockPayment(tx: Tx, paymentId: string) {
  await tx.$queryRaw`SELECT id FROM prospect_payments WHERE id = ${paymentId} FOR UPDATE`
}
export async function lockCode(tx: Tx, codeId: string) {
  await tx.$queryRaw`SELECT id FROM discount_codes WHERE id = ${codeId} FOR UPDATE`
}

const useSelect = { status: true, heldUntil: true, paymentId: true, prospectId: true } as const

/** The payment's list price in cents (older rows have only `amount`). */
export function listCentsOf(p: { listPriceCents: number | null; amount: Prisma.Decimal | number }): number {
  return p.listPriceCents ?? Math.round(Number(p.amount) * 100)
}

/** Write the amounts onto the payment (amount stays in step for older screens and the fallback webhook match). */
function amountData(price: Price) {
  return { listPriceCents: price.listCents, discountCents: price.discountCents, amountDueCents: price.dueCents, amount: new Prisma.Decimal(price.dueCents).div(100) }
}

export interface PaymentCtx { paymentId: string; prospectId: string; role: string }
export type ApplyResult = { ok: true; price: Price; useId: string } | { ok: false; why: Refusal | 'UNKNOWN' | 'NOT_OPEN' }

/**
 * Apply a code to an open one-time payment. Holds a use: for HOLD_MINUTES when the person will pay online,
 * with no end on the manual path (held until staff record the payment or remove the code).
 * A different code already on the payment is released.
 */
export async function applyCode(ctx: PaymentCtx, raw: string, opts: { online: boolean; now?: Date; tx?: Tx }): Promise<ApplyResult> {
  const now = opts.now ?? new Date()
  const run = async (tx: Tx): Promise<ApplyResult> => {
    await lockPayment(tx, ctx.paymentId)
    const pay = await tx.prospectPayment.findUnique({ where: { id: ctx.paymentId } })
    if (!pay || pay.prospectId !== ctx.prospectId || pay.status !== 'PENDING' || pay.billing !== 'ONE_TIME') return { ok: false, why: 'NOT_OPEN' }
    const code = await tx.discountCode.findUnique({ where: { code: normalizeCode(raw) } })
    if (!code) return { ok: false, why: 'UNKNOWN' }
    await lockCode(tx, code.id)
    const uses = await tx.discountUse.findMany({ where: { codeId: code.id }, select: useSelect })
    const why = codeRefusal(code as CodeFacts, { role: ctx.role, prospectId: ctx.prospectId, paymentId: ctx.paymentId, now }, uses as UseFacts[])
    if (why) return { ok: false, why }
    const list = listCentsOf(pay)
    const price = priceAfter(list, discountFor(code.kind, code.value, list))
    const heldUntil = opts.online ? new Date(now.getTime() + HOLD_MINUTES * 60_000) : null
    await tx.discountUse.updateMany({ where: { paymentId: pay.id, status: 'HELD', codeId: { not: code.id } }, data: { status: 'RELEASED', releasedAt: now } })
    const mine = await tx.discountUse.findFirst({ where: { paymentId: pay.id, codeId: code.id, status: 'HELD' }, select: { id: true } })
    const values = { heldUntil, listPriceCents: price.listCents, discountCents: price.discountCents, amountDueCents: price.dueCents }
    const use = mine
      ? await tx.discountUse.update({ where: { id: mine.id }, data: values, select: { id: true } })
      : await tx.discountUse.create({ data: { codeId: code.id, paymentId: pay.id, prospectId: ctx.prospectId, status: 'HELD', ...values }, select: { id: true } })
    await tx.prospectPayment.update({ where: { id: pay.id }, data: amountData(price) })
    return { ok: true, price, useId: use.id }
  }
  return opts.tx ? run(opts.tx) : prisma.$transaction(run)
}

/** Remove the code: release any hold and go back to the list price. Only while the payment is open. */
export async function removeCode(paymentId: string, now = new Date()): Promise<{ ok: boolean }> {
  return prisma.$transaction(async (tx) => {
    await lockPayment(tx, paymentId)
    const pay = await tx.prospectPayment.findUnique({ where: { id: paymentId } })
    if (!pay || pay.status !== 'PENDING') return { ok: false }
    await tx.discountUse.updateMany({ where: { paymentId, status: 'HELD' }, data: { status: 'RELEASED', releasedAt: now } })
    await tx.prospectPayment.update({ where: { id: paymentId }, data: amountData(priceAfter(listCentsOf(pay), 0)) })
    return { ok: true }
  })
}

export type CheckoutPrep =
  | { ok: true; dueCents: number; listCents: number; discountCents: number; useId: string | null; attempt: { id: string; clientRequestId: string } | null }
  | { ok: false; why: 'NOT_OPEN' | 'CODE_DROPPED' }
  /** The price about to be charged is higher than the one the person was shown (code changed or gone): the row now shows the new price; nothing was opened. */
  | { ok: false; why: 'PRICE_CHANGED'; dueCents: number }

/**
 * "Pay" was tapped. Renews the hold (an expired hold is claimed again like a new use, so an ended,
 * turned-off or used-up code is dropped and the person is told), and for an online payment with something
 * to pay records a PaymentAttempt with the exact amount: the webhook accepts that attempt's amount.
 * An unexpired hold is honoured even if the code has since been turned off or ended (open checkout).
 */
export async function prepareCheckout(paymentId: string, opts: { online: boolean; newClientRequestId: (paymentId: string) => string; now?: Date }): Promise<CheckoutPrep> {
  const now = opts.now ?? new Date()
  return prisma.$transaction(async (tx) => {
    await lockPayment(tx, paymentId)
    const pay = await tx.prospectPayment.findUnique({ where: { id: paymentId } })
    if (!pay || pay.status !== 'PENDING') return { ok: false as const, why: 'NOT_OPEN' as const }
    const list = listCentsOf(pay)
    // What the person was last shown (the row's amounts): never charge more than this without telling them.
    const shownCents = pay.amountDueCents ?? list
    let held = await tx.discountUse.findFirst({ where: { paymentId, status: 'HELD' }, orderBy: { createdAt: 'desc' }, include: { code: true } })
    let codeOff = held ? held.discountCents : 0
    if (held && held.heldUntil && held.heldUntil.getTime() <= now.getTime()) {
      await lockCode(tx, held.codeId)
      const uses = await tx.discountUse.findMany({ where: { codeId: held.codeId }, select: useSelect })
      const why = codeRefusal(held.code as CodeFacts, { role: pay.journeyRole ?? '', prospectId: pay.prospectId, paymentId, now }, uses as UseFacts[])
      if (why) {
        await tx.discountUse.update({ where: { id: held.id }, data: { status: 'RELEASED', releasedAt: now } })
        await tx.prospectPayment.update({ where: { id: paymentId }, data: amountData(priceAfter(list, 0)) })
        return { ok: false as const, why: 'CODE_DROPPED' as const }
      }
      // A lapsed hold is a new claim: the price comes from the code as it is now (it may have been corrected).
      const fresh = priceAfter(list, discountFor(held.code.kind, held.code.value, list))
      codeOff = fresh.discountCents
      await tx.discountUse.update({ where: { id: held.id }, data: { listPriceCents: fresh.listCents, discountCents: fresh.discountCents, amountDueCents: fresh.dueCents } })
    }
    const price = held ? priceAfter(list, codeOff) : priceAfter(list, 0)
    if (price.dueCents > shownCents) {
      // The code was corrected or removed since they looked: show the new price first, open nothing.
      await tx.prospectPayment.update({ where: { id: paymentId }, data: amountData(price) })
      return { ok: false as const, why: 'PRICE_CHANGED' as const, dueCents: price.dueCents }
    }
    const heldUntil = opts.online ? new Date(now.getTime() + HOLD_MINUTES * 60_000) : null
    if (held) held = { ...held, ...(await tx.discountUse.update({ where: { id: held.id }, data: { heldUntil } })) }
    await tx.prospectPayment.update({ where: { id: paymentId }, data: amountData(price) })
    let attempt: { id: string; clientRequestId: string } | null = null
    if (opts.online && price.dueCents > 0) {
      const clientRequestId = opts.newClientRequestId(paymentId)
      attempt = await tx.paymentAttempt.create({ data: { paymentId, clientRequestId, amountCents: price.dueCents, discountUseId: held?.id ?? null }, select: { id: true, clientRequestId: true } })
    }
    return { ok: true as const, dueCents: price.dueCents, listCents: price.listCents, discountCents: price.discountCents, useId: held?.id ?? null, attempt }
  })
}

export interface Settled { listCents: number; discountCents: number; paidCents: number; codeId: string | null; overLimit: boolean }

/**
 * Inside the transaction that marks the payment paid: the attempt's use (or, with no attempt, the use held on
 * the payment) becomes USED, any other hold is released, and the payment's amounts become what was really
 * paid. A paid webhook after the hold ended, or after the code was turned off or used up, is still honoured:
 * `overLimit` tells the caller to alert admins. Never refuses someone who has paid.
 */
export async function settleDiscount(tx: Tx, paymentId: string, opts: { attemptId?: string | null; now?: Date } = {}): Promise<Settled> {
  const now = opts.now ?? new Date()
  await lockPayment(tx, paymentId)
  const pay = await tx.prospectPayment.findUniqueOrThrow({ where: { id: paymentId } })
  const list = listCentsOf(pay)
  const attempt = opts.attemptId ? await tx.paymentAttempt.findUnique({ where: { id: opts.attemptId } }) : null
  const useId = attempt ? attempt.discountUseId : (await tx.discountUse.findFirst({ where: { paymentId, status: 'HELD' }, orderBy: { createdAt: 'desc' }, select: { id: true } }))?.id ?? null
  let codeId: string | null = null
  let overLimit = false
  let discount = 0
  if (useId) {
    const use = await tx.discountUse.findUnique({ where: { id: useId }, include: { code: true } })
    if (use) {
      codeId = use.codeId
      discount = use.discountCents
      await lockCode(tx, use.codeId)
      const others = await tx.discountUse.findMany({ where: { codeId: use.codeId, id: { not: use.id } }, select: useSelect })
      const live = others.filter((u) => countsTowardLimit(u, now)).length
      // A hold that was still valid is an open checkout: honoured quietly even if the code was turned off or ended since.
      // A lapsed or removed hold that is paid anyway is honoured too, but admins are told when it breaks a rule.
      const holdValid = use.status === 'HELD' && countsTowardLimit(use, now)
      const codeClosed = !use.code.active || (!!use.code.endsAt && use.code.endsAt.getTime() <= now.getTime())
      overLimit = live + 1 > use.code.maxUses || (!holdValid && codeClosed)
      await tx.discountUse.update({ where: { id: use.id }, data: { status: 'USED', usedAt: now, heldUntil: null } })
    }
  }
  await tx.discountUse.updateMany({ where: { paymentId, status: 'HELD', ...(useId ? { id: { not: useId } } : {}) }, data: { status: 'RELEASED', releasedAt: now } })
  const paid = attempt ? attempt.amountCents : priceAfter(list, discount).dueCents
  if (attempt) await tx.paymentAttempt.update({ where: { id: attempt.id }, data: { paidAt: now } })
  await tx.prospectPayment.update({ where: { id: paymentId }, data: { listPriceCents: list, discountCents: Math.max(0, list - paid), amountDueCents: paid, amount: new Prisma.Decimal(paid).div(100) } })
  return { listCents: list, discountCents: Math.max(0, list - paid), paidCents: paid, codeId, overLimit }
}

/** Not a fit (or the person is closed): release their holds so the uses go back. */
export async function releaseHoldsFor(prospectId: string, now = new Date()) {
  await prisma.discountUse.updateMany({ where: { prospectId, status: 'HELD' }, data: { status: 'RELEASED', releasedAt: now } })
}

/** Back from checkout with "cancelled": the 30-minute hold ends now (the code stays on the payment and is claimed again on Pay). */
export async function endHoldOnCancel(paymentId: string, now = new Date()) {
  await prisma.discountUse.updateMany({ where: { paymentId, status: 'HELD', heldUntil: { gt: now } }, data: { heldUntil: now } })
}

// ---------- failed tries (the in-memory limiter is per server, so failures are also kept here) ----------

export async function tooManyTries(keys: string[], now = new Date()): Promise<boolean> {
  const since = new Date(now.getTime() - TRY_WINDOW_MS)
  for (const key of keys) {
    if ((await prisma.discountCodeTry.count({ where: { key, createdAt: { gte: since } } })) >= MAX_TRIES) return true
  }
  return false
}
export async function recordFailedTry(keys: string[]) {
  await prisma.discountCodeTry.createMany({ data: keys.map((key) => ({ key: key.slice(0, 120) })) }).catch(() => {})
}

/** A unique app-made code (crypto random, no look-alikes). */
export async function newAppCode(tx: Tx | typeof prisma = prisma): Promise<string> {
  const { generateCode } = await import('./core')
  for (let i = 0; i < 5; i++) {
    const c = generateCode((n) => crypto.randomInt(n))
    if (!(await tx.discountCode.findUnique({ where: { code: c }, select: { id: true } }))) return c
  }
  throw new Error('Could not make a unique code')
}

/**
 * A person typed a code (Join page or coach fee card). Limits per person and per IP (memory and database),
 * then applyCode. Every failure returns the same CODE_NOT_WORKING line; failures are recorded.
 */
export const GIVEN_BY_TEAM = 'This discount was given to you by our team, so it stays on.'

export async function typedCode(input: { raw: string; ctx: PaymentCtx; ip: string; online: boolean }): Promise<{ ok: true; price: Price } | { ok: false; error: string }> {
  const { CODE_NOT_WORKING, TOO_MANY_TRIES } = await import('./core')
  const { rateLimited } = await import('@/lib/get-involved/server')
  const keys = [`p:${input.ctx.prospectId}`, `ip:${input.ip}`]
  if (rateLimited(`code:${input.ip}`, 30, TRY_WINDOW_MS) || rateLimited(`code-p:${input.ctx.prospectId}`, 15, TRY_WINDOW_MS) || (await tooManyTries(keys))) {
    return { ok: false, error: TOO_MANY_TRIES }
  }
  // A discount the team gave this person stays on: typing another code can't replace it.
  const given = await prisma.discountUse.findFirst({ where: { paymentId: input.ctx.paymentId, status: 'HELD', code: { givenToProspectId: input.ctx.prospectId } }, select: { id: true } })
  if (given) return { ok: false, error: GIVEN_BY_TEAM }
  const code = normalizeCode(input.raw)
  if (!code) return { ok: false, error: CODE_NOT_WORKING }
  const r = await applyCode(input.ctx, code, { online: input.online })
  if (!r.ok) {
    await recordFailedTry(keys)
    return { ok: false, error: CODE_NOT_WORKING }
  }
  return { ok: true, price: r.price }
}
