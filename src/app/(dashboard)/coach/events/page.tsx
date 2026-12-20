import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { eventPlanningOn } from '@/lib/event-plans/server'
import { PLAN_DEFAULT_ZONE, eventInstant, eventListClock, eventNowKey, eventStoredToInput, eventZone, zoneLabel } from '@/lib/event-plans/dates'
import { coachEventsOn, coachEventsWhere } from '@/lib/event-plans/coach-events-server'
import { CoachEventsClient } from './coach-events-client'

// P3-14: organization events show to every coach; a coach event only to its coach and people on its plan.
async function getCoachEvents(coachId: string, userId: string) {
  const events = await prisma.event.findMany({
    where: coachEventsWhere(userId),
    orderBy: { startDate: 'asc' },
    include: {
      rsvps: {
        where: { coachId },
      },
      qualifications: {
        where: { coachId },
      },
      plan: { select: { id: true, archivedAt: true, timeZone: true } },
    },
  })

  return events
}

async function getCoachData() {
  const session = await auth()
  if (!session || session.user.role !== 'COACH') {
    return null
  }

  const coach = await prisma.coachProfile.findUnique({
    where: { userId: session.user.id },
    include: {
      ambassadors: {
        where: { status: 'APPROVED' },
      },
    },
  })

  return coach
}

export default async function EventsPage() {
  const session = await auth()

  if (!session || session.user.role !== 'COACH') {
    redirect('/login')
  }

  const coach = await getCoachData()

  if (!coach) {
    redirect('/login')
  }

  const [events, coachesOn, planningOn] = await Promise.all([
    getCoachEvents(coach.id, session.user.id),
    coachEventsOn(),
    eventPlanningOn(),
  ])
  // "New event", "Plan this event" and the edit actions only while "Available to Coaches" is on.
  const canRunEvents = coachesOn && planningOn && !session.user.isImpersonating
  const programs = canRunEvents
    ? await prisma.coachProgram.findMany({ where: { coachId: coach.id }, select: { id: true, name: true }, orderBy: { name: 'asc' } })
    : []

  // Event dates are stored as typed: the wall clock in the event's own zone (its plan's, else America/Chicago),
  // held in the UTC fields (see eventInputToStored in dates.ts). So "now" is the wall clock in each event's zone,
  // compared with the stored string, as /admin/events does.
  const now = new Date()

  // Serialize data with qualification status
  const serializedEvents = events.map((e) => {
    const zone = eventZone(e.plan)
    const rsvp = e.rsvps[0]
    const qualification = e.qualifications[0]

    // Calculate qualification
    let isQualified = true
    const qualificationReasons: string[] = []

    const own = e.coachUserId === session.user.id
    if (!own && e.requireOnboardingComplete && coach.coachStatus !== 'ACTIVE_COACH') {
      isQualified = false
      qualificationReasons.push('Onboarding must be complete')
    }

    if (!own && e.requiredApprovedAmbassadors > 0) {
      const approvedCount = coach.ambassadors.length
      if (approvedCount < e.requiredApprovedAmbassadors) {
        isQualified = false
        qualificationReasons.push(
          `Need ${e.requiredApprovedAmbassadors} approved ambassadors (have ${approvedCount})`
        )
      }
    }

    return {
      id: e.id,
      name: e.name,
      description: e.description,
      location: e.location,
      startDate: e.startDate.toISOString(),
      endDate: e.endDate?.toISOString() || null,
      requireOnboardingComplete: e.requireOnboardingComplete,
      requiredApprovedAmbassadors: e.requiredApprovedAmbassadors,
      startClock: eventListClock(e.startDate, zone),
      past: eventStoredToInput(e.startDate) < eventNowKey(zone, now),
      rsvpStatus: rsvp?.status || null,
      isQualified,
      qualificationReasons,
      // P3-14: the coach's own event (edit, plan). Dates as stored (wall clock as typed) for the form.
      own: own
        ? {
            id: e.id,
            name: e.name,
            description: e.description,
            location: e.location,
            startDate: eventStoredToInput(e.startDate),
            endDate: e.endDate ? eventStoredToInput(e.endDate) : null,
            zoneLabel: zoneLabel(zone, eventInstant(e.startDate, zone)),
            hasPlanZone: !!e.plan,
            programId: e.programId,
            planId: e.plan?.id ?? null,
            past: eventStoredToInput(e.startDate) < eventNowKey(zone, now),
            planArchived: !!e.plan?.archivedAt,
          }
        : null,
    }
  })

  const upcomingEvents = serializedEvents.filter((e) => !e.past)
  const pastEvents = serializedEvents.filter((e) => e.past)

  return (
    <CoachEventsClient
      upcomingEvents={upcomingEvents}
      pastEvents={pastEvents}
      canRunEvents={canRunEvents}
      programs={programs}
      newEventZoneLabel={zoneLabel(PLAN_DEFAULT_ZONE, now)}
    />
  )
}
