import { beforeEach, describe, expect, it, vi } from 'vitest'
// Pause (Release 3) is tested in pause-policy.test.ts and collaboration-minor.test.ts; nobody here is paused.
vi.mock('@/lib/coach-path/paused', () => ({ refuseIfPaused: async () => null, pausedRefusalFor: async () => null }))

// Who may send the parent the approval link from the call record, and the parent's form checks.
const { session, call, sent, approve } = vi.hoisted(() => ({
  session: { value: null as null | { user: Record<string, unknown> } },
  call: { value: { id: 'call1', hostId: 'u-host', prospectId: 'p1', status: 'KEPT' } as Record<string, unknown> | null },
  sent: [] as unknown[],
  approve: [] as unknown[],
}))
vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => session.value) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ default: { discoveryCall: { findUnique: async () => call.value } } }))
vi.mock('@/lib/get-involved/server', () => ({ clientIp: async () => '1.1.1.1', rateLimited: () => false }))
vi.mock('@/lib/get-involved/role-approval', () => ({
  sendRoleApproval: vi.fn(async (...a: unknown[]) => { sent.push(a); return { ok: true, emailed: true, fresh: true } }),
  approvalSummary: vi.fn(async () => ({ parentFirst: 'Pat', state: 'WAITING' })),
  recordApproval: vi.fn(async (...a: unknown[]) => { approve.push(a); return { ok: true } }),
  recordDecline: vi.fn(async () => ({ ok: true })),
}))

import { hostSendRoleApproval, parentApproveRole } from './role-approval'

const as = (user: Record<string, unknown>) => { session.value = { user } }
beforeEach(() => { sent.length = 0; approve.length = 0; call.value = { id: 'call1', hostId: 'u-host', prospectId: 'p1', status: 'KEPT' } })

describe('hostSendRoleApproval', () => {
  it('the coach hosting the call can send', async () => {
    as({ id: 'u-host', role: 'COACH' })
    expect(await hostSendRoleApproval('call1')).toMatchObject({ success: true, message: 'Sent. Ask Pat to open the email now.' })
    expect(sent).toHaveLength(1)
  })
  it('another coach, an ambassador, or anyone not signed in cannot', async () => {
    as({ id: 'u-other', role: 'COACH' }); expect(await hostSendRoleApproval('call1')).toHaveProperty('error')
    as({ id: 'u-amb', role: 'AMBASSADOR' }); expect(await hostSendRoleApproval('call1')).toHaveProperty('error')
    session.value = null; expect(await hostSendRoleApproval('call1')).toHaveProperty('error')
    expect(sent).toHaveLength(0)
  })
  it('an admin can, but not while viewing as someone', async () => {
    as({ id: 'u-admin', role: 'ADMIN' }); expect(await hostSendRoleApproval('call1')).toHaveProperty('success')
    as({ id: 'u-host', role: 'COACH', isImpersonating: true }); expect(await hostSendRoleApproval('call1')).toHaveProperty('error')
    expect(sent).toHaveLength(1)
  })
  it('only after the call is recorded as kept', async () => {
    as({ id: 'u-admin', role: 'ADMIN' }); call.value = { ...call.value, status: 'BOOKED' }
    expect(await hostSendRoleApproval('call1')).toEqual({ error: 'Record the call as kept first.' })
  })
})

describe('parentApproveRole', () => {
  const fd = (o: Record<string, string>) => { const f = new FormData(); Object.entries(o).forEach(([k, v]) => f.set(k, v)); return f }
  it('needs the tick and a typed name; the invite page is off unless ticked', async () => {
    expect(await parentApproveRole('t', fd({ signature: 'Pat Parent', relationship: 'Parent' }))).toHaveProperty('error')
    expect(await parentApproveRole('t', fd({ signature: '', relationship: 'Parent', confirm: 'on' }))).toHaveProperty('error')
    expect(await parentApproveRole('t', fd({ signature: 'Pat Parent', relationship: 'Parent', confirm: 'on' }))).toEqual({ success: true })
    expect(approve[0]).toEqual(['t', { signature: 'Pat Parent', relationship: 'Parent', publicInvitePage: false }])
    await parentApproveRole('t', fd({ signature: 'Pat Parent', relationship: 'Legal guardian', confirm: 'on', publicInvitePage: 'on' }))
    expect(approve[1]).toEqual(['t', { signature: 'Pat Parent', relationship: 'Legal guardian', publicInvitePage: true }])
  })
})
