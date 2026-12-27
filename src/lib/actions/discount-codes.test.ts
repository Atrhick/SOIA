import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  session: null as null | { user: { id: string; role: string; isImpersonating?: boolean } },
  payment: null as null | Record<string, unknown>,
  inUse: 0,
  updates: [] as unknown[],
  audits: [] as unknown[],
  locked: false,
  deleted: false,
  tx: null as unknown,
}))
h.tx = {
  discountCode: { findUnique: async () => ({ id: 'c1', code: 'SPRING-26' }), delete: async () => { h.deleted = true } },
  discountUse: { count: async () => h.inUse },
}

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => h.session) }))
vi.mock('@/lib/discounts/server', () => ({ applyCode: vi.fn(), lockCode: vi.fn(async () => { h.locked = true }), newAppCode: vi.fn(async () => 'ACDEFGHJKM'), removeCode: vi.fn() }))
vi.mock('@/lib/coach-fee/server', () => ({ settleCoachFee: vi.fn() }))
vi.mock('@/lib/prisma', () => ({
  default: {
    prospectPayment: {
      findUnique: vi.fn(async () => h.payment),
      findFirst: vi.fn(async () => h.payment),
      updateMany: vi.fn(async (a: unknown) => { h.updates.push(a); return { count: 1 } }),
    },
    discountCode: { findUnique: vi.fn(async () => null), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
    discountUse: { updateMany: vi.fn() },
    $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn(h.tx)),
    auditLog: { create: vi.fn(async (a: unknown) => { h.audits.push(a); return {} }) },
  },
}))

import prisma from '@/lib/prisma'
import {
  createDiscountCode, deleteDiscountCode, giveCoachDiscount, recordRefund, removePaymentDiscount, setDiscountCodeActive, updateDiscountCode,
} from './discount-codes'

const admin = { user: { id: 'admin1', role: 'ADMIN' } }
const validCode = { kind: 'PERCENT', value: 20, reason: 'SCHOLARSHIP', roles: ['COACH'], maxUses: 1 }

beforeEach(() => {
  h.session = admin
  h.payment = null
  h.updates = []
  h.audits = []
  h.inUse = 0
  h.locked = false
  h.deleted = false
  vi.clearAllMocks()
})

describe('staff discount actions: admins only, never while viewing as someone', () => {
  const calls: [string, () => Promise<unknown>][] = [
    ['createDiscountCode', () => createDiscountCode(validCode)],
    ['updateDiscountCode', () => updateDiscountCode('c1', { ...validCode, active: true })],
    ['setDiscountCodeActive', () => setDiscountCodeActive('c1', false)],
    ['deleteDiscountCode', () => deleteDiscountCode('c1')],
    ['giveCoachDiscount', () => giveCoachDiscount({ prospectId: 'p1', kind: 'FULL', reason: 'STAFF' })],
    ['removePaymentDiscount', () => removePaymentDiscount('pay1')],
    ['recordRefund', () => recordRefund({ paymentId: 'pay1', reason: 'Changed their mind' })],
  ]
  for (const role of ['COACH', 'AMBASSADOR', 'SUB_ADMIN', 'PARENT']) {
    it(`a ${role} is refused by every one, and nothing is read or written`, async () => {
      h.session = { user: { id: 'u1', role } }
      for (const [, call] of calls) expect(await call()).toEqual({ error: 'Unauthorized' })
      expect(prisma.prospectPayment.findUnique).not.toHaveBeenCalled()
      expect(prisma.discountCode.create).not.toHaveBeenCalled()
      expect(prisma.prospectPayment.updateMany).not.toHaveBeenCalled()
    })
  }
  it('signed out: refused', async () => {
    h.session = null
    for (const [, call] of calls) expect(await call()).toEqual({ error: 'Unauthorized' })
  })
  it('an admin viewing as someone: refused', async () => {
    h.session = { user: { id: 'admin1', role: 'ADMIN', isImpersonating: true } }
    for (const [, call] of calls) expect(await call()).toEqual({ error: 'Switch back to your admin account first.' })
  })
})

describe('making codes', () => {
  it('percent over 100 is refused', async () => {
    expect(await createDiscountCode({ ...validCode, value: 150 })).toEqual({ error: 'Percent must be 1 to 100.' })
  })
  it('a role is needed', async () => {
    expect(await createDiscountCode({ ...validCode, roles: [] })).toEqual({ error: 'Pick at least one role.' })
  })
})

describe('Record a refund', () => {
  const paid = { id: 'pay1', prospectId: 'p1', status: 'COMPLETED', method: 'INVO', amountDueCents: 7900, amount: 79, journeyRole: 'COACH' }
  it('marks the payment REFUNDED with who, when and why; nothing else changes', async () => {
    h.payment = paid
    const r = await recordRefund({ paymentId: 'pay1', reason: 'Changed their mind before Practice night' })
    expect(r).toEqual({ success: true, message: 'Refund recorded. Their login and coach path are unchanged.' })
    const u = h.updates[0] as { where: unknown; data: Record<string, unknown> }
    expect(u.where).toEqual({ id: 'pay1', status: 'COMPLETED' })
    expect(Object.keys(u.data).sort()).toEqual(['refundReason', 'refundedAt', 'refundedById', 'status'])
    expect(u.data.status).toBe('REFUNDED')
    expect(u.data.refundedById).toBe('admin1')
    // The discount use stays USED: no discountUse write at all.
    expect(prisma.discountUse.updateMany).not.toHaveBeenCalled()
    expect((h.audits[0] as { data: { action: string } }).data.action).toBe('PAYMENT_REFUND_RECORDED')
  })
  it('needs a reason', async () => {
    h.payment = paid
    expect(await recordRefund({ paymentId: 'pay1', reason: '' })).toEqual({ error: 'Say why, in a few words.' })
  })
  it('refused when nothing was paid (covered) or not paid yet', async () => {
    h.payment = { ...paid, method: 'COVERED', amountDueCents: 0 }
    expect(await recordRefund({ paymentId: 'pay1', reason: 'whatever' })).toEqual({ error: 'Nothing was paid, so there is nothing to refund.' })
    h.payment = { ...paid, status: 'PENDING' }
    expect(await recordRefund({ paymentId: 'pay1', reason: 'whatever' })).toEqual({ error: 'Only a paid fee can be refunded.' })
  })
})

describe('Give a discount', () => {
  it('refused once the fee is settled', async () => {
    h.payment = { id: 'pay1', prospectId: 'p1', status: 'COMPLETED', journeyRole: 'COACH', prospect: { firstName: 'Ann' } }
    expect(await giveCoachDiscount({ prospectId: 'p1', kind: 'PERCENT', value: 20, reason: 'STAFF' })).toEqual({ error: 'The fee is already settled, so a discount can no longer be given.' })
  })
})

describe('deleting a code (QA 2)', () => {
  it('refused while any use is held (even a lapsed one) or used, checked under the code lock', async () => {
    h.inUse = 1
    expect(await deleteDiscountCode('c1')).toEqual({ error: "A code that has been used, or is on someone's fee, can't be deleted. Turn it off instead." })
    expect(h.locked).toBe(true)
    expect(h.deleted).toBe(false)
  })
  it('a code nobody has used or held can be deleted', async () => {
    expect(await deleteDiscountCode('c1')).toEqual({ success: true, message: 'Code SPRING-26 deleted.' })
    expect(h.deleted).toBe(true)
  })
})
