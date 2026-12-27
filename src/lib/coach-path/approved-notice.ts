/**
 * Coach approved notice + the admins' final-check bell (server only, NOT 'use server'). Called once each from
 * refreshCoachReady, after it has claimed approvedNoticeAt / finalCheckAskedAt. Never throws into the caller.
 */
import prisma from '@/lib/prisma'
import { sendEmail } from '@/lib/email'
import { appUrl } from '@/lib/get-involved/emails'
import { dollars } from '@/lib/discounts/core'
import { APPROVED_NO_FEE, APPROVED_SUBJECT, approvedEmail, approvedIntro, feeLine, finalCheckBell } from './approved-emails'

/** One email + one bell to the coach on their first Ready. The fee amount is the open fee after any discount. */
export async function sendApprovedNotice(coachId: string, override: boolean): Promise<void> {
  const coach = await prisma.coachProfile.findUnique({ where: { id: coachId }, select: { firstName: true, userId: true, user: { select: { email: true, status: true } } } })
  if (!coach || coach.user.status !== 'ACTIVE') return
  const fee = await prisma.prospectPayment.findFirst({ where: { dueAfterJoin: true, status: 'PENDING', prospect: { userId: coach.userId } }, select: { amountDueCents: true, listPriceCents: true, amount: true } })
  const cents = fee ? fee.amountDueCents ?? fee.listPriceCents ?? Math.round(Number(fee.amount) * 100) : null
  const feeAmount = cents && cents > 0 ? dollars(cents) : null
  const firstName = coach.firstName ?? ''
  await prisma.adminNotification.create({
    data: {
      userId: coach.userId, type: 'COACH_PATH', title: APPROVED_SUBJECT,
      message: `${approvedIntro(firstName, override)} ${feeAmount ? feeLine(feeAmount) : APPROVED_NO_FEE}`,
      entityType: 'CoachProfile', entityId: coachId, actionUrl: '/coach/onboarding',
    },
  })
  await sendEmail({ to: coach.user.email, ...approvedEmail({ firstName, override, feeAmount, url: appUrl('/coach/onboarding') }) })
}

/** One bell to every active admin: this coach finished the three steps and needs the background check form. */
export async function askAdminsForFinalCheck(coachId: string): Promise<void> {
  const coach = await prisma.coachProfile.findUnique({ where: { id: coachId }, select: { firstName: true } })
  if (!coach) return
  const admins = await prisma.user.findMany({ where: { OR: [{ role: 'ADMIN' }, { extraRoles: { has: 'ADMIN' } }], status: 'ACTIVE' }, select: { id: true } })
  if (!admins.length) return
  await prisma.adminNotification.createMany({
    data: admins.map((a) => ({ userId: a.id, type: 'COACH_PATH' as const, title: 'Ready for the final check', message: finalCheckBell(coach.firstName ?? ''), entityType: 'CoachProfile', entityId: coachId, actionUrl: `/admin/coaches/${coachId}` })),
  })
}
