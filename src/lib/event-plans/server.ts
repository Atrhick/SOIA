// Event plans: loaders and shared server helpers. Server only, NOT 'use server' (nothing here is an endpoint).
// Every loader goes through the safeguarding helpers: an under-18 viewer only ever gets forMinorViewer(...).
// No DTO carries an email or a phone.
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { TASK_ZONE_FALLBACK, dueKey, groupOf, roleWord, todayIn, waitingAfterDoneBlockers } from '@/lib/tasks/core'
import { loadPeople, type PersonInfo } from '@/lib/tasks/server'
import { ADMIN_TEAM_LABEL, TEAM_MEMBER_LABEL } from '@/lib/messaging/display-name'
import { canEditTeam, canReadPlanChannel, forMinorViewer, initialsOf, stripContactText, teamChannelMembersFor, viewerRoleOnPlan } from './safeguarding'
import { minorIdsAmong, syncPlanChannel } from './safeguarding-server'
import { daysToGo, dueFromOffset, keyToDate, planMoves, planZone } from './dates'
import { buildAgenda, nextCheckIn, suggestStatus, timeToMinutes } from './status'
import { PLAN_KINDS, PLAN_TEMPLATES, templateCounts } from './templates'
import { notifyAddedToTeam, notifyDateMoved } from './notify'
import type {
  CheckInDTO, CreatePlanInput, PersonRef, PlanAdultDTO, PlanDecisionDTO, PlanForViewer, PlanKindValue, PlanMemberDTO,
  PlanMilestoneDTO, PlanTaskDTO, PlanTeamDTO, PlanViewer, PlanViewerRole, TeamStatusValue, TeamUpdateDTO,
} from './types'

/** The zone plan days, "today" and the update deadline are worked out in. */
export const PLAN_ZONE = TASK_ZONE_FALLBACK

const DAY_MS = 86_400_000

// ============================================
// Small helpers
// ============================================

export async function eventPlanningOn(): Promise<boolean> {
  try {
    const config = await prisma.featureConfig.findUnique({ where: { feature: 'EVENT_PLANNING' }, select: { isEnabled: true } })
    return Boolean(config?.isEnabled)
  } catch {
    return false
  }
}

/**
 * The event day of an Event: the calendar day of its startDate as stored. The events form stores the
 * datetime-local value as typed and shows it back with toISOString().slice(0, 16), so the UTC day is the day
 * the admin chose.
 */
export function eventDayKey(startDate: Date): string {
  return startDate.toISOString().slice(0, 10)
}

/** A new startDate on `newDayKey`, keeping the time of day (as stored). */
export function startDateOnDay(startDate: Date, newDayKey: string): Date {
  return new Date(`${newDayKey}T${startDate.toISOString().slice(11)}`)
}

/** Today's day key in `zone` (default: the org zone). For a plan, prefer planTodayFor(plan). */
export function planToday(now: Date = new Date(), zone: string = PLAN_ZONE): string {
  return todayIn(zone, now)
}

/** Today's day key in the plan's own zone (EventPlan.timeZone; null = America/Chicago). */
export function planTodayFor(plan: { timeZone: string | null }, now: Date = new Date()): string {
  return todayIn(planZone(plan), now)
}

export function minutesNowIn(zone: string, now: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now)
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0)
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0)
  return h * 60 + m
}

/** The instant of `time` ("21:00") on day `key` in `zone`, as ISO. */
function zonedIso(key: string, time: string, zone: string): string {
  const [y, mo, d] = key.split('-').map(Number)
  const mins = timeToMinutes(time)
  const guess = Date.UTC(y, mo - 1, d, Math.floor(mins / 60), mins % 60)
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(guess))
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0)
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'))
  const offset = asUtc - guess
  return new Date(guess - offset).toISOString()
}

/**
 * How a person is named on plan pages: their name, else "Admin team" (an admin with no profile name) or
 * "Team member", the same stand-ins as display-name.ts. Capitalised and with no leading "the", so they read
 * right at the start of a line and after a colon ("Event lead: Admin team"). Never an email.
 */
export function displayName(p: PersonInfo | undefined): string {
  if (!p) return 'Someone removed'
  if (p.name) return p.name
  return [p.role, ...p.extraRoles].some((r) => r === 'ADMIN' || r === 'SUB_ADMIN') ? ADMIN_TEAM_LABEL : TEAM_MEMBER_LABEL
}

export function personRef(id: string, people: Map<string, PersonInfo>): PersonRef {
  const name = displayName(people.get(id))
  return { id, name, initials: initialsOf(name) }
}

function viewBase(viewer: PlanViewer): string {
  return viewer.roleView === 'ADMIN' ? '/admin' : viewer.roleView === 'COACH' ? '/coach' : '/ambassador'
}

/**
 * The viewer's own channels page, opened on one channel (`?channel=<id>`). The channels pages select that
 * channel only if the viewer's own channel list (the existing server checks) includes it; otherwise they
 * quietly show the normal list.
 */
