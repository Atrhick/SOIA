// Event plans: the People tab loader. Server only, NOT 'use server' (nothing here is an endpoint).
// Adults only: an under-18 viewer gets null (their pages redirect before this runs).
// Members never come with an email or phone. A contact's email and phone are stripped here, in the DTO, for
// anyone who may not see them (contacts.ts: canSeeContactDetails / contactForViewer).
import { prisma } from '@/lib/prisma'
import { roleWord } from '@/lib/tasks/core'
import { displayName, loadPeople, type PersonInfo } from '@/lib/tasks/server'
import { initialsOf } from './safeguarding'
import { minorIdsAmong } from './safeguarding-server'
import { eventDayKey, eventPlanningOn, loadPlanAccess, planBasePath, planToday } from './server'
import {
  canAddContact, canArchiveContact, canChangeContactOwner, canEditContact, canSeeContactDetails, contactForViewer,
  ledTeamPeople, nextStepOverdue, ownerChoicesFor, planPeopleIds, teamLeadsOf,
  type ContactKindValue, type ContactStageValue, type MinorPlaceDTO, type PeopleDTO, type PeopleRoleLabel,
  type PeopleRowDTO, type PlanContactDTO,
} from './contacts'
import type { PersonRef, PlanViewer } from './types'
import { guestCounts } from './guests-server' // Phase 3 (GUESTS)
import { minorGuestLine } from './guests' // Phase 3 (GUESTS)

/** The account role, worded as Teams & tasks words it (server.ts roleLabelFor): Coach, Ambassador, Admin. */
function accountRoleOf(p: PersonInfo | undefined): string | null {
  if (!p) return null
  const roles = [p.role, ...p.extraRoles]
  if (roles.includes('COACH')) return 'Coach'
  if (roles.includes('AMBASSADOR')) return 'Ambassador'
  return roleWord(p.role) || null
}

