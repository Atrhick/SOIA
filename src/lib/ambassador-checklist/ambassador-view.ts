/**
 * Release C: what the ambassador's own screens show (home top card, the checklist page). The ambassador's own
 * checklist is one of the places allowed to save steps (QA change 2), so `save` fills them in first.
 */
import prisma from '@/lib/prisma'
import { activeGroupFor } from '@/lib/groups/portfolio-server'
import { ambassadorStatusLabel, nextStep, type StepFacts, type StepType } from './core'
import { checklistView, messageLink, saveChecklist } from './server'

export interface AmbassadorSteps {
  status: string
  statusLabel: string
  facts: StepFacts
  next: StepType | null
  /** null = no coach to talk to yet ("We're matching you with a coach"). */
  coach: { first: string; messageUrl: string; paused: boolean } | null
  /** The next weekly meeting of their group, or null (no group or no date yet). */
  meetingWhen: string | null
}

const fmt = (d: Date, tz: string) =>
  new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d)

export async function loadAmbassadorSteps(ambassadorId: string, opts: { save?: boolean } = {}): Promise<AmbassadorSteps | null> {
  if (opts.save) await saveChecklist(ambassadorId)
  const [view, a, g] = await Promise.all([
    checklistView(ambassadorId),
    prisma.ambassador.findUnique({ where: { id: ambassadorId }, select: { status: true, coach: { select: { firstName: true, userId: true, coachPath: { select: { pausedAt: true } } } } } }),
    activeGroupFor(ambassadorId),
  ])
  if (!view || !a) return null
  let meetingWhen: string | null = null
  if (g) {
    const s = await prisma.groupSession.findFirst({ where: { groupId: g.id, cancelled: false, startsAt: { gte: new Date() } }, orderBy: { startsAt: 'asc' }, select: { startsAt: true, group: { select: { timezone: true } } } })
    if (s) meetingWhen = fmt(s.startsAt, s.group.timezone || 'America/Chicago')
  }
  const coach = a.coach.userId
    ? { first: a.coach.firstName || 'your coach', messageUrl: messageLink('ambassador', a.coach.userId), paused: !!a.coach.coachPath?.pausedAt }
    : null
  return { status: a.status, statusLabel: ambassadorStatusLabel(a.status), facts: view.facts, next: nextStep(view.facts), coach, meetingWhen }
}
