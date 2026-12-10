/**
 * A FINISHED sample plan for LOCAL testing of the Debrief tab (docs/conference-planning/SPEC.md P3-8) and Save as
 * template (P3-9).
 *
 *   npx tsx scripts/seed-event-plan-debrief.ts
 *
 * - LOCAL ONLY: the same guard as scripts/seed-event-plan-sample.ts (localhost AND the .env database). No --remote-ok.
 * - Run after seed-event-plan-sample.ts (and its -people/-budget/-ros/-guests seeds): the teams, leads and members are
 *   cloned from "Leadership Summit 2027".
 * - Safe to run twice: the plan for "Leadership Summit 2026 (finished sample)" and everything it made is removed and
 *   built again.
 *
 * What it makes:
 * - the Event "Leadership Summit 2026 (finished sample)", event day 10 days ago (America/Los_Angeles), Las Vegas;
 * - a CONFERENCE plan with the sample's teams, leads and members (the under-18 member with their supervisor);
 * - most tasks done, 4 closed as not needed (archived), a few still open; milestones done with some late;
 * - guests: 146 registered (74 under-18s, consent confirmed), 128 checked in (71 under-18s), 150 places;
 *   invented names, emails @example.com;
 * - budget lines with actuals: costs $30,000 planned / $28,600 spent, income $23,500 planned / $29,020 received;
 *   the four sponsor lines are linked to SPONSOR contacts (People tab), so Save as template must leave them out (P3-9);
 * - the debrief: meeting 2 days after the event at 18:00, facilitated by the Marketing lead (not the event lead),
 *   7 goal rows, teams asked, 6 of 7 team forms in (Venue & logistics waiting, reminded yesterday), 5 lessons
 *   as in the mock-up, 5 decisions. Not closed, so QA can close it.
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

const SAMPLE_NAME = 'Leadership Summit 2027'
const EVENT_NAME = 'Leadership Summit 2026 (finished sample)'
const DAY = 86_400_000

function chicagoDay(days = 0): string {
  return new Date(Date.now() + days * DAY).toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' })
}
const atMidnightUtc = (key: string) => new Date(`${key}T00:00:00.000Z`)
const atNoonUtc = (key: string) => new Date(`${key}T17:00:00.000Z`)
const $ = (dollars: number) => Math.round(dollars * 100)

const FIRST = ['Avery', 'Jordan', 'Riley', 'Morgan', 'Quinn', 'Rowan', 'Skyler', 'Emerson', 'Harper', 'Reese', 'Logan', 'Parker', 'Sage', 'Blake', 'Drew', 'Kai']
const LAST = ['Rivera', 'Patel', 'Okafor', 'Nguyen', 'Kim', 'Haddad', 'Silva', 'Mensah', 'Kowalski', 'Romero', 'Achebe', 'Lindqvist', 'Moreau', 'Tanaka']

async function main() {
  guard()
  const { prisma } = await import('../src/lib/prisma')
  const { createPlanRecords } = await import('../src/lib/event-plans/server')
  const { syncPlanChannel, minorIdsAmong } = await import('../src/lib/event-plans/safeguarding-server')
  const { PLAN_TEMPLATES } = await import('../src/lib/event-plans/templates')
  const { dueFromOffset } = await import('../src/lib/event-plans/dates')
  const { defaultGoals } = await import('../src/lib/event-plans/debrief')

  try {
    // ---- The sample plan to clone ----
    const sampleEvent = await prisma.event.findFirst({ where: { name: SAMPLE_NAME }, select: { id: true }, orderBy: { createdAt: 'asc' } })
    const sample = sampleEvent
      ? await prisma.eventPlan.findUnique({
          where: { eventId: sampleEvent.id },
          include: { teams: { include: { members: true }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] } },
        })
      : null
    if (!sample) {
      console.error(`No "${SAMPLE_NAME}" plan. Run first: npx tsx scripts/seed-event-plan-sample.ts`)
      process.exit(1)
    }
    const template = PLAN_TEMPLATES.CONFERENCE
    const sampleTeamFor = (name: string) => sample.teams.find((t) => t.name === name)

    const eventDay = chicagoDay(-10)
    const heldOn = dueFromOffset(eventDay, 2)

    // ---- Event (reused by name) ----
    const eventData = {
      name: EVENT_NAME,
      description: 'Last year’s leadership summit, finished. (Local sample for the debrief.)',
      location: 'Las Vegas, NV',
      startDate: new Date(`${eventDay}T15:00:00.000Z`),
      endDate: new Date(`${eventDay}T23:59:00.000Z`),
      isActive: true,
    }
    const existingEvent = await prisma.event.findFirst({ where: { name: EVENT_NAME }, select: { id: true }, orderBy: { createdAt: 'asc' } })
    const event = existingEvent
      ? await prisma.event.update({ where: { id: existingEvent.id }, data: eventData, select: { id: true } })
      : await prisma.event.create({ data: eventData, select: { id: true } })

    // ---- Remove the previous run (cascade takes teams, guests, budget, debrief, lessons) ----
    const old = await prisma.eventPlan.findUnique({
      where: { eventId: event.id },
      select: { id: true, projectId: true, channelId: true, teams: { select: { channelId: true } } },
    })
    if (old) {
      const oldTaskIds = (await prisma.task.findMany({ where: { projectId: old.projectId }, select: { id: true } })).map((t) => t.id)
      const channelIds = [old.channelId, ...old.teams.map((t) => t.channelId)].filter((x): x is string => !!x)
      await prisma.$transaction([
        prisma.timeEntry.deleteMany({ where: { taskId: { in: oldTaskIds } } }),
        prisma.auditLog.deleteMany({ where: { entityType: 'Task', entityId: { in: oldTaskIds } } }),
        prisma.task.deleteMany({ where: { id: { in: oldTaskIds } } }),
        prisma.planSavedTemplate.updateMany({ where: { fromPlanId: old.id }, data: { fromPlanId: null } }),
        prisma.eventPlan.delete({ where: { id: old.id } }),
        prisma.project.deleteMany({ where: { id: old.projectId } }),
        prisma.collaborationChannel.deleteMany({ where: { id: { in: channelIds } } }),
      ])
      console.log('Removed the previous finished sample plan.')
    }

    // ---- The plan: same teams and leads as the sample ----
    const { planId } = await createPlanRecords({
      eventId: event.id,
      kind: 'CONFERENCE',
      eventLeadId: sample.eventLeadId,
      safeguardingLeadId: sample.safeguardingLeadId,
      teams: template.teams.map((t) => ({ key: t.key, include: Boolean(sampleTeamFor(t.name)), leadId: sampleTeamFor(t.name)?.leadId ?? sample.eventLeadId })),
      createdById: sample.createdById,
      timeZone: 'America/Los_Angeles',
    })
    await prisma.eventPlan.update({ where: { id: planId }, data: { guestCapacity: 150, guestPriceNote: 'Adults $25, paid at the door · under-18 places are free' } })
    const plan = await prisma.eventPlan.findUniqueOrThrow({
      where: { id: planId },
      include: { teams: { include: { members: true }, orderBy: { sortOrder: 'asc' } } },
    })
    const teamByName = (name: string) => plan.teams.find((t) => t.name === name)

    // ---- Members (cloned, under-18s with their supervisor and consent) ----
    for (const t of plan.teams) {
      const from = sampleTeamFor(t.name)
      for (const m of from?.members ?? []) {
        await prisma.planTeamMember.upsert({
          where: { teamId_userId: { teamId: t.id, userId: m.userId } },
          update: {},
          create: {
            teamId: t.id,
            userId: m.userId,
            supervisorId: m.supervisorId,
            consentOnFile: m.consentOnFile,
            consentRecordedAt: m.consentRecordedAt,
            consentRecordedById: m.consentRecordedById,
            dayRole: m.dayRole,
          },
        })
      }
    }
    const teams = await prisma.planTeam.findMany({ where: { planId }, include: { members: true }, orderBy: { sortOrder: 'asc' } })
    const allPeople = teams.flatMap((t) => [t.leadId, ...t.members.map((m) => m.userId)])
    const minors = await minorIdsAmong(allPeople)

    // ---- Tasks: done, 4 closed as not needed, a few open; milestones done (some late) ----
    const tasks = await prisma.task.findMany({ where: { projectId: plan.projectId }, select: { id: true, title: true, dueDate: true }, orderBy: { dueDate: 'asc' } })
    const stillOpen = new Set(tasks.slice(-3).map((t) => t.id)) // the after-event follow-ups
    const notNeeded = new Set(tasks.filter((t) => !stillOpen.has(t.id)).slice(5, 9).map((t) => t.id))
    for (const t of tasks) {
      if (stillOpen.has(t.id)) continue
      if (notNeeded.has(t.id)) {
        await prisma.task.update({ where: { id: t.id }, data: { archivedAt: new Date(Date.now() - 40 * DAY) } })
        continue
      }
      await prisma.task.update({ where: { id: t.id }, data: { status: 'COMPLETED', completedAt: t.dueDate ?? new Date() } })
    }
    const late: Record<string, number> = { 'Venue contract signed': 11, 'Speakers confirmed': 2, 'Run of show final draft': 21 }
    const milestones = await prisma.projectMilestone.findMany({ where: { projectId: plan.projectId } })
    for (const m of milestones) {
      if (!m.dueDate || m.fixedKind === 'DEBRIEF') continue
      const doneAt = new Date(m.dueDate.getTime() + (late[m.name] ?? 0) * DAY + 17 * 3600_000)
      await prisma.projectMilestone.update({ where: { id: m.id }, data: { completedAt: doneAt } })
    }
    await prisma.eventPlan.update({ where: { id: planId }, data: { runOfShowLockedAt: atNoonUtc(dueFromOffset(eventDay, -2)), runOfShowLockedById: plan.eventLeadId } })

    // ---- Guests: 146 registered (72 adults + 74 under-18s), 128 checked in (57 + 71) ----
    const guestRows = []
    for (let i = 0; i < 146; i++) {
      const minor = i >= 72
      const first = FIRST[i % FIRST.length]
      const last = `${LAST[Math.floor(i / FIRST.length) % LAST.length]}`
      const checkedIn = minor ? i - 72 < 71 : i < 57
      guestRows.push({
        planId,
        firstName: first,
        lastName: last,
        isMinor: minor,
        email: minor ? null : `guest${i + 1}@example.com`,
        parentName: minor ? `Parent of ${first}` : null,
        parentEmail: minor ? `parent${i + 1}@example.com` : null,
        parentRelationship: minor ? 'Parent' : null,
        consent: minor ? ('CONFIRMED' as const) : ('NOT_NEEDED' as const),
        consentConfirmedAt: minor ? new Date(Date.now() - 30 * DAY) : null,
        pickupName: minor ? `Parent of ${first}` : null,
        status: 'REGISTERED' as const,
        source: 'SIGNUP' as const,
        dedupeKey: minor ? `parent${i + 1}@example.com|${first.toLowerCase()}|${last.toLowerCase()}` : `guest${i + 1}@example.com`,
        checkedInAt: checkedIn ? new Date(`${eventDay}T14:${String(10 + (i % 45)).padStart(2, '0')}:00.000Z`) : null,
        checkedInById: checkedIn ? plan.eventLeadId : null,
      })
    }
    await prisma.eventGuest.createMany({ data: guestRows })

    // ---- Budget (Debrief.dc.html; FIXES.md totals) ----
    type L = { kind: 'COST' | 'INCOME'; name: string; planned: number; actual: number; note?: string; contingency?: boolean; team?: string; sponsor?: string }
    const lines: L[] = [
      { kind: 'COST', name: 'Venue hire', planned: 9000, actual: 9500, note: 'Extra $500 approved by the Budget lead', team: 'Venue & logistics' },
      { kind: 'COST', name: 'AV and sound', planned: 4000, actual: 4300, note: 'Booked late, after the venue contract', team: 'Venue & logistics' },
      { kind: 'COST', name: 'Catering', planned: 6500, actual: 5900, note: 'Fewer meals: 128 attended', team: 'Venue & logistics' },
      { kind: 'COST', name: 'Printing', planned: 1500, actual: 1900, note: 'Reprint after two speaker swaps', team: 'Marketing & invitations' },
      { kind: 'COST', name: 'Speaker travel', planned: 3500, actual: 4300, note: 'Late flights for two new speakers', team: 'Program & speakers' },
      { kind: 'COST', name: 'Volunteer T-shirts', planned: 1000, actual: 1200, note: 'Approved 2 Dec' },
      { kind: 'COST', name: 'Insurance', planned: 1500, actual: 1500 },
      { kind: 'COST', name: 'Contingency (10%)', planned: 3000, actual: 0, note: 'Covered the lines that went over', contingency: true },
      { kind: 'INCOME', name: 'Valley Credit Union', sponsor: 'gold', planned: 10000, actual: 10000, note: 'Sponsor · gold' },
      { kind: 'INCOME', name: 'Red Rock Community Foundation', sponsor: 'silver', planned: 7500, actual: 7500, note: 'Sponsor · silver' },
      { kind: 'INCOME', name: 'Desert Bloom Grocers', sponsor: 'silver', planned: 5000, actual: 5000, note: 'Sponsor · silver' },
      { kind: 'INCOME', name: 'Canyon Ridge Hardware', sponsor: 'bronze', planned: 0, actual: 2000, note: 'New sponsor · joined in March' },
      { kind: 'INCOME', name: 'Adult tickets', planned: 1000, actual: 1800, note: '72 adults × $25' },
      { kind: 'INCOME', name: 'Donations at sign-up', planned: 0, actual: 2720, note: 'New line · optional at sign-up' },
      { kind: 'INCOME', name: 'Under-18 places', planned: 0, actual: 0, note: 'Free · 74 registered' },
    ]
    // Sponsors are People-tab contacts, and their budget lines point at them. Save as template drops contact-linked
    // lines (their names are organizations), so a template from this plan has no sponsor lines (P3-9).
    const sponsorsTeam = teamByName('Sponsors & fundraising')
    const contactIdByName = new Map<string, string>()
    const sponsorPeople = ['Dana Whitfield', 'Marcus Oyelaran', 'Priya Nandakumar', 'Tomas Esquivel'] // invented
    const sponsorLines = lines.filter((x) => x.sponsor)
    for (let n = 0; n < sponsorLines.length; n++) {
      const l = sponsorLines[n]
      const c = await prisma.planContact.create({
        data: {
          planId,
          kind: 'SPONSOR',
          name: sponsorPeople[n % sponsorPeople.length],
          organization: l.name,
          role: `${l.sponsor![0].toUpperCase()}${l.sponsor!.slice(1)} sponsor`,
          email: `${sponsorPeople[n % sponsorPeople.length].split(' ')[0].toLowerCase()}@example.com`,
          ownerId: sponsorsTeam?.leadId ?? plan.eventLeadId,
          teamId: sponsorsTeam?.id ?? null,
          stage: 'PAID',
        },
        select: { id: true },
      })
      contactIdByName.set(l.name, c.id)
    }
    await prisma.planBudgetLine.createMany({
      data: lines.map((l, i) => ({
        planId,
        kind: l.kind,
        name: l.name,
        teamId: l.team ? teamByName(l.team)?.id ?? null : null,
        contactId: contactIdByName.get(l.name) ?? null,
        plannedCents: $(l.planned),
        committedCents: l.kind === 'COST' ? $(l.actual) : 0,
        spentCents: $(l.actual),
        isContingency: Boolean(l.contingency),
        note: l.note ?? null,
        sortOrder: i,
      })),
    })

    // ---- Decisions ----
    const marketing = teamByName('Marketing & invitations')
    const facilitator = marketing?.leadId ?? plan.eventLeadId
    const decisions: [string, string][] = [
      ['Under-18 places free; adults $25', dueFromOffset(eventDay, -150)],
      ['Theme: "Lead where you live"', dueFromOffset(eventDay, -144)],
      ['Venue: Desert Sky Conference Center', dueFromOffset(eventDay, -155)],
      ['Three breakout rooms in one round', dueFromOffset(eventDay, -95)],
      ['Each ambassador has a named adult supervisor all day', dueFromOffset(eventDay, -53)],
    ]
    for (const [decision, decidedOn] of decisions) {
      await prisma.planDecision.create({ data: { planId, decision, decidedById: plan.eventLeadId, decidedOn, createdById: plan.eventLeadId } })
    }

    // ---- The debrief ----
    const goals = [
      ...defaultGoals(150).map((g) =>
        g.auto === 'ATTENDED' ? { ...g, goal: '135' } : g.auto === 'MINORS' ? { ...g, goal: '60', note: 'Under-18 places were free' } : g
      ),
      { id: 'c-sponsors', measure: 'Sponsors', goal: '5', result: '4', note: '1 of them new', auto: null },
      { id: 'c-hours', measure: 'Volunteer hours', goal: '200', result: '236', note: '31 volunteers', auto: null },
      { id: 'c-follow', measure: 'Follow-ups started: people who asked to join a program', goal: '30', result: '22', note: '31 asked · 9 still to call', auto: null },
    ]
    await prisma.planDebrief.create({
      data: { planId, heldOn, heldAt: '18:00', facilitatorId: facilitator, goals, askedAt: atNoonUtc(eventDay) },
    })

    const answers: Record<string, [string, string, string] | null> = {
      'Program & speakers': [
        'Every speaker stayed for the youth showcase. The "Leading in your neighborhood" panel was the session people mentioned most.',
        'Confirm speakers in early January. Two late swaps cost us a week of reprinting.',
        'Ambassadors presenting in the youth showcase.',
      ],
      Registration: [
        'Check-in kept the queue short, even at the 8:30 am rush.',
        'Print badges the night before. Late sign-ups waited while we printed theirs.',
        'Ambassadors helping at the desk, each with their adult supervisor.',
      ],
      'Marketing & invitations': [
        'Ambassadors inviting friends from their schools brought in most under-18 sign-ups.',
        "Start the save-the-date a week earlier so posts don't land over the holidays.",
        'Ambassadors designing the Instagram posts themselves.',
      ],
      'Venue & logistics': null, // waiting
    }
    const generic: [string, string, string] = ['The team handled its part on the day without surprises.', 'Start the planning two weeks earlier.', 'The weekly check-in.']
    for (const t of teams) {
      const a = t.name in answers ? answers[t.name] : generic
      const leadIsMinor = minors.has(t.leadId)
      if (leadIsMinor) continue
      if (a) {
        await prisma.planTeamDebrief.upsert({
          where: { teamId_userId: { teamId: t.id, userId: t.leadId } },
          update: {},
          create: { planId, teamId: t.id, userId: t.leadId, wentWell: a[0], toChange: a[1], toKeep: a[2], submittedAt: atNoonUtc(dueFromOffset(eventDay, 1)) },
        })
      } else {
        await prisma.planTeamDebrief.upsert({
          where: { teamId_userId: { teamId: t.id, userId: t.leadId } },
          update: {},
          create: { planId, teamId: t.id, userId: t.leadId, lastReminderAt: new Date(Date.now() - DAY) },
        })
      }
    }

    const lessons: { text: string; kind: 'TASK_NOTE' | 'NEW_TASK'; team: string; taskTitle?: string; offsetDays?: number }[] = [
      { text: 'Start the venue search earlier: the contract was 11 days late and held up AV', kind: 'TASK_NOTE', team: 'Venue & logistics', taskTitle: 'Sign the venue contract' },
      { text: 'Confirm speakers in early January', kind: 'TASK_NOTE', team: 'Program & speakers', taskTitle: 'Confirm all speakers' },
      { text: 'Send the save-the-date a week earlier', kind: 'TASK_NOTE', team: 'Marketing & invitations', taskTitle: 'Send the save-the-date' },
      { text: 'Print badges the night before', kind: 'TASK_NOTE', team: 'Registration', taskTitle: 'Print badges' },
      { text: 'Call everyone who asks to join a program within a week', kind: 'NEW_TASK', team: 'Volunteers & safeguarding', offsetDays: 1 },
    ]
    let order = 0
    for (const l of lessons) {
      const team = teamByName(l.team) ?? plan.teams.find((t) => t.name.toLowerCase().startsWith(l.team.split(' ')[0].toLowerCase()))
      await prisma.planLesson.create({
        data: {
          planId,
          teamId: team?.id ?? null,
          text: l.text,
          kind: l.kind,
          taskTitle: l.taskTitle ?? null,
          offsetDays: l.offsetDays ?? null,
          includeInTemplate: true,
          createdById: facilitator,
          sortOrder: ++order,
        },
      })
    }

    const sync = await syncPlanChannel(planId)
    if (!sync.ok) throw new Error(`Channel sync failed: ${sync.error}`)

    const done = await prisma.task.count({ where: { projectId: plan.projectId, archivedAt: null, status: 'COMPLETED' } })
    const total = await prisma.task.count({ where: { projectId: plan.projectId, archivedAt: null } })
    console.log(`Plan ${planId} for "${EVENT_NAME}" (event day ${eventDay}, debrief ${heldOn} 18:00).`)
    console.log(`Teams: ${teams.length}. Tasks: ${done} of ${total} done, ${notNeeded.size} closed as not needed.`)
    console.log('Guests: 146 registered, 128 checked in (71 under-18s). Budget: costs $28,600 of $30,000, income $29,020 of $23,500.')
    console.log('Sponsors: 4 People-tab contacts, each linked to its income line (Save as template leaves those lines out).')
    console.log(`Team forms in: ${teams.filter((t) => !minors.has(t.leadId) && answers[t.name] !== null).length} of ${teams.length}. Lessons: ${lessons.length}.`)
    console.log(`Open: /admin/plans/${planId}/debrief`)
  } finally {
    await prisma.$disconnect()
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
