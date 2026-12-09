/**
 * QA accounts for LOCAL testing: one ACTIVE login per role, plus sample tasks.
 *
 *   npx tsx scripts/qa/seed-qa-accounts.ts
 *
 * - Refuses to run unless DATABASE_URL points at this machine (localhost / 127.0.0.1) AND the same
 *   port and database as the repo's .env (the shared remote guard in scripts/program-info/db.ts).
 *   There is no --remote-ok: this script never writes to a remote database.
 * - Idempotent: accounts are created or updated by email. Every run sets a NEW strong random password
 *   for each account and writes the list to .env.qa.local (git-ignored by `.env*.local`).
 *   Passwords are never printed.
 * - Sample tasks for the coach and the adult ambassador are replaced on every run (overdue, due today,
 *   upcoming, no date, done this week, done earlier, one waiting, one with finished time logged).
 * - Turns PROJECT_MANAGEMENT on for ambassadors in the local database, so QA can test My tasks.
 */
import { randomInt } from 'crypto'
import { readFileSync, writeFileSync } from 'fs'
import { resolve } from 'path'
import bcrypt from 'bcryptjs'
import { PrismaClient, type UserRole } from '@prisma/client'
import { databaseUrl, isLocalDatabase } from '../program-info/db'

const DOMAIN = 'nowtransformed.test'
const OUT_FILE = resolve(__dirname, '..', '..', '.env.qa.local')

function envFileUrl(): string | null {
  try {
    const line = readFileSync(resolve(__dirname, '..', '..', '.env'), 'utf8').split(/\r?\n/).find((l) => /^\s*DATABASE_URL\s*=/.test(l))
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

/** 20 characters with upper, lower, digit and symbol: meets the app's rules (8+, upper, lower, number). */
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

const DAY = 86_400_000

/** yyyy-MM-dd in America/Chicago, shifted by `days`. */
function chicagoDay(days = 0): string {
  return new Date(Date.now() + days * DAY).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })
}
const due = (days: number) => new Date(`${chicagoDay(days)}T00:00:00.000Z`)

interface Account {
  key: string
  email: string
  role: UserRole
  first: string
  last: string
}

const ACCOUNTS: Account[] = [
  { key: 'ADMIN', email: `qa-admin@${DOMAIN}`, role: 'ADMIN', first: 'Quinn', last: 'Admin' },
  { key: 'SUBADMIN', email: `qa-subadmin@${DOMAIN}`, role: 'SUB_ADMIN', first: 'Sam', last: 'Subadmin' },
  { key: 'COACH', email: `qa-coach@${DOMAIN}`, role: 'COACH', first: 'Casey', last: 'Coach' },
  { key: 'AMBASSADOR', email: `qa-ambassador@${DOMAIN}`, role: 'AMBASSADOR', first: 'Avery', last: 'Ambassador' },
  { key: 'MINOR', email: `qa-minor@${DOMAIN}`, role: 'AMBASSADOR', first: 'Mia', last: 'Minor' },
  { key: 'PARENT', email: `qa-parent@${DOMAIN}`, role: 'PARENT', first: 'Pat', last: 'Parent' },
  { key: 'PROVIDER', email: `qa-provider@${DOMAIN}`, role: 'SERVICE_PROVIDER', first: 'Parker', last: 'Provider' },
  { key: 'AFFILIATE', email: `qa-affiliate@${DOMAIN}`, role: 'BUSINESS_AFFILIATE', first: 'Alex', last: 'Affiliate' },
  { key: 'VOLUNTEER', email: `qa-volunteer@${DOMAIN}`, role: 'VOLUNTEER', first: 'Val', last: 'Volunteer' },
]

