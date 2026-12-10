/**
 * Sample budget for the LOCAL sample event plan (Budget.dc.html, FIXES.md "Money").
 *
 *   npx tsx scripts/seed-event-plan-budget.ts
 *
 * - Runs after scripts/seed-event-plan-sample.ts (and, for sponsor links, scripts/seed-event-plan-people.ts).
 * - LOCAL ONLY: the same guard as the sample seed (localhost and the same database as .env). No --remote-ok.
 * - Safe to run twice: it removes the plan's budget lines (and their requests) and builds them again, and
 *   replaces its own "Approved ... over plan" decisions.
 *
 * Costs $30,000 (8 lines incl. 10% contingency); income $23,500 (4 sponsors, adult tickets, under-18 places at $0).
 * Committed $19,700 (Venue hire's +$500 is a PENDING request, not yet committed), spent $2,700, received $12,800.
 * Sponsor lines are linked to the plan's SPONSOR contacts by organization (or name) when they exist.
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
const EMAILS = { ADMIN: `qa-admin@${DOMAIN}`, COACH: `qa-coach@${DOMAIN}`, AMBASSADOR: `qa-ambassador@${DOMAIN}` } as const
const EVENT_NAME = 'Leadership Summit 2027'
const $ = (dollars: number) => Math.round(dollars * 100)

type Owner = 'teamLead' | 'coach' | 'ambassador' | 'admin'
type CostRow = { name: string; team: string; owner: Owner; planned: number; committed: number; spent: number; note?: string; contingency?: boolean }
type IncomeRow = { name: string; team: string; planned: number; received: number; note?: string; sponsor?: boolean }

const COSTS: CostRow[] = [
  { name: 'Venue hire', team: 'Venue & logistics', owner: 'coach', planned: 9000, committed: 9000, spent: 0, note: 'Revised quote due Fri 11 Dec' },
  { name: 'AV and sound', team: 'Venue & logistics', owner: 'teamLead', planned: 4000, committed: 0, spent: 0, note: 'Waits on the venue contract' },
  { name: 'Catering', team: 'Venue & logistics', owner: 'teamLead', planned: 6500, committed: 6500, spent: 1500, note: 'Sagebrush Catering · deposit paid' },
  { name: 'Printing', team: 'Marketing & invitations', owner: 'ambassador', planned: 1500, committed: 1000, spent: 0 },
  { name: 'Speaker travel', team: 'Program & speakers', owner: 'teamLead', planned: 3500, committed: 2000, spent: 0 },
  { name: 'Volunteer T-shirts', team: 'Volunteers & safeguarding', owner: 'teamLead', planned: 1000, committed: 1200, spent: 1200 },
  { name: 'Insurance', team: 'Budget', owner: 'teamLead', planned: 1500, committed: 0, spent: 0, note: 'No quote yet' },
  { name: 'Contingency (10%)', team: 'Budget', owner: 'teamLead', planned: 3000, committed: 0, spent: 0, note: 'Unused', contingency: true },
]

const INCOME: IncomeRow[] = [
  { name: 'Valley Credit Union', team: 'Sponsors & fundraising', planned: 10000, received: 10000, sponsor: true },
  { name: 'Red Rock Community Foundation', team: 'Sponsors & fundraising', planned: 7500, received: 0, sponsor: true },
  { name: 'Desert Bloom Grocers', team: 'Sponsors & fundraising', planned: 5000, received: 2500, note: 'Rest due 31 Jan', sponsor: true },
  { name: 'Summit Outdoor Gear', team: 'Sponsors & fundraising', planned: 0, received: 0, note: '$2,500 to ask · package goes out by Sun 20 Dec', sponsor: true },
  { name: 'Adult tickets', team: 'Registration', planned: 1000, received: 300, note: '$25 each · about 40 adults · 12 sold' },
  { name: 'Under-18 places', team: 'Registration', planned: 0, received: 0, note: 'Free' },
]

async function main() {
  guard()
  const { prisma } = await import('../src/lib/prisma')
  const { minorIdsAmong } = await import('../src/lib/event-plans/safeguarding-server')
  const { approvalDecisionText, budgetTotals } = await import('../src/lib/event-plans/budget')

  try {
    const sumCost = COSTS.reduce((n, r) => n + $(r.planned), 0)
    const sumIncome = INCOME.reduce((n, r) => n + $(r.planned), 0)
    if (sumCost !== $(30000) || sumIncome !== $(23500)) throw new Error(`Sample amounts don't add up: costs ${sumCost}, income ${sumIncome}`)

    const users = await prisma.user.findMany({ where: { email: { in: Object.values(EMAILS) } }, select: { id: true, email: true } })
    const idOf = (email: string) => users.find((u) => u.email === email)?.id
    const admin = idOf(EMAILS.ADMIN)
    const coach = idOf(EMAILS.COACH)
    const adultAmb = idOf(EMAILS.AMBASSADOR)
    if (!admin || !coach || !adultAmb) {
      console.error('The QA accounts are missing. Run first: npx tsx scripts/qa/seed-qa-accounts.ts')
      process.exit(1)
    }
    if ((await minorIdsAmong([admin, coach, adultAmb])).size > 0) {
      console.error('One of the adult QA accounts is under 18. Re-run the QA seed.')
      process.exit(1)
    }

    const event = await prisma.event.findFirst({ where: { name: EVENT_NAME }, select: { id: true }, orderBy: { createdAt: 'asc' } })
    const plan = event
      ? await prisma.eventPlan.findUnique({
          where: { eventId: event.id },
          select: { id: true, teams: { select: { id: true, name: true, leadId: true, members: { select: { userId: true } } } } },
        })
      : null
    if (!plan) {
      console.error('The sample plan is missing. Run first: npx tsx scripts/seed-event-plan-sample.ts')
      process.exit(1)
    }
    const team = (name: string) => {
      const t = plan.teams.find((x) => x.name === name)
      if (!t) throw new Error(`The sample plan has no "${name}" team.`)
      return t
    }
    const onPlan = new Set(plan.teams.flatMap((t) => [t.leadId, ...t.members.map((m) => m.userId)]))
    const ownerId = (o: Owner, teamName: string): string => {
      const pick = o === 'coach' ? coach : o === 'ambassador' ? adultAmb : o === 'admin' ? admin : team(teamName).leadId
      return onPlan.has(pick) ? pick : team(teamName).leadId
    }

    // Sponsor contacts (PEOPLE's seed), matched by organization, else by name.
    const contacts = await prisma.planContact.findMany({
      where: { planId: plan.id, kind: 'SPONSOR', archivedAt: null },
      select: { id: true, name: true, organization: true },
    })
    const contactFor = (org: string) => {
      const key = org.trim().toLowerCase()
      return (
        contacts.find((c) => (c.organization ?? '').trim().toLowerCase() === key) ??
        contacts.find((c) => c.name.trim().toLowerCase() === key) ??
        null
      )
    }

    // ---- Replace this script's rows ----
    const approverId = team('Budget').leadId
    const tshirtDecision = approvalDecisionText('Volunteer T-shirts', $(1000), $(1200))
    await prisma.planBudgetLine.deleteMany({ where: { planId: plan.id } }) // requests cascade
    await prisma.planDecision.deleteMany({ where: { planId: plan.id, decision: { startsWith: 'Approved +$' } } })
    await prisma.eventPlan.update({ where: { id: plan.id }, data: { budgetApproverId: null } })

    let sort = 0
    const ids = new Map<string, string>()
    for (const r of COSTS) {
      const t = team(r.team)
      const row = await prisma.planBudgetLine.create({
        data: {
          planId: plan.id,
          kind: 'COST',
          name: r.name,
          teamId: t.id,
          ownerId: ownerId(r.owner, r.team),
          plannedCents: $(r.planned),
          committedCents: $(r.committed),
          spentCents: $(r.spent),
          isContingency: Boolean(r.contingency),
          note: r.note ?? null,
          sortOrder: ++sort,
        },
        select: { id: true },
      })
      ids.set(r.name, row.id)
    }
    const linked: string[] = []
    for (const r of INCOME) {
      const t = team(r.team)
      const contact = r.sponsor ? contactFor(r.name) : null
      if (contact) linked.push(r.name)
      await prisma.planBudgetLine.create({
        data: {
          planId: plan.id,
          kind: 'INCOME',
          name: r.name,
          teamId: t.id,
          ownerId: t.leadId,
          contactId: contact?.id ?? null,
          plannedCents: $(r.planned),
          committedCents: 0,
          spentCents: $(r.received),
          note: r.note ?? null,
          sortOrder: ++sort,
        },
      })
    }

    // Pending: Venue hire +$500 (asked by the line's owner). Approved earlier: T-shirts +$200 on 2 Dec.
    const venueOwner = ownerId('coach', 'Venue & logistics')
    await prisma.planSpendRequest.create({
      data: {
        lineId: ids.get('Venue hire')!,
        newCommittedCents: $(9500),
        reason: 'The first quote came in $500 over',
        requestedById: venueOwner,
        createdAt: new Date('2026-12-08T16:00:00Z'),
      },
    })
    await prisma.planSpendRequest.create({
      data: {
        lineId: ids.get('Volunteer T-shirts')!,
        newCommittedCents: $(1200),
        reason: 'Ten more volunteers signed up',
        requestedById: team('Volunteers & safeguarding').leadId,
        status: 'APPROVED',
        decidedById: approverId,
        decidedAt: new Date('2026-12-02T18:00:00Z'),
        createdAt: new Date('2026-12-01T18:00:00Z'),
      },
    })
    await prisma.planDecision.create({
      data: {
        planId: plan.id,
        teamId: team('Volunteers & safeguarding').id,
        decision: tshirtDecision,
        decidedById: approverId,
        decidedOn: '2026-12-02',
        createdById: approverId,
      },
    })

    // ---- Check ----
    const lines = await prisma.planBudgetLine.findMany({ where: { planId: plan.id, archivedAt: null } })
    const t = budgetTotals(lines)
    console.log(
      `Budget: planned $${t.plannedCents / 100}, committed $${t.committedCents / 100}, spent $${t.spentCents / 100}; ` +
        `income $${t.incomeExpectedCents / 100} (received $${t.incomeReceivedCents / 100}); balance $${t.balanceCents / 100}; cash $${t.cashTodayCents / 100}`
    )
    console.log(`Lines: ${COSTS.length} costs, ${INCOME.length} income. Pending request: Venue hire +$500.`)
    console.log(
      contacts.length
        ? `Sponsor contacts found: ${contacts.length}; linked: ${linked.length ? linked.join(', ') : 'none matched'}.`
        : 'No sponsor contacts on the plan yet (run scripts/seed-event-plan-people.ts, then this again): sponsor lines are unlinked.'
    )
    if (t.plannedCents !== $(30000) || t.incomeExpectedCents !== $(23500) || t.balanceCents !== $(-6500)) {
      throw new Error('Totals are not the canonical $30,000 / $23,500 / -$6,500.')
    }
  } finally {
    await prisma.$disconnect()
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
