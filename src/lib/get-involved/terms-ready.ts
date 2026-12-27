/**
 * Terms that still have [placeholder] text can't be accepted, for any role (QA / owner, 2026-12-27).
 * Only the terms themselves count: other role text (e.g. "[Who the ambassador role is for]") isn't shown
 * on Join, so it never blocks anyone. Server only, NOT 'use server'.
 * People who already accepted placeholder terms keep their login; admins see a count per role.
 */
import prisma from '@/lib/prisma'
import { hasPlaceholder } from './role-approval-core'
import { GET_INVOLVED_ROLES, GetInvolvedRoleValue } from './core'

export const TERMS_NOT_READY = "We're finishing the terms for this role. Our team will be in touch when they're ready."

export function termsNotReady(body: string | null | undefined): boolean {
  return !String(body ?? '').trim() || hasPlaceholder(body)
}

const NOTICE_TITLE = 'Terms not written yet'

/** Tell admins once per person that they're waiting on unwritten terms (links to Role Settings). Never throws. */
export async function noteWaitingForTerms(p: { id: string; firstName: string; lastName: string }, roleLabel: string): Promise<void> {
  try {
    const already = await prisma.adminNotification.findFirst({ where: { entityType: 'Prospect', entityId: p.id, title: NOTICE_TITLE }, select: { id: true } })
    if (already) return
    const admins = await prisma.user.findMany({ where: { role: 'ADMIN', status: 'ACTIVE' }, select: { id: true } })
    if (!admins.length) return
    await prisma.adminNotification.createMany({
      data: admins.map((a) => ({
        userId: a.id, type: 'PROSPECT_STATUS_CHANGED' as const, title: NOTICE_TITLE,
        message: `${p.firstName} ${p.lastName} is waiting to join as ${roleLabel}, but the ${roleLabel} terms aren't written yet.`,
        entityType: 'Prospect', entityId: p.id, actionUrl: '/admin/role-settings',
      })),
    })
  } catch (e) {
    console.error('[GET-INVOLVED] terms notice failed', e)
  }
}

/** People at the Join step for this role (terms not accepted, no login): who to send fresh links once terms are written. */
export async function waitingToJoin(role: GetInvolvedRoleValue) {
  return prisma.prospect.findMany({
    where: { journeyRole: role, status: 'ORIENTATION_COMPLETED', roleTermsAcceptedAt: null, userId: null, journeyToken: { not: null } },
    select: { id: true, firstName: true, lastName: true, email: true },
    orderBy: { createdAt: 'asc' },
    take: 200,
  })
}

/** Per role: how many people accepted a version of the terms that still had [placeholder] text. */
export async function acceptedPlaceholderCounts(): Promise<Record<string, number>> {
  const versions = await prisma.getInvolvedRoleTerms.findMany({ select: { id: true, role: true, body: true } })
  const bad = versions.filter((v) => termsNotReady(v.body))
  const out: Record<string, number> = Object.fromEntries(GET_INVOLVED_ROLES.map((r) => [r, 0]))
  if (!bad.length) return out
  const rows = await prisma.prospect.groupBy({ by: ['acceptedTermsId'], where: { acceptedTermsId: { in: bad.map((b) => b.id) } }, _count: { _all: true } })
  for (const r of rows) {
    const v = bad.find((b) => b.id === r.acceptedTermsId)
    if (v) out[v.role] = (out[v.role] ?? 0) + r._count._all
  }
  return out
}
