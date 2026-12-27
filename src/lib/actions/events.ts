'use server'

import { refuseIfPaused } from '@/lib/coach-path/paused'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { movePlanForEvent } from '@/lib/event-plans/server'
import { coachEventsWhere } from '@/lib/event-plans/coach-events-server'
import { eventInputToStored } from '@/lib/event-plans/dates'

/**
 * The typed start/end as stored: the wall clock in the event's zone, held in the UTC fields (eventInputToStored;
 * see dates.ts). Never `new Date(value)`, which would read the text in the server's own zone.
 */
function storedDates(startDate: string, endDate?: string): { start: Date; end: Date | null } | { error: string } {
  const start = eventInputToStored(startDate)
  if (!start) return { error: 'Pick a start date and time' }
  const end = endDate ? eventInputToStored(endDate) : null
  if (endDate && !end) return { error: 'Pick an end date and time' }
  if (end && end <= start) return { error: 'End date must be after start date' }
  return { start, end }
}

// Validation schemas
const createEventSchema = z.object({
  name: z.string().min(1, 'Name is required'),
  description: z.string().optional(),
  location: z.string().optional(),
  startDate: z.string().min(1, 'Start date is required'),
  endDate: z.string().optional(),
  requireOnboardingComplete: z.boolean().default(false),
  requiredApprovedAmbassadors: z.number().int().min(0).default(0),
})

// Helper to check admin
async function isAdmin() {
  const session = await auth()
  return session?.user.role === 'ADMIN'
}

// Helper to get current coach
async function getCurrentCoach() {
  const session = await auth()
  if (!session || session.user.role !== 'COACH') {
    return null
  }

  return prisma.coachProfile.findUnique({
    where: { userId: session.user.id },
    include: {
      ambassadors: {
        where: { status: 'APPROVED' },
      },
    },
  })
}

// Admin: Create event
export async function createEvent(formData: FormData) {
  if (!(await isAdmin())) {
    return { error: 'Unauthorized' }
  }

  const data = {
    name: formData.get('name') as string,
    description: formData.get('description') as string || undefined,
    location: formData.get('location') as string || undefined,
    startDate: formData.get('startDate') as string,
    endDate: formData.get('endDate') as string || undefined,
    requireOnboardingComplete: formData.get('requireOnboardingComplete') === 'true',
    requiredApprovedAmbassadors: parseInt(formData.get('requiredApprovedAmbassadors') as string || '0'),
  }

  const validated = createEventSchema.safeParse(data)
  if (!validated.success) {
    return { error: validated.error.issues[0]?.message || 'Invalid input' }
  }

  const dates = storedDates(validated.data.startDate, validated.data.endDate)
  if ('error' in dates) return { error: dates.error }

  try {
    await prisma.event.create({
      data: {
        name: validated.data.name,
        description: validated.data.description,
        location: validated.data.location,
        startDate: dates.start,
        endDate: dates.end,
        requireOnboardingComplete: validated.data.requireOnboardingComplete,
        requiredApprovedAmbassadors: validated.data.requiredApprovedAmbassadors,
      },
    })

    revalidatePath('/admin/events')
    revalidatePath('/coach/events')
    return { success: true }
  } catch (error) {
    console.error('Error creating event:', error)
    return { error: 'Failed to create event' }
  }
}

// Admin: Update event
export async function updateEvent(eventId: string, formData: FormData) {
  if (!(await isAdmin())) {
    return { error: 'Unauthorized' }
  }

  const data = {
    name: formData.get('name') as string,
    description: formData.get('description') as string || undefined,
    location: formData.get('location') as string || undefined,
    startDate: formData.get('startDate') as string,
    endDate: formData.get('endDate') as string || undefined,
    requireOnboardingComplete: formData.get('requireOnboardingComplete') === 'true',
    requiredApprovedAmbassadors: parseInt(formData.get('requiredApprovedAmbassadors') as string || '0'),
    isActive: formData.get('isActive') === 'true',
  }

  const validated = createEventSchema.safeParse(data)
  if (!validated.success) {
    return { error: validated.error.issues[0]?.message || 'Invalid input' }
  }

  const dates = storedDates(validated.data.startDate, validated.data.endDate)
  if ('error' in dates) return { error: dates.error }

  try {
    const before = await prisma.event.findUnique({ where: { id: eventId }, select: { startDate: true } })
    const newStart = dates.start
    await prisma.event.update({
      where: { id: eventId },
      data: {
        name: validated.data.name,
        description: validated.data.description,
        location: validated.data.location,
        startDate: dates.start,
        endDate: dates.end,
        requireOnboardingComplete: validated.data.requireOnboardingComplete,
        requiredApprovedAmbassadors: validated.data.requiredApprovedAmbassadors,
        isActive: data.isActive,
      },
    })

    // Event plans: a new day moves the plan's open tasks, milestones and run of show with it (never fails the save).
    if (before) {
      const session = await auth()
      if (session) await movePlanForEvent(eventId, before.startDate, newStart, session.user.id)
      revalidatePath('/admin/plans', 'layout')
      revalidatePath('/coach/plans', 'layout')
      revalidatePath('/ambassador/plans', 'layout')
    }

    revalidatePath('/admin/events')
    revalidatePath('/coach/events')
    return { success: true }
  } catch (error) {
    console.error('Error updating event:', error)
    return { error: 'Failed to update event' }
  }
}

