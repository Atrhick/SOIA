/**
 * Tell the second adult (server only, NOT 'use server'). Chosen: a bell notice + one email (+ push where on).
 * Replaced: a bell notice only. Never throws: a failed notice never undoes the change.
 */
import prisma from '@/lib/prisma'
import { sendEmail } from '@/lib/email'
import { appUrl } from '@/lib/get-involved/emails'
import { sendPushToUser } from '@/lib/push'
import { WEEKDAYS } from './weekdays'
import { adultName } from './second-adult-server'
import { secondAdultEmail, secondAdultSubject } from './second-adult-emails'

function fmt(d: Date, tz: string, opts: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat('en-US', { timeZone: tz, ...opts }).format(d)
}

export async function notifySecondAdult(groupId: string, chosen: string | null, replaced: string | null, askedByCoach: boolean): Promise<void> {
  try {
    const g = await prisma.ambassadorGroup.findUnique({
      where: { id: groupId },
      select: {
        name: true, meetingWeekday: true, meetingTime: true, timezone: true, meetingLink: true, channelId: true,
        coach: { select: { firstName: true, lastName: true } },
        sessions: { where: { startsAt: { gte: new Date() }, cancelled: false }, orderBy: { startsAt: 'asc' }, take: 1, select: { startsAt: true } },
      },
    })
    if (!g) return
    const coachName = `${g.coach.firstName} ${g.coach.lastName}`.trim()
    if (replaced) {
      await prisma.adminNotification.create({
        data: { userId: replaced, type: 'COACH_PATH', title: `You're no longer the second adult for ${g.name}`, message: chosen ? `${coachName}'s group ${g.name} has a new second adult. You've left its chat and its future meetings.` : `You're no longer the second adult for ${g.name}. You've left its chat and its future meetings.`, entityType: 'AmbassadorGroup', entityId: groupId },
      }).catch((e) => console.error('[SECOND-ADULT] replaced notice failed', e))
    }
    if (!chosen) return
    const u = await prisma.user.findUnique({ where: { id: chosen }, select: { email: true, role: true, status: true, coachProfile: { select: { firstName: true } } } })
    if (!u || u.status !== 'ACTIVE') return
    const [hh, mm] = g.meetingTime.split(':').map(Number)
    const time = fmt(new Date(Date.UTC(2000, 0, 1, hh, mm)), 'UTC', { hour: 'numeric', minute: '2-digit' })
    const when = `${WEEKDAYS[g.meetingWeekday]}s at ${time} (${g.timezone})`
    const next = g.sessions[0]?.startsAt
    const firstMeeting = next ? fmt(next, g.timezone, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : null
    const base = u.role === 'ADMIN' || u.role === 'SUB_ADMIN' ? '/admin' : u.role === 'COACH' ? '/coach' : '/ambassador'
    const chatPath = `${base}/collaboration/channels${g.channelId ? `?channel=${g.channelId}` : ''}`
    const askedBy = askedByCoach ? coachName : null
    const firstName = u.coachProfile?.firstName ?? (await adultName(chosen))?.split(' ')[0] ?? null
    const facts = { firstName, askedBy, coachName, groupName: g.name, when, firstMeeting, meetingLink: g.meetingLink, chatUrl: appUrl(chatPath) }
    const title = secondAdultSubject(facts)
    await prisma.adminNotification.create({
      data: { userId: chosen, type: 'COACH_PATH', title, message: `${when}.${firstMeeting ? ` Next meeting: ${firstMeeting}.` : ''} You're in the group chat and the meetings are in your calendar. Can't do it? Tell ${coachName} or our team.`, entityType: 'AmbassadorGroup', entityId: groupId, actionUrl: chatPath },
    }).catch((e) => console.error('[SECOND-ADULT] notice failed', e))
    await sendPushToUser(chosen, { title, body: `${when}. Open the group chat.`, url: chatPath, tag: `second-adult-${groupId}` }).catch(() => 0)
    await sendEmail({ to: u.email, ...secondAdultEmail(facts) }).catch((e) => console.error('[SECOND-ADULT] email failed', e))
  } catch (e) {
    console.error('[SECOND-ADULT] notify failed', e)
  }
}