async function main() {
  guard()
  const prisma = new PrismaClient()
  try {
    const passwords = new Map<string, string>()
    const ids = new Map<string, string>()

    for (const a of ACCOUNTS) {
      const password = strongPassword()
      passwords.set(a.key, password)
      const hash = await bcrypt.hash(password, 12)
      const user = await prisma.user.upsert({
        where: { email: a.email },
        update: { password: hash, role: a.role, extraRoles: [], status: 'ACTIVE' },
        create: { email: a.email, password: hash, role: a.role, status: 'ACTIVE' },
        select: { id: true },
      })
      ids.set(a.key, user.id)
    }
    const id = (k: string) => ids.get(k)!
    const acct = (k: string) => ACCOUNTS.find((a) => a.key === k)!

    // Coach with onboarding finished, so /coach opens the dashboard.
    const coach = await prisma.coachProfile.upsert({
      where: { userId: id('COACH') },
      update: { firstName: acct('COACH').first, lastName: acct('COACH').last, coachStatus: 'ACTIVE_COACH' },
      create: { userId: id('COACH'), firstName: acct('COACH').first, lastName: acct('COACH').last, coachStatus: 'ACTIVE_COACH' },
      select: { id: true },
    })

    const years = (n: number) => new Date(Date.UTC(new Date().getUTCFullYear() - n, 0, 15))
    const ambassadorData = (k: string, dob: Date) => ({
      coachId: coach.id,
      firstName: acct(k).first,
      lastName: acct(k).last,
      email: acct(k).email,
      dateOfBirth: dob,
      status: 'APPROVED' as const,
    })
    await prisma.ambassador.upsert({
      where: { userId: id('AMBASSADOR') },
      update: ambassadorData('AMBASSADOR', years(20)),
      create: { userId: id('AMBASSADOR'), ...ambassadorData('AMBASSADOR', years(20)) },
    })
    // Age 15 this year (born in January 15 years ago), with the parent login linked.
    const parent = acct('PARENT')
    const minorExtra = {
      parentFirstName: parent.first,
      parentLastName: parent.last,
      parentEmail: parent.email,
      parentRelationship: 'Parent',
      parentalConsentGiven: true,
      parentalConsentDate: new Date(),
      parentUserId: id('PARENT'),
    }
    await prisma.ambassador.upsert({
      where: { userId: id('MINOR') },
      update: { ...ambassadorData('MINOR', years(15)), ...minorExtra },
      create: { userId: id('MINOR'), ...ambassadorData('MINOR', years(15)), ...minorExtra },
    })

    for (const k of ['PROVIDER', 'AFFILIATE', 'VOLUNTEER'] as const) {
      const a = acct(k)
      const data = { type: a.role as 'SERVICE_PROVIDER' | 'BUSINESS_AFFILIATE' | 'VOLUNTEER', status: 'ACTIVE' as const, firstName: a.first, lastName: a.last }
      await prisma.associateProfile.upsert({ where: { userId: id(k) }, update: data, create: { userId: id(k), ...data } })
    }

    // Tasks on for ambassadors (local only); the rest of the feature row is left as it is.
    await prisma.featureConfig.upsert({
      where: { feature: 'PROJECT_MANAGEMENT' },
      update: { isEnabled: true, enabledForAmbassadors: true },
      create: { feature: 'PROJECT_MANAGEMENT', isEnabled: true, enabledForCoaches: true, enabledForAmbassadors: true },
    })

    // ---- Sample tasks: replaced every run ----
    const qaIds = Array.from(ids.values())
    const old = await prisma.task.findMany({
      where: { OR: [{ assigneeId: { in: qaIds } }, { createdById: { in: qaIds } }] },
      select: { id: true },
    })
    const oldIds = old.map((t) => t.id)
    await prisma.timeEntry.deleteMany({ where: { OR: [{ userId: { in: qaIds } }, { taskId: { in: oldIds } }] } })
    await prisma.auditLog.deleteMany({ where: { entityType: 'Task', entityId: { in: oldIds } } })
    await prisma.task.deleteMany({ where: { id: { in: oldIds } } })
    await prisma.adminNotification.deleteMany({ where: { userId: { in: qaIds }, type: 'TASK' } })

    const program = await prisma.coachProgram.findFirst({ where: { parentProgramId: null }, select: { id: true }, orderBy: { name: 'asc' } })
    const shared = await prisma.project.findFirst({ where: { isShared: true, archivedAt: null }, select: { id: true }, orderBy: { name: 'asc' } })
    const now = Date.now()

    type Seed = {
      title: string
      by: string
      due?: number
      status?: 'TODO' | 'IN_PROGRESS' | 'COMPLETED'
      doneDaysAgo?: number
      waiting?: string
      program?: boolean
      project?: boolean
      timeMinutes?: number
    }
    const forPerson = (who: 'COACH' | 'AMBASSADOR'): Seed[] => [
      { title: 'Send the welcome pack to new ambassadors', by: 'ADMIN', due: -3, project: true },
      { title: 'Call back the three people from Saturday', by: 'COACH', due: -1, status: 'IN_PROGRESS', program: true },
      { title: 'Prepare week 3 session notes', by: who, due: 0, program: true },
      { title: 'Confirm the venue for the showcase', by: 'ADMIN', due: 0, status: 'IN_PROGRESS', waiting: 'Head office sending the booking form' },
      { title: 'Read the new sponsorship guide', by: 'ADMIN', due: 2 },
      { title: 'Plan next month\'s outreach', by: who, due: 9, project: true },
      { title: 'Update my invite profile photo', by: who },
      { title: 'Write a thank-you note to the host', by: who, status: 'COMPLETED', doneDaysAgo: 2 },
      { title: 'Share the event recap', by: 'ADMIN', status: 'COMPLETED', doneDaysAgo: 5, due: -6, timeMinutes: 70 },
      { title: 'Sort last month\'s receipts', by: who, status: 'COMPLETED', doneDaysAgo: 14 },
      { title: 'Draft the program flyer', by: who, due: 4, status: 'IN_PROGRESS', timeMinutes: 45, project: true },
    ]

    let count = 0
    for (const who of ['COACH', 'AMBASSADOR'] as const) {
      for (const s of forPerson(who)) {
        const creator = s.by === 'COACH' && who === 'COACH' ? 'COACH' : s.by
        const task = await prisma.task.create({
          data: {
            title: s.title,
            assigneeId: id(who),
            createdById: id(creator),
            assignedById: id(creator),
            status: s.status ?? 'TODO',
            dueDate: s.due === undefined ? null : due(s.due),
            completedAt: s.doneDaysAgo === undefined ? null : new Date(now - s.doneDaysAgo * DAY),
            waitingOn: s.waiting ?? null,
            waitingSince: s.waiting ? new Date(now - 2 * DAY) : null,
            programId: s.program && program ? program.id : null,
            projectId: s.project && shared ? shared.id : null,
          },
          select: { id: true },
        })
        await prisma.auditLog.create({
          data: {
            userId: id(creator),
            action: creator === who ? 'TASK_CREATED' : 'TASK_ASSIGNED',
            entityType: 'Task',
            entityId: task.id,
            details: JSON.stringify(creator === who ? { title: s.title } : { to: id(who), title: s.title }),
          },
        })
        if (s.timeMinutes) {
          // A finished stretch of time on this task (for testing archive + "time logged").
          const start = new Date(now - 3 * DAY)
          await prisma.timeEntry.create({
            data: {
              userId: id(who),
              taskId: task.id,
              projectId: s.project && shared ? shared.id : null,
              description: s.title,
              startTime: start,
              endTime: new Date(start.getTime() + s.timeMinutes * 60_000),
            },
          })
        }
        count++
      }
    }

    // ---- Passwords: to .env.qa.local only, never the console ----
    const lines = [
      '# QA logins for the LOCAL database only. Written by scripts/qa/seed-qa-accounts.ts.',
      '# New passwords on every run. Git-ignored (.env*.local). Never copy these anywhere shared.',
      `# Written ${new Date().toISOString()}`,
      ...ACCOUNTS.flatMap((a) => [`QA_${a.key}_EMAIL=${a.email}`, `QA_${a.key}_PASSWORD=${passwords.get(a.key)}`]),
      '',
    ]
    writeFileSync(OUT_FILE, lines.join('\n'), { encoding: 'utf8', mode: 0o600 })

    console.log(`Accounts ready: ${ACCOUNTS.map((a) => a.email).join(', ')}`)
    console.log(`Sample tasks: ${count} (coach and adult ambassador). PROJECT_MANAGEMENT on for ambassadors.`)
    console.log(`Passwords written to ${OUT_FILE} (not shown here).`)
  } finally {
    await prisma.$disconnect()
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
