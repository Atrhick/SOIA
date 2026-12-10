/**
 * P3-14 sample data (coaches create and run events) for LOCAL testing. docs/conference-planning/BUILD-PHASE3.md "Seeds".
 *
 *   npx tsx scripts/seed-coach-event.ts
 *
 * - LOCAL ONLY: the same guard as scripts/seed-event-plan-sample.ts (localhost and the repo's .env database).
 * - Needs the QA accounts (scripts/qa/seed-qa-accounts.ts) and runs last, after the other event plan seeds.
 * - Safe to run twice: its two events are removed (only while they have no plan) and made again.
 *
 * What it makes:
 * - EVENT_PLANNING on with "Available to Coaches" on;
 * - "Coach meetup (coach test)", owned by the QA coach, for their first program (if they have one), 30 days ahead, no plan;
 * - a second coach login (qa-coach2@nowtransformed.test; password written to .env.qa.local as QA_COACH2_*, never
 *   printed) and their event "Second coach event (coach test)", which the first coach must not see;
 * - the adult QA ambassador gets the approved safeguarding lead flag (the coach does not).
 */
import { randomInt } from 'crypto'
import { readFileSync, writeFileSync } from 'fs'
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
const COACH = `qa-coach@${DOMAIN}`
const COACH2 = `qa-coach2@${DOMAIN}`
const AMBASSADOR = `qa-ambassador@${DOMAIN}`
const EVENT_NAME = 'Coach meetup (coach test)'
const OTHER_EVENT_NAME = 'Second coach event (coach test)'
const QA_FILE = resolve(__dirname, '..', '.env.qa.local')
const DAY = 86_400_000

function strongPassword(): string {
  const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz', '23456789', '!#%+=?@^_']
  const all = sets.join('')
  const chars = sets.map((s) => s[randomInt(s.length)])
  while (chars.length < 20) chars.push(all[randomInt(all.length)])
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    ;[chars[i], chars[j]] = [chars[j], chars[i]]
  }
  return chars.join('')
}

/** yyyy-MM-dd in America/Chicago, `days` from today; the event is stored at 18:00 as typed (wall clock in UTC). */
function eventStart(days: number): Date {
  const key = new Date(Date.now() + days * DAY).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })
  return new Date(`${key}T18:00:00.000Z`)
}

/** Replace (or add) the QA_COACH2_* lines in .env.qa.local, keeping every other line. */
function writeCoach2Password(password: string) {
  let lines: string[] = []
  try {
    lines = readFileSync(QA_FILE, 'utf8').split(/\r?\n/)
  } catch {
    lines = ['# QA logins for the LOCAL database only. Git-ignored (.env*.local). Never copy these anywhere shared.']
  }
  lines = lines.filter((l) => !/^QA_COACH2_(EMAIL|PASSWORD)=/.test(l))
  while (lines.length && lines[lines.length - 1] === '') lines.pop()
  lines.push(`QA_COACH2_EMAIL=${COACH2}`, `QA_COACH2_PASSWORD=${password}`, '')
  writeFileSync(QA_FILE, lines.join('\n'), { encoding: 'utf8', mode: 0o600 })
}

