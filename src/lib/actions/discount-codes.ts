'use server'

/**
 * Staff side of discount codes and fees: /admin/discount-codes, "Give a discount" on the coach record,
 * removing a code from a waiting payment, and recording a refund made by hand.
 * ADMIN only, never while viewing as someone, every change audit-logged.
 */
import { z } from 'zod'
import { revalidatePath } from 'next/cache'
import { Prisma } from '@prisma/client'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { GET_INVOLVED_ROLES } from '@/lib/get-involved/core'
import { chicagoEndOfDay, codeEditProblem, countsTowardLimit, normalizeCode, staffCodeProblem } from '@/lib/discounts/core'
import { applyCode, lockCode, newAppCode, removeCode } from '@/lib/discounts/server'
import { settleCoachFee } from '@/lib/coach-fee/server'

type Result = { success: true; message: string; code?: string } | { error: string }

async function requireAdmin() {
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN') return { error: 'Unauthorized' as const }
  if (session.user.isImpersonating) return { error: 'Switch back to your admin account first.' as const }
  return { session }
}

function refresh(prospectId?: string | null) {
  revalidatePath('/admin/discount-codes')
  revalidatePath('/admin/journey-payments')
  if (prospectId) revalidatePath(`/admin/prospects/${prospectId}`)
  revalidatePath('/admin/coaches/[id]', 'page')
}

const audit = (userId: string, action: string, entityType: string, entityId: string, details: unknown) =>
  prisma.auditLog.create({ data: { userId, action, entityType, entityId, details: JSON.stringify(details) } }).catch(() => {})

const kindValue = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('PERCENT'), value: z.number().int().min(1, 'Percent must be 1 to 100.').max(100, 'Percent must be 1 to 100.') }),
  z.object({ kind: z.literal('AMOUNT'), value: z.number().int().min(1, 'Enter an amount.').max(10_000_000) }),
  z.object({ kind: z.literal('FULL'), value: z.number().int().optional().default(0) }),
])
const REASONS = ['SCHOLARSHIP', 'PARTNER', 'EVENT', 'STAFF', 'OTHER'] as const
const ROLES = GET_INVOLVED_ROLES as unknown as [string, ...string[]]

const codeSchema = z.object({
  code: z.string().trim().max(40).optional().default(''),
  reason: z.enum(REASONS),
  note: z.string().trim().max(1000).optional().default(''),
  roles: z.array(z.enum(ROLES)).min(1, 'Pick at least one role.').max(20),
  endsAt: z.string().trim().max(40).nullable().optional(),
  maxUses: z.number().int().min(1, 'At least 1 use.').max(100_000),
}).and(kindValue)

/** The date box gives "YYYY-MM-DD": the code works to the end of that day in Chicago. */
function endDate(s: string | null | undefined): Date | null | 'bad' {
  if (!s) return null
  return chicagoEndOfDay(s) ?? 'bad'
}

export async function createDiscountCode(input: unknown): Promise<Result> {
  const g = await requireAdmin()
  if ('error' in g) return { error: g.error as string }
  const parsed = codeSchema.safeParse(input)
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Please check the form.' }
  const d = parsed.data
  const ends = endDate(d.endsAt)
  if (ends === 'bad') return { error: 'Please check the end date.' }
  let code = normalizeCode(d.code)
  if (code) {
    const problem = staffCodeProblem(code)
    if (problem) return { error: problem }
    if (await prisma.discountCode.findUnique({ where: { code }, select: { id: true } })) return { error: 'That code already exists. Pick another, or leave it empty and the app will make one.' }
  } else {
    code = await newAppCode()
  }
  const row = await prisma.discountCode.create({
    data: { code, kind: d.kind, value: d.kind === 'FULL' ? 0 : d.value, reason: d.reason, note: d.note || null, roles: d.roles as never, endsAt: ends, maxUses: d.maxUses, createdById: g.session.user.id },
  }).catch((e) => {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return null
    throw e
  })
  if (!row) return { error: 'That code already exists. Pick another.' }
  await audit(g.session.user.id, 'DISCOUNT_CODE_CREATED', 'DiscountCode', row.id, { code, kind: d.kind, value: row.value, reason: d.reason, roles: d.roles, maxUses: d.maxUses, endsAt: ends })
  refresh()
  return { success: true, message: `Code ${code} saved.`, code }
}

const updateSchema = codeSchema.and(z.object({ active: z.boolean() }))

