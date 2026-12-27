'use server'

/** After-meeting check-in (Release 3): answer it, and admins mark Need help handled. Never affects Ready. */
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { sendEmail } from '@/lib/email'
import { P, appUrl, esc, layout } from '@/lib/get-involved/emails'
import { primeEmailFooter } from '@/lib/get-involved/emails/footer-settings'
import {
  CHECK_IN_ALREADY, CHECK_IN_ANSWERS, CHECK_IN_CLOSED, CHECK_IN_NEEDS_SECOND_ADULT, CHECK_IN_THANKS, VIEWING_AS_READ_ONLY,
  checkInOpen, needHelpLine, noSecondAdultLine, type CheckInRole,
} from '@/lib/groups/check-in'
import { adultLabel, checkInsFrom, groupHasMinor, meetingWhen, secondAdultCovers, secondAdultSinceFor } from '@/lib/groups/check-in-server'

type Result = { ok: true; message: string } | { ok: false; error: string }

const answerSchema = z.object({
  sessionId: z.string().min(1).max(64),
  answer: z.enum(CHECK_IN_ANSWERS),
  secondAdultThere: z.boolean().nullable(),
})

/** Every active admin except the person asking, unless they are the only one (then they are told too). */
async function activeAdmins(exceptId: string) {
  const all = await prisma.user.findMany({ where: { OR: [{ role: 'ADMIN' }, { extraRoles: { has: 'ADMIN' } }], status: 'ACTIVE' }, select: { id: true, email: true } })
  const others = all.filter((a) => a.id !== exceptId)
  return others.length ? others : all
}

export async function answerCheckIn(input: { sessionId: string; answer: string; secondAdultThere: boolean | null }): Promise<Result> {
  const session = await auth()
  if (!session?.user) return { ok: false, error: 'Please sign in again.' }
  if (session.user.isImpersonating) return { ok: false, error: VIEWING_AS_READ_ONLY }
  const p = answerSchema.safeParse(input)
  if (!p.success) return { ok: false, error: 'Please choose an answer.' }
  const userId = session.user.id

  const s = await prisma.groupSession.findUnique({
    where: { id: p.data.sessionId },
    select: { id: true, startsAt: true, endsAt: true, cancelled: true, group: { select: { id: true, name: true, timezone: true, isActive: true, createdAt: true, secondAdultUserId: true, secondAdultSince: true, coach: { select: { userId: true } } } } },
  })
  if (!s) return { ok: false, error: CHECK_IN_CLOSED }
  const asRole: CheckInRole | null = s.group.coach.userId === userId ? 'COACH' : s.group.secondAdultUserId === userId ? 'SECOND_ADULT' : null
  if (!asRole) return { ok: false, error: CHECK_IN_CLOSED }
  if (!s.group.isActive || !checkInOpen(s)) return { ok: false, error: CHECK_IN_CLOSED }
  // Not about meetings before check-ins started, nor (for the second adult) before they were chosen.
  if (s.endsAt.getTime() <= (await checkInsFrom()).getTime()) return { ok: false, error: CHECK_IN_CLOSED }
  if (asRole === 'SECOND_ADULT' && !secondAdultCovers(s.startsAt, await secondAdultSinceFor(s.group))) return { ok: false, error: CHECK_IN_CLOSED }

  const askSecond = await groupHasMinor(s.group.id)
  if (askSecond && p.data.secondAdultThere === null) return { ok: false, error: CHECK_IN_NEEDS_SECOND_ADULT }
  const secondAdultThere = askSecond ? p.data.secondAdultThere : null

  try {
    await prisma.meetingCheckIn.create({ data: { sessionId: s.id, userId, groupId: s.group.id, asRole, answer: p.data.answer, secondAdultThere } })
  } catch (e) {
    if ((e as { code?: string }).code === 'P2002') return { ok: false, error: CHECK_IN_ALREADY }
    throw e
  }

  // Admins are told. No young people's names anywhere: only the adult, the group and the date.
  if (p.data.answer === 'NEED_HELP' || secondAdultThere === false) {
    try {
      const [adult, admins] = await Promise.all([adultLabel(userId), activeAdmins(userId)])
      const when = meetingWhen(s.startsAt, s.group.timezone)
      const notices: { title: string; message: string }[] = []
      if (p.data.answer === 'NEED_HELP') notices.push({ title: 'Asked for help after a meeting', message: needHelpLine(adult, s.group.name, when) })
      if (secondAdultThere === false) notices.push({ title: 'Second adult not there', message: noSecondAdultLine(adult, asRole, s.group.name, when) })
      if (admins.length) {
        await prisma.adminNotification.createMany({
          data: admins.flatMap((a) => notices.map((n) => ({ userId: a.id, type: 'COACH_PATH' as const, title: n.title, message: n.message, entityType: 'MeetingCheckIn', entityId: s.id, actionUrl: '/admin/coach-path#check-ins' }))),
        })
      }
      // Need help: one email to each admin as well.
      if (p.data.answer === 'NEED_HELP' && admins.length) {
        await primeEmailFooter()
        const line = needHelpLine(adult, s.group.name, when)
        const html = layout(`<p style="${P}">${esc(line)}</p><p style="${P}">Please get in touch with them.</p>`, { label: 'Open the check-ins', url: appUrl('/admin/coach-path#check-ins') }, '', { audience: 'team' })
        await Promise.allSettled(admins.map((a) => sendEmail({ to: a.email, subject: 'A coach asked for help after a meeting', html })))
      }
    } catch (e) {
      console.error('[CHECK-IN] notice failed', e)
    }
  }

  // Not the page the card is on: refreshing it would drop the card, and the thank-you with it. Those pages load fresh.
  revalidatePath('/admin/coach-path')
  return { ok: true, message: CHECK_IN_THANKS[p.data.answer] }
}

/** Admins: Need help has been dealt with. Guarded (once), audited. */
export async function markCheckInHandled(checkInId: string): Promise<Result> {
  const session = await auth()
  if (!session?.user || session.user.role !== 'ADMIN') return { ok: false, error: 'Admins only.' }
  if (session.user.isImpersonating) return { ok: false, error: VIEWING_AS_READ_ONLY }
  if (typeof checkInId !== 'string' || !checkInId) return { ok: false, error: 'Not found.' }
  const r = await prisma.meetingCheckIn.updateMany({ where: { id: checkInId, answer: 'NEED_HELP', handledAt: null }, data: { handledAt: new Date(), handledById: session.user.id } })
  if (!r.count) return { ok: false, error: 'Already marked handled.' }
  await prisma.auditLog.create({ data: { userId: session.user.id, action: 'MEETING_CHECK_IN_HANDLED', entityType: 'MeetingCheckIn', entityId: checkInId } })
  revalidatePath('/admin/coach-path')
  return { ok: true, message: 'Marked handled.' }
}
