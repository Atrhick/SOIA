/**
 * Two "waiting for times" prospects for LOCAL testing of the "this will email N waiting prospects" confirms
 * (Discovery Unblock, Hosts save, Save weekly times, a coach's own host settings).
 *
 *   npx tsx scripts/qa/seed-waiting-prospects.ts
 *
 * Run it again to reset: every run puts both prospects back to waiting (a fresh, unhandled "email me when
 * times open" request each), so the next save that opens times emails them again.
 *
 * - Same guard as seed-qa-accounts.ts: refuses to run unless DATABASE_URL is this machine's database from .env.
 *   There is no --remote-ok: this script never writes to a remote database.
 * - Run seed-qa-accounts.ts first (it needs the QA coach login).
 * - Makes the QA coach an active discovery host for ages 18-24 and 25-55 (Central time, Mon-Fri 9:00-17:00,
 *   a meeting link), with one day off 10 days from now, so each flow has something to save or unblock.
 *   These host settings are put back on every run.
 * - Prospects: waiting-1@nowtransformed.test and waiting-2@nowtransformed.test, age 25-55, status FORM_SUBMITTED.
 * - Start the dev server with EMAIL_CAPTURE_DIR=<folder> so the "times are open" emails are written to files.
 */
import { randomBytes } from 'crypto'
import { readFileSync } from 'fs'
import { resolve } from 'path'
import { PrismaClient } from '@prisma/client'
import { databaseUrl, isLocalDatabase } from '../program-info/db'

const DOMAIN = 'nowtransformed.test'
const COACH_EMAIL = `qa-coach@${DOMAIN}`
const PROSPECTS = [
  { email: `waiting-1@${DOMAIN}`, firstName: 'Wendy', lastName: 'Waiting' },
  { email: `waiting-2@${DOMAIN}`, firstName: 'Walt', lastName: 'Waiting' },
]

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

/** "YYYY-MM-DD" n days from now (Central time, the host's zone). */
function dayKey(n: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + n * 86_400_000))
}

async function main() {
  guard()
  const prisma = new PrismaClient()
  try {
    const coach = await prisma.user.findUnique({ where: { email: COACH_EMAIL }, select: { id: true, status: true } })
    if (!coach) throw new Error(`${COACH_EMAIL} not found: run scripts/qa/seed-qa-accounts.ts first.`)

    // The QA coach as an active host with weekly times and one day off.
    const hostData = {
      displayName: 'Casey Coach',
      active: true,
      ageRanges: ['AGE_18_24', 'AGE_25_55'] as ('AGE_18_24' | 'AGE_25_55')[],
      meetingUrl: 'https://meet.example.com/qa-coach',
      timezone: 'America/Chicago',
    }
    const host = await prisma.discoveryHost.upsert({ where: { userId: coach.id }, update: hostData, create: { userId: coach.id, ...hostData } })
    await prisma.discoveryAvailability.deleteMany({ where: { hostId: host.id } })
    await prisma.discoveryAvailability.createMany({
      data: [1, 2, 3, 4, 5].map((d) => ({ hostId: host.id, dayOfWeek: d, startMinute: 9 * 60, endMinute: 17 * 60 })),
    })
    const off = dayKey(10)
    await prisma.discoveryBlockedDate.deleteMany({ where: { hostId: host.id } })
    await prisma.discoveryBlockedDate.create({ data: { hostId: host.id, day: off, note: 'QA day off (seed-waiting-prospects)' } })
    console.log(`Host: ${COACH_EMAIL}, ages 18-24 and 25-55, Mon-Fri 9:00-17:00 Central, day off ${off}`)

    // Two prospects waiting to hear when times open.
    for (const p of PROSPECTS) {
      const data = {
        firstName: p.firstName,
        lastName: p.lastName,
        ageRange: 'AGE_25_55' as const,
        status: 'FORM_SUBMITTED' as const,
        journeyToken: randomBytes(24).toString('hex'),
        journeyTokenIssuedAt: new Date(),
      }
      const prospect = await prisma.prospect.upsert({ where: { email: p.email }, update: data, create: { email: p.email, ...data } })
      await prisma.discoverySlotRequest.deleteMany({ where: { prospectId: prospect.id } })
      await prisma.discoverySlotRequest.create({ data: { prospectId: prospect.id, kind: 'NOTIFY' } })
      console.log(`Waiting: ${p.email}`)
    }
    console.log('Done. Both prospects are waiting for times again.')
  } finally {
    await prisma.$disconnect()
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