export async function updateDiscountCode(id: string, input: unknown): Promise<Result> {
  const g = await requireAdmin()
  if ('error' in g) return { error: g.error as string }
  const parsed = updateSchema.safeParse(input)
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Please check the form.' }
  const d = parsed.data
  const ends = endDate(d.endsAt)
  if (ends === 'bad') return { error: 'Please check the end date.' }
  const value = d.kind === 'FULL' ? 0 : d.value
  // Under the code row lock, so a hold can't start between the check and the write.
  const r = await prisma.$transaction(async (tx) => {
    const found = await tx.discountCode.findUnique({ where: { id: String(id) }, select: { id: true } })
    if (!found) return { error: 'Code not found.' } as const
    await lockCode(tx, found.id)
    const row = await tx.discountCode.findUniqueOrThrow({ where: { id: found.id }, include: { uses: { select: { status: true, heldUntil: true } } } })
    const usedSoFar = row.uses.filter((u) => countsTowardLimit(u, new Date())).length
    const changed = row.kind !== d.kind || row.value !== value || [...row.roles].sort().join() !== [...d.roles].sort().join() || row.reason !== d.reason
    const problem = codeEditProblem(usedSoFar, { kindOrValueOrRolesChanged: changed, maxUses: d.maxUses })
    if (problem) return { error: problem } as const
    await tx.discountCode.update({
    where: { id: row.id },
    data: usedSoFar > 0
      ? { active: d.active, endsAt: ends, maxUses: d.maxUses, note: d.note || null }
      : { kind: d.kind, value, reason: d.reason, roles: d.roles as never, active: d.active, endsAt: ends, maxUses: d.maxUses, note: d.note || null },
    })
    return { row, usedSoFar }
  })
  if ('error' in r) return { error: r.error as string }
  const { row, usedSoFar } = r
  await audit(g.session.user.id, 'DISCOUNT_CODE_UPDATED', 'DiscountCode', row.id, { code: row.code, active: d.active, endsAt: ends, maxUses: d.maxUses, ...(usedSoFar ? {} : { kind: d.kind, value, roles: d.roles, reason: d.reason }) })
  refresh()
  return { success: true, message: `Code ${row.code} updated.` }
}

export async function setDiscountCodeActive(id: string, active: boolean): Promise<Result> {
  const g = await requireAdmin()
  if ('error' in g) return { error: g.error as string }
  const row = await prisma.discountCode.findUnique({ where: { id: String(id) }, select: { id: true, code: true } })
  if (!row) return { error: 'Code not found.' }
  await prisma.discountCode.update({ where: { id: row.id }, data: { active: !!active } })
  await audit(g.session.user.id, active ? 'DISCOUNT_CODE_ON' : 'DISCOUNT_CODE_OFF', 'DiscountCode', row.id, { code: row.code })
  refresh()
  return { success: true, message: `Code ${row.code} is ${active ? 'on' : 'off'}. ${active ? '' : 'Checkouts already open with it are still honoured.'}`.trim() }
}

export async function deleteDiscountCode(id: string): Promise<Result> {
  const g = await requireAdmin()
  if ('error' in g) return { error: g.error as string }
  // Checked inside the code row lock, so a hold can't start between the check and the delete. Any hold at all
  // (even a lapsed one) blocks it: deleting would quietly change the price someone was shown.
  const r = await prisma.$transaction(async (tx) => {
    const row = await tx.discountCode.findUnique({ where: { id: String(id) }, select: { id: true, code: true } })
    if (!row) return { error: 'Code not found.' } as const
    await lockCode(tx, row.id)
    const inUse = await tx.discountUse.count({ where: { codeId: row.id, status: { in: ['HELD', 'USED'] } } })
    if (inUse) return { error: "A code that has been used, or is on someone's fee, can't be deleted. Turn it off instead." } as const
    await tx.discountCode.delete({ where: { id: row.id } })
    return { row }
  })
  if ('error' in r) return { error: r.error as string }
  const row = r.row
  await audit(g.session.user.id, 'DISCOUNT_CODE_DELETED', 'DiscountCode', row.id, { code: row.code })
  refresh()
  return { success: true, message: `Code ${row.code} deleted.` }
}

const giveSchema = z.object({
  prospectId: z.string().min(1).max(100),
  reason: z.enum(REASONS),
  note: z.string().trim().max(1000).optional().default(''),
}).and(kindValue)

/**
 * Coach record: "Give a discount". Makes a one-use code for this person only and applies it to their fee
 * (the coach types nothing). The whole fee = the waiver: settled at once. Not once the fee is paid.
 */