export async function getPeopleForViewer(planId: string, viewer: PlanViewer): Promise<(PeopleDTO & { guestLine?: string | null }) | null> {
  if (!(await eventPlanningOn())) return null
  if (viewer.isMinor) return null
  const access = await loadPlanAccess(planId, viewer)
  if (!access) return null
  const { plan, role } = access
  if (role === 'MINOR') return null

  const teams = plan.teams.map((t) => ({
    id: t.id,
    name: t.name,
    leadId: t.leadId,
    memberIds: Array.from(new Set([t.leadId, ...t.members.map((m) => m.userId)])),
  }))
  const everyone = planPeopleIds({ eventLeadId: plan.eventLeadId, safeguardingLeadId: plan.safeguardingLeadId, teams })

  const contactRows = await prisma.planContact.findMany({
    where: { planId: plan.id, archivedAt: null },
    orderBy: [{ kind: 'asc' }, { createdAt: 'asc' }],
  })
  const supervisorIds = plan.teams.flatMap((t) => t.members.map((m) => m.supervisorId))
  const [people, minors] = await Promise.all([
    loadPeople([...everyone, ...supervisorIds, ...contactRows.map((c) => c.ownerId)]),
    minorIdsAmong(everyone),
  ])
  const ref = (id: string): PersonRef => {
    const name = displayName(people.get(id))
    return { id, name, initials: initialsOf(name) }
  }

  const seesAllMinors = role === 'ADMIN' || role === 'EVENT_LEAD' || role === 'SAFEGUARDING_LEAD'
  const today = planToday()

  // ---- Who's on each team: one row per person, team by team (event / safeguarding lead first if on no team).
  const order: string[] = []
  const add = (id: string) => {
    if (!order.includes(id)) order.push(id)
  }
  const onTeam = new Set(teams.flatMap((t) => t.memberIds))
  if (!onTeam.has(plan.eventLeadId)) add(plan.eventLeadId)
  if (plan.safeguardingLeadId && !onTeam.has(plan.safeguardingLeadId)) add(plan.safeguardingLeadId)
  for (const t of plan.teams) {
    add(t.leadId)
    for (const m of t.members) add(m.userId)
  }

  let consentCount = 0
  let supervisedCount = 0
  const rows: PeopleRowDTO[] = order.map((userId) => {
    const isMinor = minors.has(userId)
    const myTeams = plan.teams.filter((t) => t.leadId === userId || t.members.some((m) => m.userId === userId))
    const leadCount = myTeams.filter((t) => t.leadId === userId).length
    const notes: string[] = []
    if (userId === plan.eventLeadId) notes.push('Event lead')
    if (userId === plan.safeguardingLeadId) notes.push('Safeguarding lead')

    let roleLabel: PeopleRoleLabel
    if (isMinor) roleLabel = 'Ambassador · Under 18'
    else if (leadCount > 0) roleLabel = 'Lead'
    else if (myTeams.length > 0) roleLabel = 'Member'
    else if (userId === plan.eventLeadId) roleLabel = 'Event lead'
    else roleLabel = 'Safeguarding lead'

    let dayRole: string | null = null
    const minor: MinorPlaceDTO[] = []
    for (const t of myTeams) {
      const m = t.members.find((x) => x.userId === userId)
      const shown = seesAllMinors || t.leadId === viewer.userId
      if (shown && m?.dayRole && !dayRole) dayRole = m.dayRole
      if (!isMinor || !m) continue
      if (m.consentOnFile) consentCount++
      if (m.supervisorId) supervisedCount++
      minor.push({
        teamId: t.id,
        teamName: t.name,
        shown,
        supervisor: shown && m.supervisorId ? ref(m.supervisorId) : null,
        consentOnFile: shown ? m.consentOnFile : null,
        consentRecordedOn: shown && m.consentOnFile && m.consentRecordedAt ? m.consentRecordedAt.toISOString().slice(0, 10) : null,
      })
    }
    return {
      person: ref(userId),
      notes,
      teams: myTeams.map((t) => ({ id: t.id, name: t.name })),
      roleLabel,
      accountRole: isMinor ? null : accountRoleOf(people.get(userId)),
      leadCount,
      isMinor,
      dayRole,
      minor,
    }
  })
  const minorPlaces = rows.reduce((n, r) => n + r.minor.length, 0)

  // ---- Contacts
  const leadsATeam = plan.teams.some((t) => t.leadId === viewer.userId)
  const ledTeamPeopleIds = ledTeamPeople(viewer.userId, teams)
  const teamName = new Map(plan.teams.map((t) => [t.id, t.name]))
  const contacts: PlanContactDTO[] = contactRows.map((c) => {
    const canSee = canSeeContactDetails({
      role,
      viewerId: viewer.userId,
      ownerId: c.ownerId,
      ownerTeamLeadIds: teamLeadsOf(c.ownerId, teams),
    })
    const stage = c.stage as ContactStageValue
    const base = {
      id: c.id,
      kind: c.kind as ContactKindValue,
      name: c.name,
      organization: c.organization,
      role: c.role,
      email: c.email,
      phone: c.phone,
      owner: ref(c.ownerId),
      teamId: c.teamId,
      teamName: c.teamId ? teamName.get(c.teamId) ?? null : null,
      stage,
      missing: c.missing,
      have: c.have,
      nextStep: c.nextStep,
      nextStepDue: c.nextStepDue,
      nextStepOverdue: nextStepOverdue({ nextStepDue: c.nextStepDue, stage }, today),
      notes: c.notes,
      canEdit: canEditContact({ role, viewerId: viewer.userId, ownerId: c.ownerId, ledTeamPeopleIds }),
      canChangeOwner:
        canEditContact({ role, viewerId: viewer.userId, ownerId: c.ownerId, ledTeamPeopleIds }) &&
        canChangeContactOwner({ role, fromId: c.ownerId, toId: c.ownerId, ledTeamPeopleIds }),
      canArchive: canArchiveContact(role),
    }
    return contactForViewer(base, canSee)
  })

  const adults = everyone
    .filter((id) => !minors.has(id))
    .map((id) => ({ id, name: displayName(people.get(id)) }))
    .sort((a, b) => a.name.localeCompare(b.name))
  const mayAdd = canAddContact({ role, leadsATeam })
  const canEditMinorDetails = seesAllMinors
  // Phase 3 (GUESTS): the under-18 guest line in the safeguarding banner (counts only, no names).
  const gc = await guestCounts(plan.id)
  const guestLine = gc.registered > 0 || gc.waitlisted > 0 || gc.signupOpen ? `${minorGuestLine(gc)}. A guest without consent can't be checked in.` : null

  return {
    guestLine,
    planId: plan.id,
    teamsPath: `${planBasePath(viewer, plan.id)}/teams`,
    eventDay: eventDayKey(plan.event.startDate),
    people: rows,
    teamCount: plan.teams.length,
    minorCount: rows.filter((r) => r.isMinor).length,
    safeguarding: {
      lead: plan.safeguardingLeadId ? ref(plan.safeguardingLeadId) : null,
      minors: rows.filter((r) => r.isMinor).length,
      places: minorPlaces,
      consentOnFile: seesAllMinors ? consentCount : null,
      supervised: seesAllMinors ? supervisedCount : null,
    },
    canEditMinorDetails,
    supervisorChoices: canEditMinorDetails ? adults : [],
    contacts,
    canAddContact: mayAdd,
    ownerChoices: mayAdd || contacts.some((c) => c.canChangeOwner) ? ownerChoicesFor({ role, ledTeamPeopleIds, adults }) : [],
    teams: plan.teams.map((t) => ({ id: t.id, name: t.name })),
    today,
  }
}
