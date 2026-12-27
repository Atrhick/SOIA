/**
 * Parent consent, server side. Deliberately NOT 'use server': nothing here is a public endpoint.
 * The actions are in src/lib/actions/ambassador-consent.ts.
 */
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { sendEmail } from '@/lib/email'
import { personPath } from '@/lib/people/hub-core'
import { hashConsentToken, looksLikeToken, newConsentToken } from './core'
import { parentConsentRequestEmail } from './emails'

/** Starts (or restarts) a request inside the caller's transaction. Returns the raw token for the email. */
export async function openConsentRequest(tx: Prisma.TransactionClient, ambassadorId: string, now = new Date()): Promise<string> {
  const token = newConsentToken()
  await tx.ambassadorParentConsent.upsert({
    where: { ambassadorId },
    create: { ambassadorId, tokenHash: hashConsentToken(token), requestedAt: now },
    update: { tokenHash: hashConsentToken(token), requestedAt: now, declinedAt: null, closedAt: null, sendCount: { increment: 1 } },
  })
  return token
}

/** Emails the parent their link. Never throws; `sent` says whether the provider took it. */
export async function emailParentLink(ambassadorId: string, token: string): Promise<{ sent: boolean; to: string | null }> {
  const a = await prisma.ambassador.findUnique({
    where: { id: ambassadorId },
    select: { firstName: true, parentFirstName: true, parentEmail: true, coach: { select: { firstName: true, lastName: true } } },
  })
  if (!a?.parentEmail) return { sent: false, to: null }
  const coachName = [a.coach?.firstName, a.coach?.lastName].filter(Boolean).join(' ') || null
  try {
    const r = await sendEmail({ to: a.parentEmail, ...parentConsentRequestEmail({ parentFirst: a.parentFirstName ?? '', childFirst: a.firstName, coachName, token }) })
    return { sent: r.sent, to: a.parentEmail }
  } catch {
    return { sent: false, to: a.parentEmail }
  }
}

/** Read-only, for the parent's page: opening the link (or an email scanner fetching it) changes nothing. */
export async function loadConsentPage(token: string) {
  if (!looksLikeToken(token)) return null
  return prisma.ambassadorParentConsent.findUnique({
    where: { tokenHash: hashConsentToken(token) },
    select: {
      requestedAt: true, givenAt: true, declinedAt: true, closedAt: true, tokenHash: true,
      ambassador: { select: { firstName: true, parentFirstName: true, parentLastName: true, parentRelationship: true, coach: { select: { firstName: true, lastName: true } } } },
    },
  })
}

/** Bell notices to the ambassador's coach and every active admin (never the young person or the parent). */
export async function noticeToTeam(ambassadorId: string, title: string, message: string) {
  const a = await prisma.ambassador.findUnique({ where: { id: ambassadorId }, select: { userId: true, coach: { select: { userId: true } } } })
  const admins = await prisma.user.findMany({ where: { status: 'ACTIVE', OR: [{ role: 'ADMIN' }, { extraRoles: { has: 'ADMIN' } }] }, select: { id: true } })
  const adminIds = new Set(admins.map((u) => u.id))
  const adminUrl = a?.userId ? personPath(a.userId) : '/admin/ambassadors'
  const rows = Array.from(adminIds).map((userId) => ({ userId, url: adminUrl }))
  if (a?.coach?.userId && !adminIds.has(a.coach.userId)) rows.push({ userId: a.coach.userId, url: '/coach/my-team' })
  if (!rows.length) return
  await prisma.adminNotification.createMany({
    data: rows.map(({ userId, url }) => ({ userId, type: 'PARENT_CONSENT' as const, title, message, entityType: 'Ambassador', entityId: ambassadorId, actionUrl: url })),
  })
}
