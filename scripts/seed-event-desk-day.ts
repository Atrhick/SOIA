/**
 * A Check-in desk test event for LOCAL testing (docs/conference-planning/SPEC.md P3-7, BUILD-PHASE3.md Seeds).
 *
 *   npx tsx scripts/seed-event-desk-day.ts
 *
 * - LOCAL ONLY: the same guard as scripts/seed-event-plan-sample.ts (localhost and the same database as .env).
 *   There is no --remote-ok.
 * - Needs the QA accounts (npx tsx scripts/qa/seed-qa-accounts.ts). Passwords are never read or printed.
 * - Safe to run twice: the "Community Meeting (desk test)" plan (and its guests, desk log, run of show, channels)
 *   is removed and built again, and the event is moved to TODAY (America/Chicago) on every run.
 *
 * The mock-up's people are played by the QA accounts:
 *   Ben Carson (guest-team lead, FULL)  = the QA coach
 *   Sheila (adult team member, DESK)    = the adult QA ambassador
 *   Tendai (under-18 member, Ben supervises) = the under-18 QA ambassador
 *   event lead and safeguarding lead     = the QA admin
 *
 * What it makes: the EVENT_PLANNING flag on; a MEETING plan dated today (plan zone America/Chicago), its one team
 * handling guests; 40 places, 36 REGISTERED guests (28 adults + 8 under-18s: 6 consent CONFIRMED incl. "Jordan" with
 * a pickup adult, 1 PENDING with a live consent link, 1 MISSING), 2 adults already checked in by Ben, 1 on the
 * waiting list, 1 cancelled; 3 run-of-show rows on point for Ben. Guest emails are @example.com.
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

const EVENT_NAME = 'Community Meeting (desk test)'
const ZONE = 'America/Chicago'
const BASE_URL = process.env.QA_BASE_URL || 'http://localhost:3020'

const ADULTS: [string, string][] = [
  ['Avery', 'Brooks'], ['Blake', 'Carter'], ['Casey', 'Diaz'], ['Dana', 'Ellis'], ['Eli', 'Foster'], ['Frankie', 'Garcia'],
  ['Gray', 'Hughes'], ['Harper', 'Ito'], ['Indy', 'James'], ['Jules', 'Khan'], ['Kai', 'Lopez'], ['Lane', 'Morgan'],
  ['Morgan', 'Nguyen'], ['Noa', 'Ortiz'], ['Oakley', 'Patel'], ['Parker', 'Quinn'], ['Quincy', 'Reyes'], ['Reese', 'Silva'],
  ['Rowan', 'Turner'], ['Sage', 'Usman'], ['Skyler', 'Vance'], ['Tatum', 'Wong'], ['Uma', 'Xu'], ['Val', 'Young'],
  ['Wren', 'Zamora'], ['José', 'Núñez'], ['Ximena', 'Álvarez'], ['Yael', 'Bennett'],
]
// [first, last, consent, pickup]
const MINORS: [string, string, 'CONFIRMED' | 'PENDING' | 'MISSING', string | null][] = [
  ['Jordan', 'Smith', 'CONFIRMED', 'Pat Smith'],
  ['Amara', 'Lee', 'CONFIRMED', 'Grace Lee'],
  ['Bryce', 'Moore', 'CONFIRMED', 'Tom Moore'],
  ['Chloe', 'Park', 'CONFIRMED', 'Min Park'],
  ['Diego', 'Ramos', 'CONFIRMED', 'Luz Ramos'],
  ['Esme', 'Ward', 'CONFIRMED', 'Ivy Ward'],
  ['Finn', 'Cole', 'PENDING', null],
  ['Gia', 'Hart', 'MISSING', null],
]

async function main() {
  guard()
  // Imported after the guard so nothing touches a database before it has been checked.
  const { prisma } = await import('../src/lib/prisma')
  const { createPlanRecords } = await import('../src/lib/event-plans/server')
  const { syncPlanChannel, minorIdsAmong } = await import('../src/lib/event-plans/safeguarding-server')
  const { checkAddMember } = await import('../src/lib/event-plans/safeguarding')
  const { PLAN_TEMPLATES } = await import('../src/lib/event-plans/templates')
  const { dedupeKey } = await import('../src/lib/event-plans/guests')
  const { consentTokenFor, hashToken, placeTokenFor } = await import('../src/lib/event-plans/guest-consent')
  const { purgeAfterDay } = await import('../src/lib/event-plans/desk')

  try {
    // ---- QA accounts ----
    const users = await prisma.user.findMany({ where: { email: { in: Object.values(EMAILS) } }, select: { id: true, email: true } })
    const idOf = (email: string) => users.find((u) => u.email === email)?.id
    const admin = idOf(EMAILS.ADMIN)
    const ben = idOf(EMAILS.COACH)
    const sheila = idOf(EMAILS.AMBASSADOR)
    const tendai = idOf(EMAILS.MINOR)
    if (!admin || !ben || !sheila || !tendai) {
      console.error('The QA accounts are missing. Run first: npx tsx scripts/qa/seed-qa-accounts.ts')
      process.exit(1)
    }
    const minors = await minorIdsAmong([admin, ben, sheila, tendai])
    if (!minors.has(tendai) || minors.has(ben) || minors.has(admin) || minors.has(sheila)) {
      console.error('The QA accounts are not as expected (the minor must be under 18, the others adults). Re-run the QA seed.')
      process.exit(1)
    }

    await prisma.featureConfig.upsert({
      where: { feature: 'EVENT_PLANNING' },
      update: { isEnabled: true },
      create: { feature: 'EVENT_PLANNING', isEnabled: true },
    })

    // ---- The event, dated today in Chicago (stored as the UTC day, like the events form) ----
    const today = new Date().toLocaleDateString('en-CA', { timeZone: ZONE })
    const eventData = {
      name: EVENT_NAME,
      description: 'Local desk test. (Sample.)',
      location: 'Community Room, Chicago',
      startDate: new Date(`${today}T15:00:00.000Z`),
      endDate: new Date(`${today}T23:00:00.000Z`),
      isActive: true,
    }
    const existing = await prisma.event.findFirst({ where: { name: EVENT_NAME }, select: { id: true }, orderBy: { createdAt: 'asc' } })
    const event = existing
      ? await prisma.event.update({ where: { id: existing.id }, data: eventData, select: { id: true } })
      : await prisma.event.create({ data: eventData, select: { id: true } })

    // ---- Remove the previous desk-test plan ----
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
        prisma.eventPlan.delete({ where: { id: old.id } }), // guests, desk log, run of show go with it (Cascade)
        prisma.project.deleteMany({ where: { id: old.projectId } }),
        prisma.collaborationChannel.deleteMany({ where: { id: { in: channelIds } } }),
      ])
      console.log('Removed the previous desk-test plan.')
    }

    // ---- The plan (MEETING: one team, which handles guests) ----
    const template = PLAN_TEMPLATES.MEETING
    const { planId } = await createPlanRecords({
      eventId: event.id,
      kind: 'MEETING',
      eventLeadId: admin,
      safeguardingLeadId: admin,
      teams: template.teams.map((t) => ({ key: t.key, include: true, leadId: ben })),
      createdById: admin,
      timeZone: ZONE,
    })
    const plan = await prisma.eventPlan.findUniqueOrThrow({
      where: { id: planId },
      select: { id: true, safeguardingLeadId: true, teams: { select: { id: true, name: true, adultsOnly: true, handlesGuests: true } } },
    })
    const team = plan.teams[0]
    if (!team) throw new Error('The meeting template made no team.')
    if (!team.handlesGuests) await prisma.planTeam.update({ where: { id: team.id }, data: { handlesGuests: true } })

    await prisma.planTeamMember.upsert({
      where: { teamId_userId: { teamId: team.id, userId: sheila } },
      update: {},
      create: { teamId: team.id, userId: sheila },
    })
    const minorCheck = checkAddMember({
      teamAdultsOnly: team.adultsOnly,
      personIsMinor: true,
      supervisorId: ben,
      supervisorIsMinor: false,
      safeguardingLeadId: plan.safeguardingLeadId,
    })
    if (minorCheck) throw new Error(`Could not add the under-18 member: ${minorCheck}`)
    await prisma.planTeamMember.upsert({
      where: { teamId_userId: { teamId: team.id, userId: tendai } },
      update: { supervisorId: ben, consentOnFile: true, consentRecordedAt: new Date(), consentRecordedById: admin, dayRole: 'Welcome table' },
      create: { teamId: team.id, userId: tendai, supervisorId: ben, consentOnFile: true, consentRecordedAt: new Date(), consentRecordedById: admin, dayRole: 'Welcome table' },
    })

    // ---- Guests ----
    const now = new Date()
    let seq = 0
    const rows: Parameters<typeof prisma.eventGuest.create>[0]['data'][] = []
    ADULTS.forEach(([first, last], i) => {
      const email = `${first.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()}.${last.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()}@example.com`
      rows.push({
        planId,
        firstName: first,
        lastName: last,
        isMinor: false,
        email,
        phone: `(312) 555-01${String(i).padStart(2, '0')}`,
        needs: i === 3 ? 'Wheelchair access, please' : i === 7 ? 'Vegetarian' : null,
        status: 'REGISTERED',
        source: i < 20 ? 'SIGNUP' : 'ADDED',
        consent: 'NOT_NEEDED',
        dedupeKey: dedupeKey({ isMinor: false, email, firstName: first, lastName: last }),
        changeSeq: ++seq,
      })
    })
    MINORS.forEach(([first, last, consent, pickup], i) => {
      const parentEmail = consent === 'MISSING' ? null : `parent.${last.toLowerCase()}@example.com`
      rows.push({
        planId,
        firstName: first,
        lastName: last,
        isMinor: true,
        status: 'REGISTERED',
        source: consent === 'MISSING' ? 'UPLOAD' : 'SIGNUP',
        consent,
        parentName: consent === 'MISSING' ? null : `${pickup?.split(' ')[0] ?? 'Sam'} ${last}`,
        parentEmail,
        parentPhone: consent === 'MISSING' ? null : `(312) 555-02${String(i).padStart(2, '0')}`,
        parentRelationship: consent === 'MISSING' ? null : 'Parent',
        pickupName: pickup,
        pickupPhone: pickup ? `(312) 555-03${String(i).padStart(2, '0')}` : null,
        photoConsent: consent === 'CONFIRMED' ? i !== 2 : null,
        consentConfirmedAt: consent === 'CONFIRMED' ? now : null,
        consentSignature: consent === 'CONFIRMED' ? pickup : null,
        dedupeKey: dedupeKey({ isMinor: true, parentEmail, firstName: first, lastName: last }),
        changeSeq: ++seq,
      })
    })
    rows.push({
      planId, firstName: 'Wally', lastName: 'Waitlist', isMinor: false, email: 'wally.waitlist@example.com', status: 'WAITLISTED', waitlistedAt: now,
      source: 'SIGNUP', consent: 'NOT_NEEDED', dedupeKey: 'wally.waitlist@example.com', changeSeq: ++seq,
    })
    rows.push({
      planId, firstName: 'Carl', lastName: 'Cancelled', isMinor: false, email: 'carl.cancelled@example.com', status: 'CANCELLED', cancelledAt: now,
      cancelledReason: 'Guest cancelled', source: 'SIGNUP', consent: 'NOT_NEEDED', dedupeKey: 'carl.cancelled@example.com', changeSeq: ++seq,
    })

    const created: { id: string; firstName: string; lastName: string; consent: string; createdAt: Date }[] = []
    // Signed up three days ago, so the seeded check-ins below come after the sign-up (the desk clamps every op
    // time to the guest's sign-up, QA S1).
    const signedUpAt = new Date(now.getTime() - 3 * 86_400_000)
    for (const data of rows) {
      const g = await prisma.eventGuest.create({ data: { ...data, createdAt: signedUpAt }, select: { id: true, firstName: true, lastName: true, consent: true, createdAt: true } })
      await prisma.eventGuest.update({ where: { id: g.id }, data: { manageTokenHash: hashToken(placeTokenFor({ id: g.id, createdAt: g.createdAt })) } })
      created.push(g)
    }

    // The PENDING under-18 gets a live consent link (printed below).
    const pending = created.find((g) => g.consent === 'PENDING')
    let consentUrl: string | null = null
    if (pending) {
      const token = consentTokenFor({ id: pending.id, consentRequestCount: 1, consentRequestedAt: now })
      await prisma.eventGuest.update({
        where: { id: pending.id },
        data: { consentRequestedAt: now, consentRequestCount: 1, consentTokenHash: hashToken(token) },
      })
      consentUrl = `${BASE_URL}/event-consent/${token}`
    }

    // Two adults already checked in by Ben at the desk.
    const checkedIn = created.slice(0, 2)
    for (let i = 0; i < checkedIn.length; i++) {
      const g = checkedIn[i]
      const at = new Date(now.getTime() - (20 - i * 5) * 60_000)
      const opId = `seed-desk-${g.id}`
      await prisma.eventGuest.update({ where: { id: g.id }, data: { checkedInAt: at, checkedInById: ben, checkedInOpId: opId, changeSeq: ++seq } })
      await prisma.guestDeskEvent.create({
        data: { planId, guestId: g.id, clientGuestId: g.id, kind: 'CHECK_IN', clientOpId: opId, deviceId: 'seed-device', byId: ben, happenedAt: at, receivedAt: at, outcome: 'APPLIED' },
      })
    }

    await prisma.eventPlan.update({
      where: { id: planId },
      data: { guestCapacity: 40, signupOpen: false, minorsWelcome: true, deskPurgeAfterDays: 1, guestSeq: seq, guestPriceNote: 'Free · under-18s welcome with a parent’s OK' },
    })

    // ---- Run of show: three rows on point for Ben, today ----
    await prisma.runOfShowItem.createMany({
      data: [
        { planId, day: today, startTime: '08:00', minutes: 30, title: 'Set up the check-in desk', place: 'Foyer', ownerId: ben, audiences: ['CHECK_IN'], sortOrder: 0 },
        { planId, day: today, startTime: '08:30', minutes: 150, title: 'Check-in and walk-ups', place: 'Foyer', ownerId: ben, audiences: ['CHECK_IN'], support: 'Sheila, Tendai (with Ben)', sortOrder: 1 },
        { planId, day: today, startTime: '15:30', minutes: 60, title: 'Under-18 sign-out', place: 'Foyer', ownerId: ben, audiences: ['CHECK_IN'], sortOrder: 2 },
      ],
    })

    const sync = await syncPlanChannel(planId)
    if (!sync.ok) throw new Error(`Channel sync failed: ${sync.error}`)

    const registered = rows.filter((r) => r.status === 'REGISTERED').length
    console.log(`Plan ${planId}: "${EVENT_NAME}", event day ${today} (${ZONE}); the desk list is wiped after ${purgeAfterDay(today, 1)}.`)
    console.log(`Guests: ${registered} registered of 40 places (${ADULTS.length} adults, ${MINORS.length} under 18), 1 waiting list, 1 cancelled, ${checkedIn.length} checked in.`)
    console.log('People: Ben = the QA coach (team lead, FULL); Sheila = the adult QA ambassador (DESK); Tendai = the under-18 QA ambassador (no desk).')
    console.log(`Desk:    ${BASE_URL}/desk/${planId}`)
    if (consentUrl) console.log(`Consent link for ${pending?.firstName} (PENDING): ${consentUrl}`)
    console.log('Sign in with the QA accounts in .env.qa.local (not printed).')
  } finally {
    await prisma.$disconnect()
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
