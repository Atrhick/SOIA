/**
 * A sample event plan for LOCAL testing of conference planning (docs/conference-planning/SPEC.md).
 *
 *   npx tsx scripts/seed-event-plan-sample.ts
 *
 * - LOCAL ONLY: refuses unless DATABASE_URL is localhost / 127.0.0.1 AND the same port and database as the
 *   repo's .env (same guard as scripts/qa/seed-qa-accounts.ts). There is no --remote-ok.
 * - Needs the QA accounts first: npx tsx scripts/qa/seed-qa-accounts.ts (passwords live in .env.qa.local and
 *   are never read or printed here). NOTE: re-running that script deletes every task the QA accounts created
 *   or own, including this plan's; run this one again afterwards.
 * - Idempotent: the sample plan for "Leadership Summit 2027" (with its project, tasks, milestones and channels)
 *   is removed and built again on every run.
 *
 * What it makes:
 * - FeatureConfig EVENT_PLANNING on;
 * - the Event "Leadership Summit 2027", Sat 24 Apr 2027, Las Vegas;
 * - a CONFERENCE plan from the template (CORE's createPlanRecords): event lead + safeguarding lead = the QA
 *   admin; the QA coach leads Marketing & invitations; the admin leads the other teams;
 * - the adult QA ambassador on Marketing; the under-18 QA ambassador (Mia) on Marketing with the coach as
 *   supervisor, consent on file, day role "Youth showcase", and 3 tasks of her own;
 * - some overdue and some done tasks, one blocker pair, one decision;
 * - the adults-only plan channel and one channel per team (syncPlanChannel).
 */
import { readFileSync } from 'fs'
import { resolve } from 'path'
import { databaseUrl, isLocalDatabase } from './program-info/db'