export async function giveCoachDiscount(input: unknown): Promise<Result> {
  const g = await requireAdmin()
  if ('error' in g) return { error: g.error as string }
  const parsed = giveSchema.safeParse(input)
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Please check the form.' }
  const d = parsed.data
  const pay = await prisma.prospectPayment.findFirst({ where: { prospectId: d.prospectId, dueAfterJoin: true }, include: { prospect: { select: { firstName: true } } } })
  if (!pay || !pay.journeyRole) return { error: 'This coach has no coach fee.' }
  if (pay.status !== 'PENDING') return { error: 'The fee is already settled, so a discount can no longer be given.' }
  const code = await newAppCode()
  const row = await prisma.discountCode.create({
    data: { code, kind: d.kind, value: d.kind === 'FULL' ? 0 : d.value, reason: d.reason, note: d.note || null, roles: [pay.journeyRole], maxUses: 1, createdById: g.session.user.id, givenToProspectId: d.prospectId },
  })
  // Held with no end (staff gave it): it stays on until the fee is settled or staff remove it.
  const r = await applyCode({ paymentId: pay.id, prospectId: d.prospectId, role: pay.journeyRole }, code, { online: false })
  if (!r.ok) {
    await prisma.discountCode.delete({ where: { id: row.id } }).catch(() => {})
    return { error: 'The discount could not be applied. Please reload and try again.' }
  }
  await audit(g.session.user.id, 'COACH_DISCOUNT_GIVEN', 'Prospect', d.prospectId, { code, kind: d.kind, value: row.value, reason: d.reason, dueCents: r.price.dueCents })
  let message = `Discount applied. ${pay.prospect.firstName}'s fee is now $${(r.price.dueCents / 100).toFixed(2)}.`
  if (r.price.dueCents === 0) {
    const s = await settleCoachFee(pay.id, { method: 'COVERED', reference: `Waived by staff (${d.reason.toLowerCase()})`, byUserId: g.session.user.id })
    message = s.ok ? `Fee waived. ${pay.prospect.firstName} has nothing to pay and has been emailed.` : `Discount applied, but the fee could not be closed: ${s.error}`
  }
  refresh(d.prospectId)
  return { success: true, message }
}

/** Staff remove the code held on a waiting payment (manual path): back to the full price. */
export async function removePaymentDiscount(paymentId: string): Promise<Result> {
  const g = await requireAdmin()
  if ('error' in g) return { error: g.error as string }
  const pay = await prisma.prospectPayment.findUnique({ where: { id: String(paymentId) }, select: { id: true, prospectId: true, status: true } })
  if (!pay || pay.status !== 'PENDING') return { error: 'This payment is not waiting.' }
  await removeCode(pay.id)
  await audit(g.session.user.id, 'PAYMENT_DISCOUNT_REMOVED', 'Prospect', pay.prospectId, { paymentId: pay.id })
  refresh(pay.prospectId)
  return { success: true, message: 'Code removed. The full fee is due again.' }
}

const refundSchema = z.object({ paymentId: z.string().min(1).max(100), reason: z.string().trim().min(3, 'Say why, in a few words.').max(1000) })

/**
 * "Record a refund": the money was sent back outside the app. Marks the payment REFUNDED; the discount use
 * stays USED, the login is not removed, Ready doesn't change, and no money moves through the app.
 */
export async function recordRefund(input: unknown): Promise<Result> {
  const g = await requireAdmin()
  if ('error' in g) return { error: g.error as string }
  const parsed = refundSchema.safeParse(input)
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Please check the form.' }
  const pay = await prisma.prospectPayment.findUnique({ where: { id: parsed.data.paymentId }, select: { id: true, prospectId: true, status: true, method: true, amountDueCents: true, amount: true, journeyRole: true } })
  if (!pay || !pay.journeyRole) return { error: 'Payment not found.' }
  if (pay.status !== 'COMPLETED') return { error: 'Only a paid fee can be refunded.' }
  const paid = pay.amountDueCents ?? Math.round(Number(pay.amount) * 100)
  if (pay.method === 'COVERED' || paid === 0) return { error: 'Nothing was paid, so there is nothing to refund.' }
  const r = await prisma.prospectPayment.updateMany({
    where: { id: pay.id, status: 'COMPLETED' },
    data: { status: 'REFUNDED', refundedAt: new Date(), refundedById: g.session.user.id, refundReason: parsed.data.reason },
  })
  if (!r.count) return { error: 'This payment just changed. Please reload.' }
  await audit(g.session.user.id, 'PAYMENT_REFUND_RECORDED', 'Prospect', pay.prospectId, { paymentId: pay.id, paidCents: paid, reason: parsed.data.reason })
  refresh(pay.prospectId)
  return { success: true, message: 'Refund recorded. Their login and coach path are unchanged.' }
}