const EVENT_HAS_PLAN_ERROR = "This event has a plan, so it can't be deleted. Open the plan to archive it instead."
const EVENT_HAS_ARCHIVED_PLAN_ERROR = "Its plan is archived. Plans are kept for the record, so the event can't be deleted."

// Admin: Delete event
export async function deleteEvent(eventId: string) {
  if (!(await isAdmin())) {
    return { error: 'Unauthorized' }
  }

  try {
    // An event with a plan (archived or not) is never deleted: the plan owns a project, its tasks and its channels,
    // and deleting the event would leave them behind. The plan is archived instead.
    const plan = await prisma.eventPlan.findUnique({ where: { eventId }, select: { id: true, archivedAt: true } })
    if (plan) return { error: plan.archivedAt ? EVENT_HAS_ARCHIVED_PLAN_ERROR : EVENT_HAS_PLAN_ERROR }

    await prisma.event.delete({
      where: { id: eventId },
    })

    revalidatePath('/admin/events')
    revalidatePath('/coach/events')
    return { success: true }
  } catch (error) {
    console.error('Error deleting event:', error)
    return { error: 'Failed to delete event' }
  }
}

// Coach: Submit RSVP
export async function submitRSVP(eventId: string, status: 'YES' | 'NO' | 'MAYBE', notes?: string) {
  const coach = await getCurrentCoach()
  if (!coach) {
    return { error: 'Unauthorized' }
  }
  if (!['YES', 'NO', 'MAYBE'].includes(status)) {
    return { error: 'Choose Yes, No or Maybe.' }
  }
  // Pause (Release 3): a paused coach can still say No, but not Yes or Maybe (young people may be there).
  if (status !== 'NO') { const paused = await refuseIfPaused(); if (paused) return { error: paused } }

  // Only events this coach can see: organization events, their own coach events, and coach events whose plan
  // they are on (same filter as the /coach/events list). Another coach's event answers like a missing one.
  const visible = await prisma.event.findFirst({
    where: { AND: [{ id: eventId }, coachEventsWhere(coach.userId)] },
    select: { id: true },
  })
  if (!visible) {
    return { error: 'Event not found' }
  }

  try {
    await prisma.eventRSVP.upsert({
      where: {
        eventId_coachId: {
          eventId,
          coachId: coach.id,
        },
      },
      update: {
        status,
        notes,
      },
      create: {
        eventId,
        coachId: coach.id,
        status,
        notes,
      },
    })

    revalidatePath('/coach/events')
    return { success: true }
  } catch (error) {
    console.error('Error submitting RSVP:', error)
    return { error: 'Failed to submit RSVP' }
  }
}

// Check if coach qualifies for event
export async function checkQualification(eventId: string) {
  const coach = await getCurrentCoach()
  if (!coach) {
    return { error: 'Unauthorized' }
  }

  const event = await prisma.event.findUnique({
    where: { id: eventId },
  })

  if (!event) {
    return { error: 'Event not found' }
  }

  // Check requirements
  let isQualified = true
  const reasons: string[] = []

  // Check onboarding requirement
  if (event.requireOnboardingComplete && coach.coachStatus !== 'ACTIVE_COACH') {
    isQualified = false
    reasons.push('Onboarding must be complete')
  }

  // Check ambassador requirement
  if (event.requiredApprovedAmbassadors > 0) {
    const approvedCount = coach.ambassadors.length
    if (approvedCount < event.requiredApprovedAmbassadors) {
      isQualified = false
      reasons.push(`Need ${event.requiredApprovedAmbassadors} approved ambassadors (have ${approvedCount})`)
    }
  }

  // Update qualification status
  try {
    await prisma.eventQualificationStatus.upsert({
      where: {
        eventId_coachId: {
          eventId,
          coachId: coach.id,
        },
      },
      update: {
        status: isQualified ? 'QUALIFIED' : 'NOT_QUALIFIED',
      },
      create: {
        eventId,
        coachId: coach.id,
        status: isQualified ? 'QUALIFIED' : 'NOT_QUALIFIED',
      },
    })

    return { isQualified, reasons }
  } catch (error) {
    console.error('Error checking qualification:', error)
    return { error: 'Failed to check qualification' }
  }
}
