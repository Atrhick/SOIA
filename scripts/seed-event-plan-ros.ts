/**
 * Sample run of show for the local sample plan (docs/conference-planning/mockups/RunOfShow.dc.html).
 *
 *   npx tsx scripts/seed-event-plan-ros.ts
 *
 * - Runs AFTER scripts/seed-event-plan-sample.ts (needs the "Leadership Summit 2027" plan).
 * - LOCAL ONLY: the same guard as the sample seed (localhost and the same database as .env). No --remote-ok.
 * - Safe to run twice: it removes the plan's run-of-show rows and "If something goes wrong" rows and adds them again.
 *
 * What it makes: the Friday final briefing + 15 Saturday rows (07:00 to 17:30), owners from the plan's adults
 * (event lead, Venue lead, the coach, the adult ambassador), one "Not assigned" row, two rows changed since
 * version 2 (keynote was 09:30, youth showcase was 14:00), the under-18 member in support on the youth showcase
 * as "<first name> (with <supervisor>)", 3 "If something goes wrong" rows. The plan is left as version 3, a draft.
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
const VERSION = 3

async function main() {
  guard()
  const { prisma } = await import('../src/lib/prisma')
  const { minorIdsAmong } = await import('../src/lib/event-plans/safeguarding-server')
  const { loadPeople, displayName } = await import('../src/lib/tasks/server')
  const { dueFromOffset } = await import('../src/lib/event-plans/dates')

  try {
    const event = await prisma.event.findFirst({ where: { name: EVENT_NAME }, select: { id: true, startDate: true }, orderBy: { createdAt: 'asc' } })
    const plan = event
      ? await prisma.eventPlan.findUnique({ where: { eventId: event.id }, include: { teams: { include: { members: true } } } })
      : null
    if (!event || !plan) {
      console.error('The sample plan is missing. Run first: npx tsx scripts/seed-event-plan-sample.ts')
      process.exit(1)
    }
    const eventDay = event.startDate.toISOString().slice(0, 10)
    const dayBefore = dueFromOffset(eventDay, -1)

    // ---- The plan's people ----
    const onPlan = new Set<string>([plan.eventLeadId])
    if (plan.safeguardingLeadId) onPlan.add(plan.safeguardingLeadId)
    for (const t of plan.teams) {
      onPlan.add(t.leadId)
      t.members.forEach((m) => onPlan.add(m.userId))
    }
    const minors = await minorIdsAmong(Array.from(onPlan))
    const adults = Array.from(onPlan).filter((id) => !minors.has(id))
    const people = await loadPeople(Array.from(onPlan))
    const nameOf = (id: string) => displayName(people.get(id))
    const first = (id: string) => nameOf(id).split(/\s+/)[0]

    const eventLead = plan.eventLeadId
    const safeguardingLead = plan.safeguardingLeadId ?? eventLead
    const teamLead = (re: RegExp) => plan.teams.find((t) => re.test(t.name))?.leadId ?? eventLead
    const venueLead = teamLead(/venue/i)
    const marketingLead = teamLead(/marketing/i)
    const otherAdults = adults.filter((id) => id !== eventLead && id !== marketingLead)
    // The adult team member (the QA adult ambassador in the sample); falls back to the event lead.
    const memberAdult = otherAdults[0] ?? eventLead
    // The person who runs the program on the day: the coach (Marketing lead in the sample) if there is one.
    const programLead = marketingLead !== eventLead ? marketingLead : memberAdult

    // The under-18 member and their supervisor.
    const minorMember = plan.teams.flatMap((t) => t.members).find((m) => minors.has(m.userId))
    const minorSupport = minorMember
      ? `${first(minorMember.userId)} (with ${minorMember.supervisorId ? first(minorMember.supervisorId) : first(safeguardingLead)})`
      : null
    for (const id of [eventLead, venueLead, programLead, memberAdult, safeguardingLead]) {
      if (minors.has(id)) throw new Error('Safeguarding check failed: an owner would be under 18.')
    }

    type Row = {
      day: string
      startTime: string
      minutes: number
      title: string
      place: string
      ownerId: string | null
      support: string
      notes: string
      audiences?: string[]
      previousStart?: string
    }
    const rows: Row[] = [
      { day: dayBefore, startTime: '17:00', minutes: 60, title: 'Final team briefing and walkthrough', place: 'Main hall', ownerId: eventLead, support: 'All team leads', notes: 'Walk every room in running order. Confirm AV and room set-ups.' },
      { day: eventDay, startTime: '07:00', minutes: 60, title: 'Team arrives, set-up', place: 'Main hall', ownerId: venueLead, support: `Venue staff, ${nameOf(memberAdult)} (desk)`, notes: 'Set-up comes in through dock B. AV check at 07:30.', audiences: ['CHECK_IN'] },
      { day: eventDay, startTime: '07:30', minutes: 120, title: 'Check-in desk open (doors 08:30)', place: 'Foyer', ownerId: memberAdult, support: 'Adult volunteers (two on the desk at all times)', notes: 'Team and speakers first, then guests from the sign-up list. Badges A–Z on two tables.', audiences: ['CHECK_IN'] },
      { day: eventDay, startTime: '08:00', minutes: 30, title: 'Morning volunteer briefing', place: 'Room 2', ownerId: minorMember?.supervisorId && !minors.has(minorMember.supervisorId) ? minorMember.supervisorId : safeguardingLead, support: minorSupport ? `${minorSupport.split(' (')[0]}, adult volunteers` : 'Adult volunteers', notes: `Lanyards and radios.${minorSupport ? ` ${minorSupport.split(' (')[0]} stays with their supervisor all day.` : ''}` },
      { day: eventDay, startTime: '09:00', minutes: 15, title: 'Welcome', place: 'Main hall', ownerId: eventLead, support: 'Host from the Program team', notes: 'Play walk-on music, then show slide 1.', audiences: ['SPEAKERS'] },
      { day: eventDay, startTime: '09:15', minutes: 45, title: 'Keynote: Lead where you live', place: 'Main hall', ownerId: programLead, support: 'AV desk', notes: 'Fit the lapel mic. Show the 5-minute card at 09:55.', audiences: ['SPEAKERS'], previousStart: '09:30' },
      { day: eventDay, startTime: '10:00', minutes: 15, title: 'Break', place: 'Foyer', ownerId: venueLead, support: 'Venue staff', notes: 'Put out water and fruit. Open rooms 1–3.' },
      { day: eventDay, startTime: '10:15', minutes: 75, title: 'Breakouts (one round, 3 rooms)', place: 'Rooms 1–3', ownerId: programLead, support: `Room hosts: ${nameOf(memberAdult)} (1), ${nameOf(venueLead)} (2), adult volunteer (3)`, notes: 'Room 3: the guest speaker leads by video; the room host tests the link at 10:00. Bell at 11:25.', audiences: ['SPEAKERS'] },
      { day: eventDay, startTime: '11:30', minutes: 60, title: 'Lunch', place: 'Dining room', ownerId: venueLead, support: 'Sagebrush Catering', notes: 'Check meals against the dietary list. Seat youth groups together.' },
      { day: eventDay, startTime: '12:30', minutes: 45, title: 'Panel: Leading in your neighborhood', place: 'Main hall', ownerId: memberAdult, support: 'Moderator from the Program team', notes: 'Set 3 handheld mics. Collect audience questions on cards.', audiences: ['SPEAKERS'] },
      { day: eventDay, startTime: '13:15', minutes: 60, title: 'Youth showcase', place: 'Main hall', ownerId: minorMember?.supervisorId && !minors.has(minorMember.supervisorId) ? minorMember.supervisorId : programLead, support: minorSupport ?? 'Youth ambassadors (with their supervisors)', notes: 'Tape the running order to the stage. Load slides on laptop 2.', audiences: ['SPEAKERS'], previousStart: '14:00' },
      { day: eventDay, startTime: '14:15', minutes: 45, title: 'Sponsor and community fair', place: 'Foyer', ownerId: null, support: 'Valley Credit Union table', notes: 'Greet sponsors at their tables. Call time at 14:55.' },
      { day: eventDay, startTime: '15:00', minutes: 30, title: 'Close and thank-yous', place: 'Main hall', ownerId: eventLead, support: 'Host from the Program team', notes: 'Take the group photo. Put the feedback link on screen.' },
      { day: eventDay, startTime: '15:30', minutes: 30, title: 'Guests leave, under-18 sign-out', place: 'Foyer', ownerId: memberAdult, support: nameOf(safeguardingLead), notes: 'Release each under-18 only to the adult named on their consent form.', audiences: ['CHECK_IN'] },
      { day: eventDay, startTime: '16:00', minutes: 90, title: 'Pack up', place: 'All rooms', ownerId: venueLead, support: 'Venue staff, adult volunteers', notes: 'Clear every room and hand back keys by 17:30.' },
      { day: eventDay, startTime: '16:30', minutes: 30, title: 'Team debrief huddle', place: 'Room 2', ownerId: eventLead, support: 'All team leads', notes: 'Three things that worked, three to fix. Notes go in the plan channel.' },
    ]

    const whatIfs = [
      { situation: 'Medical emergency', response: 'Send for first aid at once. Call 911 if needed, then tell the event lead.', deciderId: memberAdult },
      { situation: "A speaker doesn't arrive", response: 'Call them 30 min before. If no answer, move the panel up and extend Q&A.', deciderId: programLead },
      { situation: "A child can't be found", response: 'Their supervisor alerts the safeguarding lead. Doors are watched until the child is found.', deciderId: safeguardingLead },
    ]

    await prisma.$transaction([
      prisma.runOfShowItem.deleteMany({ where: { planId: plan.id } }),
      prisma.planWhatIf.deleteMany({ where: { planId: plan.id } }),
      prisma.runOfShowItem.createMany({
        data: rows.map((r, i) => ({
          planId: plan.id,
          day: r.day,
          startTime: r.startTime,
          minutes: r.minutes,
          title: r.title,
          place: r.place,
          ownerId: r.ownerId,
          support: r.support,
          notes: r.notes,
          audiences: r.audiences ?? [],
          sortOrder: i + 1,
          changedInVersion: r.previousStart ? VERSION : null,
          previousStart: r.previousStart ?? null,
        })),
      }),
      prisma.planWhatIf.createMany({ data: whatIfs.map((w, i) => ({ planId: plan.id, ...w, sortOrder: i + 1 })) }),
      prisma.eventPlan.update({ where: { id: plan.id }, data: { runOfShowVersion: VERSION, runOfShowLockedAt: null, runOfShowLockedById: null } }),
    ])

    const owned = rows.filter((r) => r.ownerId).length
    console.log(`Run of show for "${EVENT_NAME}" (plan ${plan.id}): ${rows.length} rows (${rows.filter((r) => r.day === dayBefore).length} the day before, ${rows.filter((r) => r.day === eventDay).length} on ${eventDay}).`)
    console.log(`Version ${VERSION}, draft. On point: ${owned}; not assigned: ${rows.length - owned}; changed since version ${VERSION - 1}: ${rows.filter((r) => r.previousStart).length}.`)
    console.log(`Owners: ${Array.from(new Set(rows.map((r) => r.ownerId).filter((x): x is string => !!x))).map(nameOf).join(', ')}.`)
    console.log(`Under-18 in support: ${minorSupport ?? 'none on the plan'}. "If something goes wrong": ${whatIfs.length} rows.`)
  } finally {
    await prisma.$disconnect()
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