export function channelPageFor(viewer: PlanViewer, channelId?: string | null): string {
  const base = `${viewBase(viewer)}/collaboration/channels`
  return channelId ? `${base}?channel=${encodeURIComponent(channelId)}` : base
}

/** The plan's own Files tab, for every adult on the plan. Under-18s get null (no Files at all). */
export function filesPageFor(viewer: PlanViewer, planId: string): string | null {
  if (viewer.isMinor) return null
  return `${planBasePath(viewer, planId)}/files`
}

export function planBasePath(viewer: PlanViewer, planId: string): string {
  return `${viewBase(viewer)}/plans/${planId}`
}

function roleLabelFor(p: PersonInfo | undefined, isLead: boolean, isMinor: boolean): string {
  if (isMinor) return 'Ambassador · Under 18'
  if (isLead) return 'Lead'
  if (!p) return 'Member'
  const roles = [p.role, ...p.extraRoles]
  if (roles.includes('COACH')) return 'Coach'
  if (roles.includes('AMBASSADOR')) return 'Ambassador'
  return roleWord(p.role) || 'Member'
}

// ============================================
// Who is asking
// ============================================

export async function planViewerFromSession(): Promise<PlanViewer | null> {
  const session = await auth()
  if (!session?.user?.id) return null
  const role = session.user.role
  if (role !== 'ADMIN' && role !== 'COACH' && role !== 'AMBASSADOR') return null
  const minors = await minorIdsAmong([session.user.id])
  return {
    userId: session.user.id,
    isAdmin: role === 'ADMIN',
    isMinor: minors.has(session.user.id),
    roleView: role,
    isImpersonating: Boolean(session.user.isImpersonating),
  }
}

/**
 * Where to send someone who can't use plan pages: signed-out people to /login,
 * signed-in people with another role (parents, associates, sub-admins) to their own home.
 */
export async function noPlanViewerPath(): Promise<string> {
  const session = await auth()
  return session?.user?.id ? '/' : '/login'
}

// ============================================
// Plan access (used by the loaders and the actions)
// ============================================

const ACCESS_INCLUDE = {
  event: { select: { id: true, name: true, startDate: true, location: true } },
  teams: { include: { members: true }, orderBy: [{ sortOrder: 'asc' as const }, { createdAt: 'asc' as const }] },
}

export async function loadPlanAccess(planId: string, viewer: PlanViewer) {
  const plan = await prisma.eventPlan.findUnique({ where: { id: planId }, include: ACCESS_INCLUDE })
  if (!plan) return null
  const role = viewerRoleOnPlan({
    viewer,
    eventLeadId: plan.eventLeadId,
    safeguardingLeadId: plan.safeguardingLeadId,
    teams: plan.teams.map((t) => ({ leadId: t.leadId, memberIds: t.members.map((m) => m.userId) })),
  })
  if (!role) return null
  if (plan.archivedAt && role !== 'ADMIN') return null
  return { plan, role }
}

export type PlanAccess = NonNullable<Awaited<ReturnType<typeof loadPlanAccess>>>

/** Ids of everyone in a team's own channel: members, lead, safeguarding lead. */
function teamChannelIds(team: { leadId: string; members: { userId: string }[] }, safeguardingLeadId: string | null): string[] {
  return teamChannelMembersFor({
    teamMemberIds: team.members.map((m) => m.userId),
    leadId: team.leadId,
    minorIds: [],
    safeguardingLeadId,
  }).ids
}

// ============================================
// getPlanForViewer
// ============================================

