// Server-side only (not 'use server', so nothing here is a public endpoint).
//
// Event plans P3-14: the database side of coach events (pure rules: coach-events.ts).
// Written by FOUNDATION; owned by COACH-EVENTS after step 0. GUESTS and DESK call minorsAllowedOnPlan before
// saving any under-18 guest (public sign-up, hand-add, upload, walk-up), and signupApprovalForPlan for the page.

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { rolesOf } from '@/lib/roles'
import { loadPeople } from '@/lib/tasks/server'
import type { CoachEventRowDTO, PlanViewer, SafeguardingLeadOption, SignupApprovalValue } from './types'
import {
  canPlanEvent, coachPeopleError, coachPeopleFrom, isApprovedSafeguardingLead, isCoachEvent, minorsAllowedError,
  signupApprovalState, type SafeguardingCandidate,
} from './coach-events'
import { displayName, eventDayKey, getPlanSetupData } from './server'
import { minorIdsAmong } from './safeguarding-server'
import { pickerPeople } from './picker-people'
import { roleWord } from '@/lib/tasks/core'

/** The facts checkSafeguardingLeadChoice / minorsAllowedError need about one person. Null if no such user. */
export async function safeguardingCandidate(userId: string): Promise<SafeguardingCandidate | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true, extraRoles: true, safeguardingLeadApprovedAt: true },
  })
  if (!user) return null
  const minors = await minorIdsAmong([userId])
  return { isAdmin: rolesOf(user).includes('ADMIN'), approvedAt: user.safeguardingLeadApprovedAt, isMinor: minors.has(userId) }
}

/** Error text if no under-18 may join or sign up on this plan yet, else null. */
export async function minorsAllowedOnPlan(planId: string): Promise<string | null> {
  const plan = await prisma.eventPlan.findUnique({
    where: { id: planId },
    select: { safeguardingLeadId: true, event: { select: { coachUserId: true } } },
  })
  if (!plan) return 'That event is not available.'
  const lead = plan.safeguardingLeadId ? await safeguardingCandidate(plan.safeguardingLeadId) : null
  return minorsAllowedError({ safeguardingLead: lead, coachEvent: isCoachEvent(plan.event) })
}

/** The sign-up approval state for a plan row that includes its event's coachUserId. */
export function signupApprovalForPlan(plan: { signupApprovedAt: Date | null; event: { coachUserId: string | null } }): SignupApprovalValue {
  return signupApprovalState({ coachEvent: isCoachEvent(plan.event), signupApprovedAt: plan.signupApprovedAt })
}

// ---------- Added by COACH-EVENTS (step 1) ----------

const STAFF_ROLES = ['ADMIN', 'COACH', 'AMBASSADOR'] as const

/** "Available to Coaches" for event planning: EVENT_PLANNING isEnabled AND enabledForCoaches. */
export async function coachEventsOn(): Promise<boolean> {
  try {
    const c = await prisma.featureConfig.findUnique({ where: { feature: 'EVENT_PLANNING' }, select: { isEnabled: true, enabledForCoaches: true } })
    return Boolean(c?.isEnabled && c.enabledForCoaches)
  } catch {
    return false
  }
}

/**
 * The Prisma `where` for Event rows a coach may see in their lists: organization events (active), their own
 * coach events (any state), and coach events whose live plan they are on. Mirrors coachEventVisibleTo.
 */
export function coachEventsWhere(userId: string): Prisma.EventWhereInput {
  return {
    OR: [
      { coachUserId: null, isActive: true },
      { coachUserId: userId },
      {
        isActive: true,
        plan: {
          is: {
            archivedAt: null,
            OR: [
              { eventLeadId: userId },
              { safeguardingLeadId: userId },
              { teams: { some: { OR: [{ leadId: userId }, { members: { some: { userId } } }] } } },
            ],
          },
        },
      },
    ],
  }
}

