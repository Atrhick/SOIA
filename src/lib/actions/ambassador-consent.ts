'use server'

/**
 * Parent consent for under-18 ambassadors made with the admin form. The parent's two buttons are public
 * (the token is the key); "Send again" is admins only. Rules in src/lib/ambassador-consent/core.ts.
 */
import { z } from 'zod'
import { revalidatePath } from 'next/cache'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { sendEmail } from '@/lib/email'
import { clientIp, rateLimited } from '@/lib/get-involved/server'
import { canResend, CONSENT_CLOSED_LINE, confirmOutcome, declineOutcome, hashConsentToken, looksLikeToken, RELATIONSHIPS, RESEND_MAX, RESEND_WINDOW_MS } from '@/lib/ambassador-consent/core'
import { emailParentLink, noticeToTeam, openConsentRequest } from '@/lib/ambassador-consent/server'
import { canSignInEmail } from '@/lib/ambassador-consent/emails'

type Result = { success: true } | { error: string }

const INVALID = 'This consent link is no longer valid.'
const EXPIRED = 'This consent link has expired. Please reply to our email and we will send a new one.'

const consentSchema = z.object({
  signature: z.string().trim().min(2, 'Please type your full name to sign').max(120),
  relationship: z.enum(RELATIONSHIPS),
  confirm: z.literal('on', { message: 'Please confirm you are the parent or legal guardian' }),
})

const rowByToken = (token: string) =>
  prisma.ambassadorParentConsent.findUnique({
    where: { tokenHash: hashConsentToken(token) },
    select: { id: true, ambassadorId: true, tokenHash: true, requestedAt: true, givenAt: true, declinedAt: true, closedAt: true },
  })

/** The parent's "I agree". Records consent with their typed name and relationship; safe to click twice. */
export async function confirmParentConsent(token: string, formData: FormData): Promise<Result> {
  if (rateLimited(`amb-consent:${await clientIp()}`, 20, 10 * 60_000)) return { error: 'Too many attempts. Please wait a few minutes.' }
  if (!looksLikeToken(token)) return { error: INVALID }
  const parsed = consentSchema.safeParse(Object.fromEntries(formData.entries()))
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Please check the form' }

  const row = await rowByToken(token)
  const now = new Date()
  const outcome = confirmOutcome(row, now)
  if (outcome === 'ALREADY_GIVEN') return { success: true }
  if (outcome === 'CLOSED') return { error: CONSENT_CLOSED_LINE }
  if (outcome === 'EXPIRED') return { error: EXPIRED }
  if (outcome !== 'OK' || !row) return { error: INVALID }

  // Guarded write: a second click, a decline or a new link committed meanwhile makes this a no-op.
  const done = await prisma.$transaction(async (tx) => {
    const r = await tx.ambassadorParentConsent.updateMany({
      where: { id: row.id, tokenHash: row.tokenHash, givenAt: null, declinedAt: null, closedAt: null },
      data: { givenAt: now, signature: parsed.data.signature, relationship: parsed.data.relationship },
    })
    if (r.count !== 1) return false
    await tx.ambassador.update({ where: { id: row.ambassadorId }, data: { parentalConsentGiven: true, parentalConsentDate: now } })
    return true
  })
  if (!done) {
    const again = await prisma.ambassadorParentConsent.findUnique({ where: { id: row.id }, select: { givenAt: true } })
    return again?.givenAt ? { success: true } : { error: INVALID }
  }

  const a = await prisma.ambassador.findUnique({ where: { id: row.ambassadorId }, select: { firstName: true, lastName: true, email: true, userId: true } })
  await prisma.auditLog.create({
    data: { userId: a?.userId ?? null, action: 'PARENT_CONSENT_GIVEN', entityType: 'Ambassador', entityId: row.ambassadorId, details: JSON.stringify({ signature: parsed.data.signature, relationship: parsed.data.relationship, at: now.toISOString() }) },
  }).catch(() => {})
  const name = a ? `${a.firstName} ${a.lastName}`.trim() : 'An ambassador'
  await noticeToTeam(row.ambassadorId, `${name}'s parent gave consent`, `${a?.firstName ?? 'They'} can sign in now.`).catch((e) => console.error('consent notice failed', e))
  if (a?.email) await sendEmail({ to: a.email, ...canSignInEmail({ firstName: a.firstName }) }).catch(() => {})
  return { success: true }
}