async function main() {
  guard()
  const { prisma } = await import('../src/lib/prisma')
  const bcrypt = (await import('bcryptjs')).default

  try {
    const users = await prisma.user.findMany({ where: { email: { in: [COACH, AMBASSADOR] } }, select: { id: true, email: true } })
    const coachUser = users.find((u) => u.email === COACH)
    const ambUser = users.find((u) => u.email === AMBASSADOR)
    if (!coachUser || !ambUser) throw new Error('Run scripts/qa/seed-qa-accounts.ts first (QA coach and ambassador not found).')
    const coachProfile = await prisma.coachProfile.findUnique({ where: { userId: coachUser.id }, select: { id: true } })
    if (!coachProfile) throw new Error('The QA coach has no coach profile. Run scripts/qa/seed-qa-accounts.ts first.')

    // ---- Flag: event planning on, available to coaches ----
    await prisma.featureConfig.upsert({
      where: { feature: 'EVENT_PLANNING' },
      update: { isEnabled: true, enabledForCoaches: true },
      create: { feature: 'EVENT_PLANNING', isEnabled: true, enabledForCoaches: true, enabledForAmbassadors: false },
    })

    // ---- Second coach (new password each run, to .env.qa.local only) ----
    const password = strongPassword()
    const hash = await bcrypt.hash(password, 12)
    const coach2 = await prisma.user.upsert({
      where: { email: COACH2 },
      update: { password: hash, role: 'COACH', extraRoles: [], status: 'ACTIVE' },
      create: { email: COACH2, password: hash, role: 'COACH', status: 'ACTIVE' },
      select: { id: true },
    })
    await prisma.coachProfile.upsert({
      where: { userId: coach2.id },
      update: {},
      create: { userId: coach2.id, firstName: 'Corey', lastName: 'Secondcoach', coachStatus: 'ACTIVE_COACH' },
    })
    writeCoach2Password(password)

    // ---- Remove this script's earlier events (never one with a plan) ----
    const old = await prisma.event.findMany({
      where: { name: { in: [EVENT_NAME, OTHER_EVENT_NAME] }, coachUserId: { in: [coachUser.id, coach2.id] } },
      select: { id: true, name: true, plan: { select: { id: true } } },
    })
    const withPlan = old.filter((e) => e.plan)
    const free = old.filter((e) => !e.plan)
    if (free.length) await prisma.event.deleteMany({ where: { id: { in: free.map((e) => e.id) } } })
    if (withPlan.length) {
      console.log(`Kept ${withPlan.length} earlier test event(s) that now have a plan (archive the plan by hand to start over).`)
    }

    // ---- Events ----
    const program = await prisma.coachProgram.findFirst({ where: { coachId: coachProfile.id }, orderBy: { createdAt: 'asc' }, select: { id: true, name: true } })
    let eventId = withPlan.find((e) => e.name === EVENT_NAME)?.id
    if (!eventId) {
      const e = await prisma.event.create({
        data: {
          name: EVENT_NAME,
          description: 'A test meetup made by a coach for their own program (P3-14).',
          location: 'Community center, Las Vegas',
          startDate: eventStart(30),
          isActive: true,
          createdById: coachUser.id,
          coachUserId: coachUser.id,
          programId: program?.id ?? null,
        },
        select: { id: true },
      })
      eventId = e.id
    }
    if (!withPlan.some((e) => e.name === OTHER_EVENT_NAME)) {
      await prisma.event.create({
        data: {
          name: OTHER_EVENT_NAME,
          description: 'Belongs to the second coach. The first coach must not see it.',
          location: 'Online',
          startDate: eventStart(40),
          isActive: true,
          createdById: coach2.id,
          coachUserId: coach2.id,
        },
      })
    }

    // ---- Approved safeguarding lead: the adult QA ambassador (not the coach) ----
    const admin = await prisma.user.findFirst({ where: { email: `qa-admin@${DOMAIN}` }, select: { id: true } })
    await prisma.user.update({
      where: { id: ambUser.id },
      data: { safeguardingLeadApprovedAt: new Date(), safeguardingLeadApprovedById: admin?.id ?? null },
    })
    await prisma.user.update({ where: { id: coachUser.id }, data: { safeguardingLeadApprovedAt: null, safeguardingLeadApprovedById: null } })

    const other = await prisma.event.findFirst({ where: { name: OTHER_EVENT_NAME, coachUserId: coach2.id }, select: { id: true } })
    console.log('Coach events ready.')
    console.log(`  Coach login: ${COACH} (password: QA_COACH_PASSWORD in .env.qa.local)`)
    console.log(`  Second coach login: ${COACH2} (password: QA_COACH2_PASSWORD in .env.qa.local)`)
    console.log(`  Program: ${program ? program.name : 'none (the QA coach has no program; the event is "Not for one program")'}`)
    console.log(`  Events page: /coach/events`)
    console.log(`  Plan this event: /coach/events/${eventId}/plan/new`)
    console.log(`  Second coach's event (must be a 404 for the first coach): /coach/events/${other?.id}/plan/new`)
    console.log(`  Approved safeguarding lead: ${AMBASSADOR}. Admin oversight: /admin/plans/coach-events`)
  } finally {
    await prisma.$disconnect()
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
