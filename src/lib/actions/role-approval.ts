'use server'

/**
 * Release B: the parent approves a 17-and-under's role. Every export is a public endpoint.
 * - Host (ADMIN, or the COACH hosting the call; not while viewing as someone): send the link from the
 *   call record, and read its state (the record polls it while the parent is on the call).
 * - Parent (the token is the key, rate limited): yes or no on /role-approval/[token].
 * Rules: src/lib/get-involved/role-approval-core.ts; DB work: role-approval.ts.
 */
import { refuseIfPaused } from '@/lib/coach-path/paused'
import { z } from 'zod'
import { revalidatePath } from 'next/cache'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { clientIp, rateLimited } from '@/lib/get-involved/server'
import { RELATIONSHIPS } from '@/lib/get-involved/role-approval-core'
import { ApprovalSummary, approvalSummary, recordApproval, recordDecline, sendRoleApproval } from '@/lib/get-involved/role-approval'

type HostGuard = { ok: true; userId: string; prospectId: string; callId: string } | { ok: false; error: string }

async function hostOfCall(callId: unknown, opts: { write: boolean }): Promise<HostGuard> {
  const session = await auth()
  if (!session || (session.user.role !== 'ADMIN' && session.user.role !== 'COACH')) return { ok: false, error: 'Unauthorized' }
  if (opts.write && session.user.isImpersonating) return { ok: false, error: 'Switch back to your own account first.' }
  const call = await prisma.discoveryCall.findUnique({ where: { id: String(callId ?? '') }, select: { id: true, hostId: true, prospectId: true, status: true } })
  if (!call) return { ok: false, error: 'Call not found.' }
  if (session.user.role !== 'ADMIN' && call.hostId !== session.user.id) return { ok: false, error: 'You can only act on calls you host.' }
  if (call.status !== 'KEPT') return { ok: false, error: 'Record the call as kept first.' }
  return { ok: true, userId: session.user.id, prospectId: call.prospectId, callId: call.id }
}

/** The call record's "Send approval link to <parent> now" (and "Send again", "Ask again"). */
export async function hostSendRoleApproval(callId: string, opts: { askAgainAfterNo?: boolean } = {}):
  Promise<{ success: true; message: string; summary: ApprovalSummary | null } | { error: string; blockers?: string[] }> {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const g = await hostOfCall(callId, { write: true })
  if (!g.ok) return { error: g.error }
  if (rateLimited(`role-approval-host:${g.prospectId}`, 5, 60 * 60_000)) return { error: 'That link has been sent several times this hour. Please try again later.' }
  const r = await sendRoleApproval(g.prospectId, { byUserId: g.userId, source: 'HOST', askAgainAfterNo: opts.askAgainAfterNo === true })
  if (!r.ok) return { error: r.code === 'BLOCKED' ? 'The link can\'t be sent until Role Settings are finished:' : r.error, blockers: r.blockers }
  const summary = await approvalSummary(g.prospectId)
  revalidatePath(`/admin/discovery-calls/${g.callId}`)
  revalidatePath(`/coach/discovery-calls/${g.callId}`)
  revalidatePath(`/admin/prospects/${g.prospectId}`)
  const first = summary?.parentFirst || 'the parent'
  return { success: true, message: r.emailed ? `Sent. Ask ${first} to open the email now.` : `Saved, but the email didn't go through. Check ${first}'s email address on the prospect record.`, summary }
}

/** Polled by the call record every few seconds while waiting. Read-only. */
export async function hostRoleApprovalStatus(callId: string): Promise<{ summary: ApprovalSummary | null } | { error: string }> {
  const g = await hostOfCall(callId, { write: false })
  if (!g.ok) return { error: g.error }
  return { summary: await approvalSummary(g.prospectId) }
}

const approveSchema = z.object({
  signature: z.string().trim().min(2, 'Please type your full name to sign').max(120),
  relationship: z.enum(RELATIONSHIPS),
  confirm: z.literal('on', { message: 'Please tick the box to agree' }),
  publicInvitePage: z.literal('on').optional(),
})

/** The parent's "I agree". */
export async function parentApproveRole(token: string, formData: FormData): Promise<{ success: true } | { error: string }> {
  if (rateLimited(`role-approval:${await clientIp()}`, 20, 10 * 60_000)) return { error: 'Too many attempts. Please wait a few minutes.' }
  const parsed = approveSchema.safeParse(Object.fromEntries(formData.entries()))
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Please check the form' }
  const r = await recordApproval(String(token ?? ''), { signature: parsed.data.signature, relationship: parsed.data.relationship, publicInvitePage: parsed.data.publicInvitePage === 'on' })
  return r.ok ? { success: true } : { error: r.error }
}

/** The parent's "No". */
export async function parentDeclineRole(token: string): Promise<{ success: true } | { error: string }> {
  if (rateLimited(`role-approval:${await clientIp()}`, 20, 10 * 60_000)) return { error: 'Too many attempts. Please wait a few minutes.' }
  const r = await recordDecline(String(token ?? ''))
  return r.ok ? { success: true } : { error: r.error }
}