export async function getPlanForViewer(planId: string, viewer: PlanViewer): Promise<PlanForViewer | null> {
  const access = await loadPlanAccess(planId, viewer)
  if (!access) return null
  const { plan, role } = access
  const zone = planZone(plan)
  const today = planToday(new Date(), zone)
  const eventDay = eventDayKey(plan.event.startDate)
  const toGo = daysToGo(eventDay, today)

  // ---- Under 18: only their own tasks, their team lead, their supervisor, their team's channel.
  if (role === 'MINOR') {
    const team = plan.teams.find((t) => t.members.some((m) => m.userId === viewer.userId))
    if (!team) return null
    const member = team.members.find((m) => m.userId === viewer.userId)
    const tasks = await prisma.task.findMany({
      where: { projectId: plan.projectId, assigneeId: viewer.userId, archivedAt: null },
      select: { id: true, title: true, status: true, dueDate: true, description: true },
      orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
    })
    const people = await loadPeople([team.leadId, member?.supervisorId, viewer.userId])
    // "On the day": run-of-show rows that name this member in support (the run of show writes "Mia (with Casey)").
    // Only time, title and place go out (contacts stripped); support and notes text stay behind.
    const ownName = people.get(viewer.userId)?.name.trim() ?? ''
    const nameRes = ownName
      ? Array.from(new Set([ownName, ownName.split(/\s+/)[0]])).map((n) => new RegExp(`(^|[^\\p{L}])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\p{L}]|$)`, 'iu'))
      : []
    const rosRows = nameRes.length
      ? await prisma.runOfShowItem.findMany({
          where: { planId: plan.id, archivedAt: null },
          select: { day: true, startTime: true, title: true, place: true, support: true, ownerId: true },
          orderBy: [{ day: 'asc' }, { startTime: 'asc' }, { sortOrder: 'asc' }],
        })
      : []
    const daySchedule = rosRows
      .filter((r) => r.ownerId === viewer.userId || (r.support ? nameRes.some((re) => re.test(r.support as string)) : false))
      .slice(0, 6)
      .map((r) => ({ day: r.day, time: r.startTime, title: stripContactText(r.title), place: r.place ? stripContactText(r.place) : null }))
    const channelHref =
      team.channelId && canReadPlanChannel({ role, viewerId: viewer.userId, channel: { kind: 'TEAM', memberIds: teamChannelIds(team, plan.safeguardingLeadId) } })
        ? channelPageFor(viewer, team.channelId)
        : null
    // The plan's zone rides beside the DTO (no contact data) so comment times show in it.
    const minorDto = forMinorViewer({
      plan: { id: plan.id, eventName: plan.event.name, eventDay, daysToGo: toGo, channelHref },
      team: { name: team.name, leadName: displayName(people.get(team.leadId)) },
      supervisorName: member?.supervisorId ? displayName(people.get(member.supervisorId)) : null,
      dayRole: member?.dayRole ?? null,
      tasks: tasks.map((t) => ({ id: t.id, title: t.title, group: groupOf(t.status), dueDay: dueKey(t.dueDate), description: t.description })),
    })
    return Object.assign(minorDto, { timeZone: zone, daySchedule })
  }

  // ---- Adults
  const nextOn = nextCheckIn(plan.checkInWeekday, plan.checkInTime, today, minutesNowIn(zone))
  const [taskRows, milestoneRows, decisionRows, updateRows, lastCheckIn, currentCheckIn, registered] = await Promise.all([
    prisma.task.findMany({
      where: { projectId: plan.projectId, archivedAt: null },
      include: { _count: { select: { comments: true } } },
      orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
    }),
    prisma.projectMilestone.findMany({ where: { projectId: plan.projectId }, orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }] }),
    prisma.planDecision.findMany({ where: { planId: plan.id }, orderBy: [{ decidedOn: 'desc' }, { createdAt: 'desc' }] }),
    prisma.planStatusUpdate.findMany({ where: { team: { planId: plan.id }, checkInOn: nextOn } }),
    // The previous check-in (before the one shown) and the shown one itself, whatever its date.
    prisma.planCheckIn.findFirst({ where: { planId: plan.id, heldOn: { lt: nextOn } }, orderBy: { heldOn: 'desc' } }),
    prisma.planCheckIn.findUnique({ where: { planId_heldOn: { planId: plan.id, heldOn: nextOn } } }),
    prisma.eventRSVP.count({ where: { eventId: plan.eventId, status: 'YES' } }),
  ])

  const memberIds = plan.teams.flatMap((t) => [t.leadId, ...t.members.map((m) => m.userId)])
  const canSeeAssignable = role === 'ADMIN' || role === 'EVENT_LEAD' || plan.teams.some((t) => canEditTeam(role, viewer.userId, t.leadId))
  const assignablePool = canSeeAssignable ? await assignablePeople() : []
  const peopleIds = [
    plan.eventLeadId,
    plan.safeguardingLeadId,
    ...memberIds,
    ...plan.teams.flatMap((t) => [t.statusSetById, ...t.members.map((m) => m.supervisorId)]),
    ...taskRows.flatMap((t) => [t.assigneeId, t.waitingOnUserId]),
    ...decisionRows.map((d) => d.decidedById),
  ]
  const [people, minors] = await Promise.all([loadPeople(peopleIds), minorIdsAmong(Array.from(new Set(memberIds)))])
  const ref = (id: string) => personRef(id, people)
  const teamName = new Map(plan.teams.map((t) => [t.id, t.name]))
  const teamLead = new Map(plan.teams.map((t) => [t.id, t.leadId]))
  const now = Date.now()

  // Tasks
  const titleById = new Map(taskRows.map((t) => [t.id, t.title]))
  const blocks = new Map<string, { id: string; title: string }[]>()
  for (const t of taskRows) {
    if (!t.waitingOnTaskId || t.status === 'COMPLETED') continue
    const list = blocks.get(t.waitingOnTaskId) ?? []
    list.push({ id: t.id, title: t.title })
    blocks.set(t.waitingOnTaskId, list)
  }
  // A task still pointing at a blocker that is done no longer reads as waiting (safety net for old rows).
  const doneTaskIds = new Set(taskRows.filter((t) => t.status === 'COMPLETED').map((t) => t.id))
  const tasks: PlanTaskDTO[] = taskRows.map((row) => {
    const t = waitingAfterDoneBlockers(row, doneTaskIds)
    const group = groupOf(t.status)
    const dueDay = dueKey(t.dueDate)
    const lead = t.planTeamId ? teamLead.get(t.planTeamId) : undefined
    return {
      id: t.id,
      title: t.title,
      teamId: t.planTeamId,
      teamName: t.planTeamId ? teamName.get(t.planTeamId) ?? null : null,
      owner: t.assigneeId ? ref(t.assigneeId) : null,
      group,
      dueDay,
      dueOffsetDays: t.dueOffsetDays,
      overdue: group !== 'DONE' && dueDay !== null && dueDay < today,
      waitingOn: t.waitingOn,
      waitingSince: t.waitingSince?.toISOString() ?? null,
      waitingDays: t.waitingSince ? Math.max(0, Math.floor((now - t.waitingSince.getTime()) / DAY_MS)) : null,
      waitingOnTask: t.waitingOnTaskId && titleById.has(t.waitingOnTaskId) ? { id: t.waitingOnTaskId, title: titleById.get(t.waitingOnTaskId) as string } : null,
      waitingOnUser: t.waitingOnUserId ? ref(t.waitingOnUserId) : null,
      blocks: blocks.get(t.id) ?? [],
      commentCount: t._count.comments,
      canEdit: t.assigneeId === viewer.userId || (lead ? canEditTeam(role, viewer.userId, lead) : role === 'ADMIN' || role === 'EVENT_LEAD'),
    }
  })

  // Milestones
  const milestones: PlanMilestoneDTO[] = milestoneRows.map((m) => {
    const dueDay = dueKey(m.dueDate)
    const done = m.completedAt !== null
    return {
      id: m.id,
      name: m.name,
      teamId: m.planTeamId,
      teamName: m.planTeamId ? teamName.get(m.planTeamId) ?? null : null,
      dueDay,
      dueOffsetDays: m.dueOffsetDays,
      fixedKind: m.fixedKind,
      done,
      overdue: !done && dueDay !== null && dueDay < today,
    }
  })

  // Teams
  const updatesByTeam = new Map(updateRows.map((u) => [u.teamId, u]))
  const teams: PlanTeamDTO[] = plan.teams.map((team) => {
    const teamTasks = tasks.filter((t) => t.teamId === team.id)
    const teamMilestones = milestones.filter((m) => m.teamId === team.id)
    const overdueTasks = teamTasks.filter((t) => t.overdue).length
    const overdueMilestones = teamMilestones.filter((m) => m.overdue).length
    const privileged = role === 'ADMIN' || role === 'EVENT_LEAD' || role === 'SAFEGUARDING_LEAD' || team.leadId === viewer.userId
    const memberRows = [...team.members].sort((a, b) => Number(b.userId === team.leadId) - Number(a.userId === team.leadId))
    if (!memberRows.some((m) => m.userId === team.leadId)) {
      memberRows.unshift({ userId: team.leadId, supervisorId: null, consentOnFile: false, dayRole: null } as (typeof memberRows)[number])
    }
    const members: PlanMemberDTO[] = memberRows.map((m) => {
      const isMinor = minors.has(m.userId)
      const isLead = m.userId === team.leadId
      return {
        userId: m.userId,
        person: ref(m.userId),
        isLead,
        isMinor,
        roleLabel: roleLabelFor(people.get(m.userId), isLead, isMinor),
        supervisor: privileged && isMinor && m.supervisorId ? ref(m.supervisorId) : null,
        consentOnFile: privileged && isMinor ? m.consentOnFile : null,
        dayRole: privileged ? m.dayRole ?? null : null,
      }
    })
    const inChannel = canReadPlanChannel({
      role,
      viewerId: viewer.userId,
      channel: { kind: 'TEAM', memberIds: teamChannelIds(team, plan.safeguardingLeadId) },
    })
    return {
      id: team.id,
      name: team.name,
      owns: team.owns,
      doesntOwn: team.doesntOwn,
      lead: ref(team.leadId),
      adultsOnly: team.adultsOnly,
      status: (team.status as TeamStatusValue | null) ?? null,
      suggested: suggestStatus({ overdueTasks, overdueMilestones }),
      statusNote: team.statusNote,
      statusSetAt: team.statusSetAt?.toISOString() ?? null,
      statusSetBy: team.statusSetById ? ref(team.statusSetById) : null,
      done: teamTasks.filter((t) => t.group === 'DONE').length,
      total: teamTasks.length,
      overdue: overdueTasks,
      nextMilestone: teamMilestones.find((m) => !m.done) ?? null,
      members,
      channelHref: team.channelId && inChannel ? channelPageFor(viewer, team.channelId) : null,
      canEdit: canEditTeam(role, viewer.userId, team.leadId),
    }
  })

  // Decisions
  const decisions: PlanDecisionDTO[] = decisionRows.map((d) => ({
    id: d.id,
    decision: d.decision,
    teamName: d.teamId ? teamName.get(d.teamId) ?? null : null,
    decidedBy: ref(d.decidedById),
    decidedOn: d.decidedOn,
  }))

  // Check-in
  const updates: TeamUpdateDTO[] = teams.map((team) => {
    const u = updatesByTeam.get(team.id)
    return {
      teamId: team.id,
      teamName: team.name,
      lead: team.lead,
      status: (u?.status as TeamStatusValue | undefined) ?? team.status,
      suggested: team.suggested,
      done: u?.done ?? null,
      next: u?.next ?? null,
      needsHelp: u?.needsHelp ?? null,
      updated: Boolean(u),
    }
  })
  const open = tasks.filter((t) => t.group !== 'DONE')
  const ownerOf = new Map(taskRows.map((t) => [t.id, t.assigneeId]))
  const checkIn: CheckInDTO = {
    nextOn,
    time: plan.checkInTime,
    link: plan.checkInLink,
    updateBy: zonedIso(dueFromOffset(nextOn, -1), '21:00', zone),
    updates,
    agenda: buildAgenda(tasks, updates),
    waitingOnViewer: open.filter(
      (t) =>
        t.owner?.id !== viewer.userId &&
        (t.waitingOnUser?.id === viewer.userId || (t.waitingOnTask !== null && ownerOf.get(t.waitingOnTask.id) === viewer.userId))
    ),
    viewerWaitingOn: open.filter((t) => t.owner?.id === viewer.userId && (t.waitingSince !== null || t.waitingOnTask !== null || t.waitingOnUser !== null)),
    last: lastCheckIn
      ? { heldOn: lastCheckIn.heldOn, notes: lastCheckIn.notes, postedAt: lastCheckIn.postedAt?.toISOString() ?? null }
      : null,
  }
  // Not in CheckInDTO (types.ts is not ours): read with checkInExtras() in check-in-page.tsx.
  Object.assign(checkIn, {
    current: currentCheckIn
      ? { heldOn: currentCheckIn.heldOn, notes: currentCheckIn.notes, postedAt: currentCheckIn.postedAt?.toISOString() ?? null }
      : null,
    decisionPeople: canSeeAssignable ? await decisionPeopleFor(plan, people, minors) : [],
  })

  const waitingOpen = open.filter((t) => t.waitingSince !== null)
  const header = {
    planId: plan.id,
    eventId: plan.eventId,
    eventName: plan.event.name,
    kind: plan.kind as PlanKindValue,
    eventDay,
    location: plan.event.location,
    daysToGo: toGo,
    eventLead: ref(plan.eventLeadId),
    safeguardingLead: plan.safeguardingLeadId ? ref(plan.safeguardingLeadId) : null,
    channelHref: plan.channelId && canReadPlanChannel({ role, viewerId: viewer.userId, channel: { kind: 'PLAN' } }) ? channelPageFor(viewer, plan.channelId) : null,
    filesHref: filesPageFor(viewer, plan.id),
    basePath: planBasePath(viewer, plan.id),
    viewerRole: role,
    canEditPlan: role === 'ADMIN' || role === 'EVENT_LEAD',
    // Not in PlanHeaderDTO (types.ts is not ours): read it with headerZone() in overview-format.tsx.
    timeZone: zone,
  }

  const dto: PlanAdultDTO = {
    kind: 'adult',
    header,
    teams,
    tasks,
    milestones,
    decisions,
    totals: {
      done: tasks.filter((t) => t.group === 'DONE').length,
      total: tasks.length,
      overdue: open.filter((t) => t.overdue).length,
      waiting: waitingOpen.length,
      longestWaitDays: waitingOpen.reduce((n, t) => Math.max(n, t.waitingDays ?? 0), 0),
    },
    registered: { count: registered, capacity: null },
    checkIn,
    assignable: assignablePool,
  }
  return dto
}