function envFileUrl(): string | null {
  try {
    const line = readFileSync(resolve(__dirname, '..', '.env'), 'utf8').split(/\r?\n/).find((l) => /^\s*DATABASE_URL\s*=/.test(l))
    return line?.split('=').slice(1).join('=').trim().replace(/^["']|["']$/g, '') || null
  } catch {
    return null
  }
}

function guard() {
  const url = new URL(databaseUrl())
  const host = url.hostname
  const local = ['localhost', '127.0.0.1'].includes(host) && isLocalDatabase(url.toString(), envFileUrl())
  console.log(`Database: ${host}:${url.port || '5432'}${url.pathname} (${local ? 'local' : 'REMOTE'})`)
  if (!local) {
    console.error('Refusing to run: this script only writes to the local database (localhost:5432 from .env).')
    process.exit(1)
  }
}

const DOMAIN = 'nowtransformed.test'
const EMAILS = {
  ADMIN: `qa-admin@${DOMAIN}`,
  COACH: `qa-coach@${DOMAIN}`,
  AMBASSADOR: `qa-ambassador@${DOMAIN}`,
  MINOR: `qa-minor@${DOMAIN}`,
} as const

const EVENT_NAME = 'Leadership Summit 2027'
const EVENT_DAY = '2027-04-24'
const DAY = 86_400_000
/** The event is in Las Vegas, so the plan runs on Pacific time ("6 pm PT"). */
const PLAN_ZONE = 'America/Los_Angeles'

/** yyyy-MM-dd in the plan's zone, shifted by `days`. */
function planDay(days = 0): string {
  return new Date(Date.now() + days * DAY).toLocaleDateString('en-CA', { timeZone: PLAN_ZONE })
}
const atMidnightUtc = (key: string) => new Date(`${key}T00:00:00.000Z`)

async function main() {
  guard()
  // Imported after the guard so nothing touches a database before it has been checked.
  const { prisma } = await import('../src/lib/prisma')
  const { createPlanRecords } = await import('../src/lib/event-plans/server')
  const { syncPlanChannel, minorIdsAmong } = await import('../src/lib/event-plans/safeguarding-server')
  const { checkAddMember } = await import('../src/lib/event-plans/safeguarding')
  const { PLAN_TEMPLATES } = await import('../src/lib/event-plans/templates')
  const { dueFromOffset, offsetFromDue } = await import('../src/lib/event-plans/dates')

  try {
    // ---- QA accounts ----
    const users = await prisma.user.findMany({
      where: { email: { in: Object.values(EMAILS) } },
      select: { id: true, email: true },
    })
    const idOf = (email: string) => users.find((u) => u.email === email)?.id
    const admin = idOf(EMAILS.ADMIN)
    const coach = idOf(EMAILS.COACH)
    const adultAmb = idOf(EMAILS.AMBASSADOR)
    const mia = idOf(EMAILS.MINOR)
    if (!admin || !coach || !adultAmb || !mia) {
      console.error('The QA accounts are missing. Run first: npx tsx scripts/qa/seed-qa-accounts.ts')
      process.exit(1)
    }
    const minors = await minorIdsAmong([admin, coach, adultAmb, mia])
    if (!minors.has(mia) || minors.has(coach) || minors.has(admin) || minors.has(adultAmb)) {
      console.error('The QA accounts are not as expected (the minor must be under 18, the others adults). Re-run the QA seed.')
      process.exit(1)
    }

    // ---- Feature flag ----
    await prisma.featureConfig.upsert({
      where: { feature: 'EVENT_PLANNING' },
      update: { isEnabled: true },
      create: { feature: 'EVENT_PLANNING', isEnabled: true },
    })

    // ---- Event (reused by name) ----
    const eventData = {
      name: EVENT_NAME,
      description: 'Our yearly leadership summit for coaches, ambassadors, families and partners. (Local sample.)',
      location: 'Las Vegas, NV',
      // 8 am to 5:30 pm Pacific on Sat 24 Apr 2027 (the run of show runs 7 am set-up to 5:30 pm). Event times are
      // stored as typed: the wall clock in the event's zone (the plan's, PT) held in the UTC fields, so 8 am PT is
      // T08:00Z, never the real instant T15:00Z (that read as "3 pm PT"). See eventInputToStored in dates.ts.
      startDate: new Date(`${EVENT_DAY}T08:00:00.000Z`),
      endDate: new Date(`${EVENT_DAY}T17:30:00.000Z`),
      isActive: true,
    }
    const existingEvent = await prisma.event.findFirst({ where: { name: EVENT_NAME }, select: { id: true }, orderBy: { createdAt: 'asc' } })
    const event = existingEvent
      ? await prisma.event.update({ where: { id: existingEvent.id }, data: eventData, select: { id: true } })
      : await prisma.event.create({ data: eventData, select: { id: true } })

    // ---- Remove the previous sample plan (and everything it made) ----
    const old = await prisma.eventPlan.findUnique({
      where: { eventId: event.id },
      select: { id: true, projectId: true, channelId: true, teams: { select: { channelId: true } } },
    })
    if (old) {
      const oldTasks = await prisma.task.findMany({ where: { projectId: old.projectId }, select: { id: true } })
      const oldTaskIds = oldTasks.map((t) => t.id)
      const channelIds = [old.channelId, ...old.teams.map((t) => t.channelId)].filter((x): x is string => !!x)
      await prisma.$transaction([
        prisma.timeEntry.deleteMany({ where: { taskId: { in: oldTaskIds } } }),
        prisma.auditLog.deleteMany({ where: { entityType: 'Task', entityId: { in: oldTaskIds } } }),
        prisma.task.deleteMany({ where: { id: { in: oldTaskIds } } }),
        prisma.eventPlan.delete({ where: { id: old.id } }),
        prisma.project.deleteMany({ where: { id: old.projectId } }),
        prisma.collaborationChannel.deleteMany({ where: { id: { in: channelIds } } }),
      ])
      console.log('Removed the previous sample plan.')
    }

    // ---- The plan, from the conference template ----
    const template = PLAN_TEMPLATES.CONFERENCE
    const { planId } = await createPlanRecords({
      eventId: event.id,
      kind: 'CONFERENCE',
      eventLeadId: admin,
      safeguardingLeadId: admin,
      teams: template.teams.map((t) => ({ key: t.key, include: true, leadId: t.key === 'marketing' ? coach : admin })),
      createdById: admin,
      timeZone: PLAN_ZONE,
    })

    const plan = await prisma.eventPlan.findUniqueOrThrow({
      where: { id: planId },
      select: { id: true, projectId: true, safeguardingLeadId: true, teams: { select: { id: true, name: true, adultsOnly: true } } },
    })
    const marketing = plan.teams.find((t) => t.name === 'Marketing & invitations')
    const venue = plan.teams.find((t) => t.name === 'Venue & logistics')
    if (!marketing || !venue) throw new Error('The conference template did not make the Marketing and Venue teams.')

    // ---- Members ----
    await prisma.planTeamMember.upsert({
      where: { teamId_userId: { teamId: marketing.id, userId: adultAmb } },
      update: {},
      create: { teamId: marketing.id, userId: adultAmb },
    })
    const minorCheck = checkAddMember({
      teamAdultsOnly: marketing.adultsOnly,
      personIsMinor: true,
      supervisorId: coach,
      supervisorIsMinor: minors.has(coach),
      safeguardingLeadId: plan.safeguardingLeadId,
    })
    if (minorCheck) throw new Error(`Could not add the under-18 member: ${minorCheck}`)
    await prisma.planTeamMember.upsert({
      where: { teamId_userId: { teamId: marketing.id, userId: mia } },
      update: { supervisorId: coach, consentOnFile: true, consentRecordedAt: new Date(), consentRecordedById: admin, dayRole: 'Youth showcase' },
      create: {
        teamId: marketing.id,
        userId: mia,
        supervisorId: coach,
        consentOnFile: true,
        consentRecordedAt: new Date(),
        consentRecordedById: admin,
        dayRole: 'Youth showcase',
      },
    })

    // ---- Mia's tasks (set by her coach, who leads the team) ----
    const miaTasks: { title: string; due: string; status: 'TODO' | 'IN_PROGRESS'; description: string }[] = [
      {
        title: 'Design the Instagram save-the-date',
        due: planDay(6),
        status: 'IN_PROGRESS',
        description: 'Casey reviews it in the Team channel.',
      },
      {
        title: 'Invite 5 friends from your school',
        due: '2027-01-31',
        status: 'TODO',
        description: "Share your invite link. Don't collect their details.",
      },
      {
        title: 'Help at the youth showcase on the day',
        due: EVENT_DAY,
        status: 'TODO',
        description: 'Briefing at 08:00 in Room 2, with Casey Coach.',
      },
    ]
    for (const t of miaTasks) {
      const task = await prisma.task.create({
        data: {
          projectId: plan.projectId,
          planTeamId: marketing.id,
          title: t.title,
          description: t.description,
          status: t.status,
          assigneeId: mia,
          createdById: coach,
          assignedById: coach,
          dueDate: atMidnightUtc(t.due),
          dueOffsetDays: offsetFromDue(EVENT_DAY, t.due),
        },
        select: { id: true },
      })
      await prisma.auditLog.create({
        data: {
          userId: coach,
          action: 'TASK_ASSIGNED',
          entityType: 'Task',
          entityId: task.id,
          details: JSON.stringify({ to: mia, title: t.title }),
        },
      })
    }

    // ---- Overdue and done: so the statuses show ----
    const planTasks = await prisma.task.findMany({
      where: { projectId: plan.projectId, assigneeId: { not: mia } },
      select: { id: true, title: true, planTeamId: true, dueOffsetDays: true, status: true },
      orderBy: [{ dueOffsetDays: 'asc' }, { createdAt: 'asc' }],
    })
    const today = planDay(0)
    const todayOffset = offsetFromDue(EVENT_DAY, today)
    // Everything due more than a week ago is done, except the ones made overdue below.
    const pastIds = planTasks.filter((t) => t.dueOffsetDays !== null && t.dueOffsetDays < todayOffset - 7).map((t) => t.id)

    const venueTasks = planTasks.filter((t) => t.planTeamId === venue.id)
    const marketingTasks = planTasks.filter((t) => t.planTeamId === marketing.id)
    const overdue = [
      { task: venueTasks[0], daysAgo: 4 },
      { task: venueTasks[1], daysAgo: 2 },
      { task: marketingTasks[0], daysAgo: 3 },
    ].filter((o): o is { task: (typeof planTasks)[number]; daysAgo: number } => !!o.task)
    const overdueIds = new Set(overdue.map((o) => o.task.id))

    const doneIds = pastIds.filter((id) => !overdueIds.has(id))
    if (doneIds.length) {
      await prisma.task.updateMany({ where: { id: { in: doneIds } }, data: { status: 'COMPLETED', completedAt: new Date(Date.now() - 8 * DAY) } })
    }
    for (const o of overdue) {
      const due = planDay(-o.daysAgo)
      await prisma.task.update({
        where: { id: o.task.id },
        data: { status: 'TODO', completedAt: null, dueDate: atMidnightUtc(due), dueOffsetDays: offsetFromDue(EVENT_DAY, due) },
      })
    }

    // ---- One blocker pair: the second venue task waits on the first ----
    const [blocker, blocked] = venueTasks
    if (blocker && blocked) {
      await prisma.task.update({
        where: { id: blocked.id },
        data: {
          waitingOnTaskId: blocker.id,
          waitingOn: `Waiting for "${blocker.title}"`,
          waitingSince: new Date(Date.now() - 4 * DAY),
        },
      })
    }

    // ---- One decision ----
    await prisma.planDecision.create({
      data: {
        planId: plan.id,
        teamId: marketing.id,
        decision: 'Theme: Lead where you live',
        decidedById: admin,
        decidedOn: '2026-12-01',
        createdById: admin,
      },
    })

    // ---- Channels: adults-only plan channel + one per team ----
    const sync = await syncPlanChannel(plan.id)
    if (!sync.ok) throw new Error(`Channel sync failed: ${sync.error}`)

    const after = await prisma.eventPlan.findUniqueOrThrow({
      where: { id: plan.id },
      select: {
        channelId: true,
        teams: { select: { name: true, channelId: true, _count: { select: { members: true, tasks: true } } }, orderBy: { sortOrder: 'asc' } },
      },
    })
    const channelCount = async (id: string | null) => (id ? prisma.channelMember.count({ where: { channelId: id } }) : 0)
    const miaInPlanChannel = after.channelId
      ? await prisma.channelMember.count({ where: { channelId: after.channelId, userId: mia } })
      : 0
    if (miaInPlanChannel) throw new Error('Safeguarding check failed: the under-18 member is in the plan channel.')

    console.log(`Plan ${plan.id} for "${EVENT_NAME}" (${EVENT_DAY}, Las Vegas).`)
    console.log(`Plan channel (adults only): ${await channelCount(after.channelId)} members; the under-18 member is not in it.`)
    for (const t of after.teams) {
      console.log(`  ${t.name}: ${t._count.members} members, ${t._count.tasks} tasks, channel ${await channelCount(t.channelId)} members`)
    }
    console.log(`Done tasks: ${doneIds.length}. Overdue: ${overdue.length}. Blocker pair: ${blocker && blocked ? 'yes' : 'no'}. Decision: 1.`)
    console.log(`Under-18 member: ${miaTasks.length} tasks on Marketing & invitations (event day ${dueFromOffset(EVENT_DAY, 0)}).`)
    console.log('Sign in with the QA accounts in .env.qa.local (not printed).')
  } finally {
    await prisma.$disconnect()
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