/** The parent's "No". Consent stays not given and sign-in stays off; the team is told. Nothing is deleted. */
export async function declineParentConsentForAmbassador(token: string): Promise<Result> {
  if (rateLimited(`amb-consent:${await clientIp()}`, 20, 10 * 60_000)) return { error: 'Too many attempts. Please wait a few minutes.' }
  if (!looksLikeToken(token)) return { error: INVALID }
  const row = await rowByToken(token)
  const now = new Date()
  const outcome = declineOutcome(row, now)
  if (outcome === 'ALREADY_DECLINED') return { success: true }
  if (outcome === 'ALREADY_GIVEN') return { error: 'Consent was already given. Reply to any of our emails to withdraw it.' }
  if (outcome === 'CLOSED') return { error: CONSENT_CLOSED_LINE }
  if (outcome === 'EXPIRED') return { error: EXPIRED }
  if (outcome !== 'OK' || !row) return { error: INVALID }
  const r = await prisma.ambassadorParentConsent.updateMany({ where: { id: row.id, tokenHash: row.tokenHash, givenAt: null, declinedAt: null, closedAt: null }, data: { declinedAt: now } })
  if (r.count !== 1) {
    const again = await prisma.ambassadorParentConsent.findUnique({ where: { id: row.id }, select: { declinedAt: true } })
    return again?.declinedAt ? { success: true } : { error: INVALID }
  }
  const a = await prisma.ambassador.findUnique({ where: { id: row.ambassadorId }, select: { firstName: true, lastName: true, userId: true } })
  await prisma.auditLog.create({ data: { userId: a?.userId ?? null, action: 'PARENT_CONSENT_DECLINED', entityType: 'Ambassador', entityId: row.ambassadorId, details: JSON.stringify({ at: now.toISOString() }) } }).catch(() => {})
  // No parent yes: first name only in the notice.
  const name = a?.firstName?.trim() || 'An ambassador'
  await noticeToTeam(row.ambassadorId, `${name}'s parent said no`, `${a?.firstName ?? 'They'} can't sign in. Nothing has been deleted.`).catch((e) => console.error('consent notice failed', e))
  return { success: true }
}

/** Admin "Send again": a new link (the old one stops working). Rate limited per ambassador. */
export async function resendParentConsent(
  ambassadorId: string,
  opts: { askAgainAfterNo?: boolean } = {},
): Promise<{ success: true; emailed: boolean; to: string | null } | { error: string; saidNoOn?: string }> {
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN') return { error: 'Unauthorized' }
  if (session.user.isImpersonating) return { error: 'You can’t do this while viewing as someone else.' }
  const id = String(ambassadorId ?? '')
  const row = await prisma.ambassadorParentConsent.findUnique({ where: { ambassadorId: id }, select: { givenAt: true, requestedAt: true, declinedAt: true, closedAt: true } })
  if (!row) return { error: 'This ambassador doesn’t have a parent consent request.' }
  if (row.closedAt && !row.givenAt) { const closed = canResend(row, new Date()); if (!closed.ok) return { error: closed.reason } }
  // Asking again after a "no" clears that answer, so the admin must confirm it first.
  if (row.declinedAt && !row.givenAt && !opts.askAgainAfterNo) return { error: 'The parent said no. Confirm that you want to ask them again.', saidNoOn: row.declinedAt.toISOString() }
  const check = canResend(row, new Date())
  if (!check.ok) return { error: check.reason }
  if (rateLimited(`amb-consent-resend:${id}`, RESEND_MAX, RESEND_WINDOW_MS)) return { error: 'That link has been sent several times this hour. Please try again later.' }
  const token = await prisma.$transaction((tx) => openConsentRequest(tx, id))
  const mail = await emailParentLink(id, token)
  await prisma.auditLog.create({ data: { userId: session.user.id, action: 'PARENT_CONSENT_RESENT', entityType: 'Ambassador', entityId: id, details: JSON.stringify({ emailed: mail.sent, afterNoOn: row.declinedAt?.toISOString() ?? null }) } }).catch(() => {})
  revalidatePath('/admin/ambassadors')
  return { success: true, emailed: mail.sent, to: mail.to }
}