/**
 * The label for an adult in a people picker (set-up leads, "Decided by"): "Jordan Ellis · Coach · jordan@example.org",
 * so people with the same name can be told apart. A nameless login (no name, or name = email) shows its email once:
 * "admin@example.org · Admin".
 */
export function adultPickerLabel(p: { name: string | null | undefined; role: string; email: string }): string {
  const name = (p.name ?? '').trim()
  const named = Boolean(name) && name.toLowerCase() !== p.email.toLowerCase()
  return [named ? name : p.email, p.role, named ? p.email : ''].filter(Boolean).join(' · ')
}

/**
 * "Decided by" choices on the check-in: the adults on the plan (the only people logDecision accepts), labelled
 * "Name · Role · email" like the set-up pickers so people with the same name can be told apart. Only built for
 * admins, the event lead and team leads (the people who may log a decision).
 */
async function decisionPeopleFor(
  plan: { eventLeadId: string; safeguardingLeadId: string | null; teams: { leadId: string; members: { userId: string }[] }[] },
  people: Map<string, PersonInfo>,
  minors: Set<string>
): Promise<{ id: string; label: string }[]> {
  const ids = Array.from(
    new Set([plan.eventLeadId, plan.safeguardingLeadId, ...plan.teams.flatMap((t) => [t.leadId, ...t.members.map((m) => m.userId)])])
  ).filter((x): x is string => Boolean(x) && !minors.has(x as string))
  if (!ids.length) return []
  const rows = await prisma.user.findMany({ where: { id: { in: ids }, status: 'ACTIVE' }, select: { id: true, email: true } })
  const roleOrder = ['ADMIN', 'SUB_ADMIN', 'COACH', 'AMBASSADOR']
  return rows
    .map((u) => {
      const p = people.get(u.id)
      const name = p?.name || u.email
      const words = p
        ? Array.from(new Set([p.role, ...p.extraRoles].map(String)))
            .sort((a, b) => roleOrder.indexOf(a) - roleOrder.indexOf(b))
            .map((r) => roleWord(r))
            .filter(Boolean)
        : []
      const role = Array.from(new Set(words)).join(', ')
      return { id: u.id, name, role, email: u.email }
    })
    .sort(
      (a, b) =>
        a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) ||
        a.role.localeCompare(b.role) ||
        a.email.localeCompare(b.email, undefined, { sensitivity: 'base' })
    )
    .map((p) => ({ id: p.id, label: adultPickerLabel(p) }))
}