/** The coach's own people: the coach, their APPROVED ambassadors' user ids, every active coach and every active admin. */
export async function coachPeopleIds(coachUserId: string): Promise<Set<string>> {
  const [ambassadors, staff] = await Promise.all([
    prisma.ambassador.findMany({
      where: { status: 'APPROVED', userId: { not: null }, coach: { userId: coachUserId } },
      select: { userId: true },
    }),
    prisma.user.findMany({
      where: { status: 'ACTIVE', OR: [{ role: { in: ['ADMIN', 'COACH'] } }, { extraRoles: { hasSome: ['ADMIN', 'COACH'] } }] },
      select: { id: true, role: true, extraRoles: true },
      take: 5000,
    }),
  ])
  const held = (u: { role: string; extraRoles: string[] }) => [u.role, ...u.extraRoles]
  return coachPeopleFrom({
    coachUserId,
    ambassadorUserIds: ambassadors.map((a) => a.userId),
    coachUserIds: staff.filter((u) => held(u).includes('COACH')).map((u) => u.id),
    adminUserIds: staff.filter((u) => held(u).includes('ADMIN')).map((u) => u.id),
  })
}

/**
 * Server check used by the plan actions: on a coach event, every id must be one of the coach's people or
 * already on the plan. Organization events: always null.
 */
export async function checkCoachPeople(
  coachUserId: string | null,
  ids: readonly (string | null | undefined)[],
  alreadyOnPlan: readonly string[] = []
): Promise<string | null> {
  if (!coachUserId) return null
  const wanted = ids.filter((x): x is string => Boolean(x))
  if (!wanted.length) return null
  return coachPeopleError(wanted, await coachPeopleIds(coachUserId), alreadyOnPlan)
}

/** Who may be picked as a safeguarding lead: active adult admins, plus adults an admin has approved. */
export async function safeguardingLeadOptions(): Promise<SafeguardingLeadOption[]> {
  const users = await prisma.user.findMany({
    where: {
      status: 'ACTIVE',
      AND: [
        { OR: [{ role: { in: [...STAFF_ROLES] } }, { extraRoles: { hasSome: [...STAFF_ROLES] } }] },
        { OR: [{ role: 'ADMIN' }, { extraRoles: { has: 'ADMIN' } }, { safeguardingLeadApprovedAt: { not: null } }] },
      ],
    },
    select: { id: true, role: true, extraRoles: true, safeguardingLeadApprovedAt: true },
    take: 2000,
  })
  const ids = Array.from(new Set(users.map((u) => u.id)))
  const [people, minors] = await Promise.all([loadPeople(ids), minorIdsAmong(ids)])
  const order = ['ADMIN', 'SUB_ADMIN', 'COACH', 'AMBASSADOR']
  const options = users
    .filter((u) => !minors.has(u.id))
    .map((u) => {
      const held = rolesOf(u).map(String)
      const isAdmin = held.includes('ADMIN')
      const role = Array.from(new Set([...held].sort((a, b) => order.indexOf(a) - order.indexOf(b)).map((r) => roleWord(r)).filter(Boolean))).join(', ')
      return { id: u.id, name: displayName(people.get(u.id)), role, isAdmin, approved: isAdmin || !!u.safeguardingLeadApprovedAt }
    })
    .filter((o) => o.approved)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.role.localeCompare(b.role) || a.id.localeCompare(b.id))
  // N5: "Name · Role"; two with the same name and role get a number (only the coach set-up uses this list, and a
  // coach never sees emails in a picker). `name` carries the label, which the picker shows as it is.
  return pickerPeople(options, { showEmails: false }).map((o) => ({ id: o.id, name: o.label, isAdmin: o.isAdmin, approved: o.approved }))
}

/**
 * The set-up screen data for a coach planning their own event: getPlanSetupData with the adults cut down to the
 * coach's people, no saved templates (admin only), and the approved safeguarding leads. Null unless the viewer
 * may plan this event (canPlanEvent, with "Available to Coaches" on).
 */
export async function coachPlanSetupData(eventId: string, viewer: PlanViewer) {
  if (viewer.isImpersonating || viewer.isMinor) return null
  const event = await prisma.event.findUnique({ where: { id: eventId }, select: { coachUserId: true } })
  if (!event) return null
  const allowed = canPlanEvent({
    isAdmin: false,
    isCoach: viewer.roleView === 'COACH',
    viewerId: viewer.userId,
    coachUserId: event.coachUserId,
    coachEventsOn: await coachEventsOn(),
  })
  if (!allowed || !event.coachUserId) return null
  const [people, safeguardingChoices] = await Promise.all([coachPeopleIds(event.coachUserId), safeguardingLeadOptions()])
  // N5: no emails for a coach; the people are cut down before the labels are made.
  const data = await getPlanSetupData(eventId, { showEmails: false, only: (id) => people.has(id) })
  if (!data) return null
  return {
    ...data,
    saved: [] as never[],
    safeguardingChoices,
  }
}

