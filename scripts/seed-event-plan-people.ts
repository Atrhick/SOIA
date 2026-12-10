/**
 * Sample speakers, sponsors and vendors (PlanContact) for the local sample event plan (People.dc.html).
 *
 *   npx tsx scripts/seed-event-plan-people.ts
 *
 * - Run AFTER scripts/seed-event-plan-sample.ts (it needs the "Leadership Summit 2027" plan).
 * - LOCAL ONLY: the same guard as the sample seed (localhost and the same database as .env). No --remote-ok.
 * - Safe to run twice: its 11 contacts are matched by name on the plan and updated in place (so budget lines
 *   that point at them keep their link); any extra copies of the same names are removed.
 * - All names are invented. Emails use example.com and phones are 555 numbers. Owners are spread over the
 *   plan's adults (never an under-18).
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

const EVENT_NAME = 'Leadership Summit 2027'

type Kind = 'SPEAKER' | 'SPONSOR' | 'VENDOR'
type Stage = 'INVITED' | 'CONTRACT_SENT' | 'CONFIRMED' | 'PAID' | 'DECLINED'
type Seed = {
  kind: Kind
  name: string
  organization: string | null
  role: string
  email: string
  phone: string
  owner: number // index into the plan's adults (wraps)
  team: string // team name on the plan
  stage: Stage
  missing: string[]
  have: string[]
  nextStep: string
  nextStepDue: string
  notes: string | null
}

// Owners in the mock-up: 0 = Shirley (event lead), 1 = Lina, 2 = Julio, 3 = Daniella, 4 = Sheila, 5 = Justin.
const CONTACTS: Seed[] = [
  { kind: 'SPEAKER', name: 'Keynote speaker', organization: 'Silver State Leadership Institute', role: 'Keynote', email: 'keynote@example.com', phone: '(702) 555-0110', owner: 0, team: 'Program & speakers', stage: 'CONFIRMED', missing: ['headshot', 'AV needs', 'travel'], have: ['bio'], nextStep: 'Book travel', nextStepDue: '2027-01-15', notes: null },
  { kind: 'SPEAKER', name: 'Panel: Leading in your neighborhood', organization: 'Southwest Founders Circle', role: 'Panel', email: 'panel@example.com', phone: '(702) 555-0111', owner: 1, team: 'Program & speakers', stage: 'INVITED', missing: ['bio', 'headshot', 'AV needs', 'travel'], have: [], nextStep: 'Chase a reply', nextStepDue: '2026-12-18', notes: null },
  { kind: 'SPEAKER', name: 'Workshop: civic action', organization: 'Mojave Youth Council', role: 'Workshop', email: 'workshop@example.com', phone: '(702) 555-0112', owner: 1, team: 'Program & speakers', stage: 'CONFIRMED', missing: ['AV needs'], have: ['bio', 'headshot', 'travel'], nextStep: 'Send the AV form', nextStepDue: '2027-01-08', notes: 'Local, no travel needed.' },
  { kind: 'SPONSOR', name: 'Valley Credit Union', organization: null, role: 'Gold sponsor', email: 'sponsorships@example.com', phone: '(702) 555-0120', owner: 0, team: 'Sponsors & fundraising', stage: 'PAID', missing: ['logo'], have: ['invoice sent', 'signed letter'], nextStep: 'Get logo for the program', nextStepDue: '2027-01-15', notes: null },
  { kind: 'SPONSOR', name: 'Red Rock Community Foundation', organization: null, role: 'Silver sponsor', email: 'grants@example.com', phone: '(702) 555-0121', owner: 0, team: 'Sponsors & fundraising', stage: 'CONTRACT_SENT', missing: ['invoice sent', 'signed letter'], have: ['logo'], nextStep: 'Chase the signed letter', nextStepDue: '2026-12-14', notes: null },
  { kind: 'SPONSOR', name: 'Desert Bloom Grocers', organization: null, role: 'Silver sponsor', email: 'community@example.com', phone: '(702) 555-0122', owner: 3, team: 'Sponsors & fundraising', stage: 'CONTRACT_SENT', missing: [], have: ['logo', 'invoice sent', 'signed letter'], nextStep: 'Second payment due', nextStepDue: '2027-01-31', notes: 'Half paid.' },
  { kind: 'SPONSOR', name: 'Summit Outdoor Gear', organization: null, role: 'Prospect', email: 'events@example.com', phone: '(702) 555-0123', owner: 0, team: 'Sponsors & fundraising', stage: 'INVITED', missing: ['logo', 'invoice sent', 'signed letter'], have: [], nextStep: 'Send the sponsor package', nextStepDue: '2026-12-20', notes: null },
  { kind: 'VENDOR', name: 'Desert Sky Conference Center', organization: null, role: 'Venue', email: 'bookings@example.com', phone: '(702) 555-0130', owner: 2, team: 'Venue & logistics', stage: 'CONFIRMED', missing: ['insurance cert', 'contract'], have: ['invoice'], nextStep: 'Get the signed contract', nextStepDue: '2026-12-05', notes: 'Waiting on the venue.' },
  { kind: 'VENDOR', name: 'Bright Stage AV', organization: null, role: 'AV and sound', email: 'quotes@example.com', phone: '(702) 555-0131', owner: 2, team: 'Venue & logistics', stage: 'INVITED', missing: ['insurance cert', 'contract', 'invoice'], have: [], nextStep: 'Book AV', nextStepDue: '2026-12-07', notes: 'Blocked by the venue contract.' },
  { kind: 'VENDOR', name: 'Sagebrush Catering', organization: null, role: 'Catering', email: 'orders@example.com', phone: '(702) 555-0132', owner: 4, team: 'Venue & logistics', stage: 'CONFIRMED', missing: [], have: ['insurance cert', 'contract', 'invoice'], nextStep: 'Send final numbers', nextStepDue: '2027-04-09', notes: 'Deposit paid.' },
  { kind: 'VENDOR', name: 'Neon Sign & Print', organization: null, role: 'Printing', email: 'print@example.com', phone: '(702) 555-0133', owner: 5, team: 'Marketing & invitations', stage: 'CONFIRMED', missing: [], have: ['insurance cert', 'contract', 'invoice'], nextStep: 'Approve the program proof', nextStepDue: '2027-03-26', notes: null },
]

async function main() {
  guard()
  // Imported after the guard so nothing touches a database before it has been checked.
  const { prisma } = await import('../src/lib/prisma')
  const { minorIdsAmong } = await import('../src/lib/event-plans/safeguarding-server')
  const { checkContactOwner, planPeopleIds } = await import('../src/lib/event-plans/contacts')

  try {
    const plan = await prisma.eventPlan.findFirst({
      where: { event: { name: EVENT_NAME }, archivedAt: null },
      include: { teams: { include: { members: true }, orderBy: { sortOrder: 'asc' } } },
      orderBy: { createdAt: 'desc' },
    })
    if (!plan) {
      console.error(`No plan for "${EVENT_NAME}". Run scripts/seed-event-plan-sample.ts first.`)
      process.exit(1)
    }

    const teams = plan.teams.map((t) => ({ leadId: t.leadId, memberIds: [t.leadId, ...t.members.map((m) => m.userId)] }))
    const people = planPeopleIds({ eventLeadId: plan.eventLeadId, safeguardingLeadId: plan.safeguardingLeadId, teams })
    const minors = await minorIdsAmong(people)
    // Adults in a stable order: event lead, then team leads, then members.
    const adults = people.filter((id) => !minors.has(id))
    if (adults.length === 0) throw new Error('The sample plan has no adults.')
    const teamId = (name: string) => plan.teams.find((t) => t.name === name)?.id ?? null

    let created = 0
    let updated = 0
    for (const c of CONTACTS) {
      const ownerId = adults[c.owner % adults.length]
      const err = checkContactOwner({ ownerId, planPeopleIds: people, minorIds: Array.from(minors) })
      if (err) throw new Error(`${c.name}: ${err}`)
      const data = {
        kind: c.kind,
        name: c.name,
        organization: c.organization,
        role: c.role,
        email: c.email,
        phone: c.phone,
        ownerId,
        teamId: teamId(c.team),
        stage: c.stage,
        missing: c.missing,
        have: c.have,
        nextStep: c.nextStep,
        nextStepDue: c.nextStepDue,
        notes: c.notes,
        archivedAt: null,
      }
      const existing = await prisma.planContact.findMany({ where: { planId: plan.id, name: c.name }, orderBy: { createdAt: 'asc' }, select: { id: true } })
      if (existing.length > 0) {
        await prisma.planContact.update({ where: { id: existing[0].id }, data })
        if (existing.length > 1) await prisma.planContact.deleteMany({ where: { id: { in: existing.slice(1).map((e) => e.id) } } })
        updated++
      } else {
        await prisma.planContact.create({ data: { planId: plan.id, ...data } })
        created++
      }
    }

    const total = await prisma.planContact.count({ where: { planId: plan.id, archivedAt: null } })
    const byKind = await prisma.planContact.groupBy({ by: ['kind'], where: { planId: plan.id, archivedAt: null }, _count: true })
    console.log(`Plan ${plan.id}: ${created} contacts created, ${updated} updated. Open contacts on the plan: ${total}`)
    console.log(byKind.map((k) => `${k.kind}: ${k._count}`).join(', '))
    console.log(`Owners spread over ${adults.length} adult(s) on the plan; ${minors.size} under-18(s) left out.`)
  } finally {
    await prisma.$disconnect()
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