/**
 * Everyone who may be put on a team or own a task: active logins holding ADMIN, COACH or AMBASSADOR.
 * Names only (never an email). Adults first, then under-18s (flagged), each by name.
 */
export async function assignablePeople(): Promise<{ id: string; name: string; isMinor: boolean }[]> {
  const roles = ['ADMIN', 'COACH', 'AMBASSADOR'] as const
  const users = await prisma.user.findMany({
    where: { status: 'ACTIVE', OR: [{ role: { in: [...roles] } }, { extraRoles: { hasSome: [...roles] } }] },
    select: { id: true },
    take: 2000,
  })
  const ids = users.map((u) => u.id)
  const [people, minors] = await Promise.all([loadPeople(ids), minorIdsAmong(ids)])
  return ids
    .map((id) => ({ id, name: displayName(people.get(id)), isMinor: minors.has(id) }))
    .sort((a, b) => Number(a.isMinor) - Number(b.isMinor) || a.name.localeCompare(b.name))
}

// ============================================
// Lists
// ============================================

export async function listPlansForViewer(viewer: PlanViewer): Promise<
  { planId: string; eventName: string; eventDay: string; daysToGo: number; myRole: PlanViewerRole; teamName: string | null }[]
> {
  const id = viewer.userId
  const plans = await prisma.eventPlan.findMany({
    where: viewer.isAdmin
      ? { archivedAt: null }
      : {
          archivedAt: null,
          OR: [
            { eventLeadId: id },
            { safeguardingLeadId: id },
            { teams: { some: { OR: [{ leadId: id }, { members: { some: { userId: id } } }] } } },
          ],
        },
    include: ACCESS_INCLUDE,
  })
  const out: { planId: string; eventName: string; eventDay: string; daysToGo: number; myRole: PlanViewerRole; teamName: string | null }[] = []
  for (const plan of plans) {
    const role = viewerRoleOnPlan({
      viewer,
      eventLeadId: plan.eventLeadId,
      safeguardingLeadId: plan.safeguardingLeadId,
      teams: plan.teams.map((t) => ({ leadId: t.leadId, memberIds: t.members.map((m) => m.userId) })),
    })
    if (!role) continue
    const day = eventDayKey(plan.event.startDate)
    const today = planTodayFor(plan)
    const team = plan.teams.find((t) => t.leadId === id) ?? plan.teams.find((t) => t.members.some((m) => m.userId === id))
    out.push({ planId: plan.id, eventName: plan.event.name, eventDay: day, daysToGo: daysToGo(day, today), myRole: role, teamName: team?.name ?? null })
  }
  return out.sort((a, b) => a.eventDay.localeCompare(b.eventDay))
}