/** planId -> "Coach: {name}" owner name, for coach events only (admin lists). */
export async function coachNamesForPlans(planIds: string[]): Promise<Map<string, string>> {
  if (!planIds.length) return new Map()
  const plans = await prisma.eventPlan.findMany({
    where: { id: { in: planIds }, event: { coachUserId: { not: null } } },
    select: { id: true, event: { select: { coachUserId: true } } },
  })
  const people = await loadPeople(plans.map((p) => p.event.coachUserId))
  return new Map(plans.map((p) => [p.id, displayName(people.get(p.event.coachUserId!))]))
}

/** eventId -> coach name, for the admin events list. */
export async function coachNamesForEvents(events: { id: string; coachUserId: string | null }[]): Promise<Record<string, string>> {
  const owned = events.filter((e) => e.coachUserId)
  if (!owned.length) return {}
  const people = await loadPeople(owned.map((e) => e.coachUserId))
  return Object.fromEntries(owned.map((e) => [e.id, displayName(people.get(e.coachUserId!))]))
}

/** Every coach event, newest first, for /admin/plans/coach-events. */
export async function listCoachEventsForAdmin(): Promise<CoachEventRowDTO[]> {
  const events = await prisma.event.findMany({
    where: { coachUserId: { not: null } },
    orderBy: { createdAt: 'desc' },
    take: 500,
    select: {
      id: true,
      name: true,
      startDate: true,
      coachUserId: true,
      program: { select: { name: true } },
      plan: {
        select: { id: true, archivedAt: true, eventLeadId: true, safeguardingLeadId: true, signupOpen: true, signupApprovedAt: true },
      },
    },
  })
  const planIds = events.map((e) => e.plan?.id).filter((x): x is string => Boolean(x))
  const sgIds = Array.from(new Set(events.map((e) => e.plan?.safeguardingLeadId).filter((x): x is string => Boolean(x))))
  const [people, counts, sgFacts] = await Promise.all([
    loadPeople(events.flatMap((e) => [e.coachUserId, e.plan?.eventLeadId, e.plan?.safeguardingLeadId])),
    planIds.length
      ? prisma.eventGuest.groupBy({ by: ['planId'], where: { planId: { in: planIds }, status: 'REGISTERED' }, _count: { _all: true } })
      : Promise.resolve([] as { planId: string; _count: { _all: number } }[]),
    Promise.all(sgIds.map(async (id) => [id, await safeguardingCandidate(id)] as const)),
  ])
  const registered = new Map(counts.map((c) => [c.planId, c._count._all]))
  const sgApproved = new Map(sgFacts.map(([id, c]) => [id, c ? isApprovedSafeguardingLead(c) : false]))
  return events.map((e) => {
    const plan = e.plan
    return {
      eventId: e.id,
      eventName: e.name,
      eventDay: eventDayKey(e.startDate),
      coach: { id: e.coachUserId!, name: displayName(people.get(e.coachUserId!)) },
      programName: e.program?.name ?? null,
      planId: plan?.id ?? null,
      planArchived: !!plan?.archivedAt,
      eventLead: plan ? { id: plan.eventLeadId, name: displayName(people.get(plan.eventLeadId)) } : null,
      safeguardingLead: plan?.safeguardingLeadId
        ? { id: plan.safeguardingLeadId, name: displayName(people.get(plan.safeguardingLeadId)), approved: sgApproved.get(plan.safeguardingLeadId) ?? false }
        : null,
      signupOpen: !!plan?.signupOpen,
      signupApproval: plan ? signupApprovalState({ coachEvent: true, signupApprovedAt: plan.signupApprovedAt }) : 'WAITING',
      guestsRegistered: plan ? registered.get(plan.id) ?? 0 : 0,
    }
  })
}