/** Is this user on any active plan (for the sidebar link)? */
export async function plansForMenu(userId: string): Promise<boolean> {
  const plan = await prisma.eventPlan.findFirst({
    where: {
      archivedAt: null,
      OR: [
        { eventLeadId: userId },
        { safeguardingLeadId: userId },
        { teams: { some: { OR: [{ leadId: userId }, { members: { some: { userId } } }] } } },
      ],
    },
    select: { id: true },
  })
  return Boolean(plan)
}

// ============================================
// Set-up
// ============================================

/**
 * Set-up page data (admins only). Each adult carries a role word and email so people with the same name can be
 * told apart in the lead pickers; a nameless login shows as its email. Sorted by that label, then role, then email.
 */
export async function getPlanSetupData(eventId: string): Promise<{
  event: { id: string; name: string; eventDay: string; location: string | null; existingPlanId: string | null }
  adults: { id: string; name: string; role: string; email: string; label: string }[]
  templates: {
    kind: PlanKindValue
    label: string
    blurb: string
    teams: { key: string; name: string; owns: string; doesntOwn: string; tasks: number; offsets: number[]; adultsOnly: boolean }[]
    tasks: number
    milestones: number
  }[]
} | null> {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { id: true, name: true, startDate: true, location: true, plan: { select: { id: true } } },
  })
  if (!event) return null
  const roles = ['ADMIN', 'COACH', 'AMBASSADOR'] as const
  const users = await prisma.user.findMany({
    where: { status: 'ACTIVE', OR: [{ role: { in: [...roles] } }, { extraRoles: { hasSome: [...roles] } }] },
    select: {
      id: true,
      email: true,
      role: true,
      extraRoles: true,
      coachProfile: { select: { firstName: true, lastName: true } },
      ambassadorProfile: { select: { firstName: true, lastName: true } },
      associateProfile: { select: { firstName: true, lastName: true } },
    },
    take: 2000,
  })
  const minors = await minorIdsAmong(users.map((u) => u.id))
  const roleOrder = ['ADMIN', 'SUB_ADMIN', 'COACH', 'AMBASSADOR']
  const adults = users
    .filter((u) => !minors.has(u.id))
    .map((u) => {
      let name = ''
      for (const p of [u.coachProfile, u.ambassadorProfile, u.associateProfile]) {
        const full = p ? `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim() : ''
        if (full) {
          name = full
          break
        }
      }
      const held = Array.from(new Set([u.role, ...(u.extraRoles ?? [])].map((r) => String(r))))
        .sort((a, b) => roleOrder.indexOf(a) - roleOrder.indexOf(b))
        .map((r) => roleWord(r))
        .filter(Boolean)
      const role = Array.from(new Set(held)).join(', ')
      return { id: u.id, name: name || u.email, role, email: u.email, label: adultPickerLabel({ name, role, email: u.email }) }
    })
    .sort(
      (a, b) =>
        a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) ||
        a.role.localeCompare(b.role) ||
        a.email.localeCompare(b.email, undefined, { sensitivity: 'base' })
    )
  return {
    event: { id: event.id, name: event.name, eventDay: eventDayKey(event.startDate), location: event.location, existingPlanId: event.plan?.id ?? null },
    adults,
    templates: PLAN_KINDS.map((kind) => {
      const tpl = PLAN_TEMPLATES[kind]
      const counts = templateCounts(kind)
      return {
        kind,
        label: tpl.label,
        blurb: tpl.blurb,
        teams: tpl.teams.map((t) => ({
          key: t.key, name: t.name, owns: t.owns, doesntOwn: t.doesntOwn, tasks: t.tasks.length, offsets: t.tasks.map((x) => x.offset), adultsOnly: t.adultsOnly,
        })),
        tasks: counts.tasks,
        milestones: counts.milestones,
      }
    }),
  }
}

/**
 * Creates the Project, plan, teams (lead as a member row), tasks (assigned to the team lead, with offsets)
 * and milestones in one transaction, then syncs the channels. Checks (leads adult, permissions) are the
 * caller's job. Throws on a missing event or an event that already has a plan.
 */
export async function createPlanRecords(input: CreatePlanInput & { createdById: string; timeZone?: string | null }): Promise<{ planId: string }> {
  const event = await prisma.event.findUnique({ where: { id: input.eventId }, select: { id: true, name: true, startDate: true, plan: { select: { id: true } } } })
  if (!event) throw new Error('Event not found')
  if (event.plan) throw new Error('This event already has a plan')
  const tpl = PLAN_TEMPLATES[input.kind]
  const eventDay = eventDayKey(event.startDate)
  const choices = new Map(input.teams.map((t) => [t.key, t]))
  const included = tpl.teams.filter((t) => choices.get(t.key)?.include && choices.get(t.key)?.leadId)

  const created = await prisma.$transaction(
    async (tx) => {
      const project = await tx.project.create({
        data: { ownerId: input.createdById, ownerType: 'ADMIN', name: event.name, isShared: false },
        select: { id: true },
      })
      const plan = await tx.eventPlan.create({
        data: {
          eventId: event.id,
          projectId: project.id,
          kind: input.kind,
          eventLeadId: input.eventLeadId,
          safeguardingLeadId: input.safeguardingLeadId,
          createdById: input.createdById,
          // Always a real zone (America/Chicago when none was chosen), never null.
          timeZone: planZone({ timeZone: input.timeZone ?? null }),
        },
        select: { id: true },
      })
      const teamIds = new Map<string, { id: string; leadId: string; name: string }>()
      for (let i = 0; i < included.length; i++) {
        const t = included[i]
        const leadId = choices.get(t.key)!.leadId
        const team = await tx.planTeam.create({
          data: {
            planId: plan.id,
            name: t.name,
            owns: t.owns,
            doesntOwn: t.doesntOwn,
            leadId,
            sortOrder: i,
            adultsOnly: t.adultsOnly,
            members: { create: [{ userId: leadId }] },
          },
          select: { id: true },
        })
        teamIds.set(t.key, { id: team.id, leadId, name: t.name })
        if (t.tasks.length) {
          await tx.task.createMany({
            data: t.tasks.map((task) => ({
              title: task.title,
              projectId: project.id,
              planTeamId: team.id,
              assigneeId: leadId,
              createdById: input.createdById,
              assignedById: input.createdById,
              dueOffsetDays: task.offset,
              dueDate: keyToDate(dueFromOffset(eventDay, task.offset)),
            })),
          })
        }
      }
      if (tpl.milestones.length) {
        await tx.projectMilestone.createMany({
          data: tpl.milestones.map((m) => ({
            projectId: project.id,
            name: m.name,
            dueOffsetDays: m.offset,
            dueDate: keyToDate(dueFromOffset(eventDay, m.offset)),
            planTeamId: m.teamKey ? teamIds.get(m.teamKey)?.id ?? null : null,
            fixedKind: m.fixedKind ?? null,
          })),
        })
      }
      await tx.auditLog.create({
        data: {
          userId: input.createdById,
          action: 'PLAN_CREATED',
          entityType: 'EventPlan',
          entityId: plan.id,
          details: JSON.stringify({ eventId: event.id, kind: input.kind, teams: included.map((t) => t.key) }),
        },
      })
      return { planId: plan.id, teams: Array.from(teamIds.values()) }
    },
    { timeout: 30_000 }
  )

  const sync = await syncPlanChannel(created.planId)
  if (!sync.ok) console.error('Plan channel sync failed:', sync.error)
  for (const t of created.teams) {
    await notifyAddedToTeam(input.createdById, t.leadId, { planId: created.planId, teamId: t.id, teamName: t.name, eventName: event.name, asLead: true })
  }
  return { planId: created.planId }
}

// ============================================
// Moving the event date
// ============================================

/**
 * Moves every open plan task and milestone that has an offset to the new event day (done tasks and
 * completed milestones keep their dates), then sends one notice per owner listing what moved.
 * Shared by changeEventDate and updateEvent. Does not touch Event.startDate.
 */
export async function movePlanDates(planId: string, newEventDay: string, actorId: string): Promise<{ moved: number }> {
  const plan = await prisma.eventPlan.findUnique({
    where: { id: planId },
    select: { id: true, projectId: true, teams: { select: { id: true, leadId: true } }, event: { select: { name: true } } },
  })
  if (!plan) return { moved: 0 }
  const [taskRows, milestoneRows] = await Promise.all([
    prisma.task.findMany({
      where: { projectId: plan.projectId, archivedAt: null, dueOffsetDays: { not: null } },
      select: { id: true, title: true, assigneeId: true, dueOffsetDays: true, status: true, dueDate: true },
    }),
    prisma.projectMilestone.findMany({
      where: { projectId: plan.projectId, dueOffsetDays: { not: null } },
      select: { id: true, name: true, planTeamId: true, dueOffsetDays: true, completedAt: true, dueDate: true },
    }),
  ])
  const leadOf = new Map(plan.teams.map((t) => [t.id, t.leadId]))
  const taskMoves = planMoves(
    taskRows.map((t) => ({ id: t.id, ownerId: t.assigneeId, dueOffsetDays: t.dueOffsetDays, done: t.status === 'COMPLETED' })),
    newEventDay
  ).filter((m) => dueKey(taskRows.find((t) => t.id === m.id)?.dueDate ?? null) !== m.newDue)
  const milestoneMoves = planMoves(
    milestoneRows.map((m) => ({
      id: m.id,
      ownerId: m.planTeamId ? leadOf.get(m.planTeamId) ?? null : null,
      dueOffsetDays: m.dueOffsetDays,
      done: m.completedAt !== null,
    })),
    newEventDay
  ).filter((m) => dueKey(milestoneRows.find((r) => r.id === m.id)?.dueDate ?? null) !== m.newDue)

  if (!taskMoves.length && !milestoneMoves.length) return { moved: 0 }
  await prisma.$transaction(
    [
      ...taskMoves.map((m) => prisma.task.update({ where: { id: m.id }, data: { dueDate: keyToDate(m.newDue) } })),
      ...milestoneMoves.map((m) => prisma.projectMilestone.update({ where: { id: m.id }, data: { dueDate: keyToDate(m.newDue) } })),
      prisma.auditLog.create({
        data: {
          userId: actorId,
          action: 'PLAN_DATE_MOVED',
          entityType: 'EventPlan',
          entityId: plan.id,
          details: JSON.stringify({ eventDay: newEventDay, tasks: taskMoves.length, milestones: milestoneMoves.length }),
        },
      }),
    ]
  )
  const titleOf = new Map<string, string>([
    ...taskRows.map((t) => [t.id, t.title] as [string, string]),
    ...milestoneRows.map((m) => [m.id, `Milestone: ${m.name}`] as [string, string]),
  ])
  await notifyDateMoved(actorId, {
    planId: plan.id,
    eventName: plan.event.name,
    newEventDay,
    moved: [...taskMoves, ...milestoneMoves].map((m) => ({ ownerId: m.ownerId, title: titleOf.get(m.id) ?? '', newDue: m.newDue })),
  })
  return { moved: taskMoves.length + milestoneMoves.length }
}

/** For updateEvent: if the event has a plan and its day changed, move the plan's dates. Never throws. */
export async function movePlanForEvent(eventId: string, oldStart: Date, newStart: Date, actorId: string) {
  try {
    const newDay = eventDayKey(newStart)
    if (eventDayKey(oldStart) === newDay) return
    const plan = await prisma.eventPlan.findUnique({ where: { eventId }, select: { id: true } })
    if (!plan) return
    await movePlanDates(plan.id, newDay, actorId)
  } catch (error) {
    console.error('Moving plan dates failed:', error)
  }
}
