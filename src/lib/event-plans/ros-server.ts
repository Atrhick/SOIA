// Event plans: the run of show loader. Server only, NOT 'use server' (nothing here is an endpoint).
// Adults on the plan only: an under-18 viewer gets null. No email reaches the browser; phone numbers are
// loaded only for the printed copy (adults only) and only for the contacts on the day.
import { prisma } from '@/lib/prisma'
import { displayName, loadPeople, type PersonInfo } from '@/lib/tasks/server'
import { initialsOf } from './safeguarding'
import { minorIdsAmong } from './safeguarding-server'
import { eventDayKey, eventPlanningOn, loadPlanAccess, type PlanAccess } from './server'
import { dayKeyInZone, planZone } from './dates'
import {
  canAddWhatIf, canEditRunOfShow, canEditWhatIf, canLockRunOfShow, canPrintRowsFor, canSeeMinorConsent, changeSummary, changedNote, dayRangeLabel, endTime, isLocked, isVenueTeam,
  isSensitiveWhatIf, lockDay, rosTime, rosTimeRange, rowStatus, rowsForView, sortRows, type PrintView, type RosStatus, type RosSummary,
} from './run-of-show'
import type { PersonRef, PlanViewer, PlanViewerRole } from './types'

export type RosRowDTO = {
  id: string
  day: string
  startTime: string
  minutes: number
  endTime: string
  /** A14: the start as the app shows times, "8:30 am CT" (zone as on that day). */
  timeLabel: string
  /** A14: start to end with the zone once, "8 am – 9:30 am CT". */
  rangeLabel: string
  title: string
  place: string | null
  owner: PersonRef | null
  support: string | null
  notes: string | null
  audiences: string[]
  status: RosStatus
  changedNote: string | null
}

export type RosWhatIfDTO = {
  id: string
  situation: string
  response: string
  decider: PersonRef
  deciderNote: string | null
  /** May this viewer edit or delete it (entries about under-18s: admin, event lead, safeguarding lead). */
  canEdit: boolean
}

/**
 * An under-18 on the day: every adult on the plan sees the first name and the supervisor. `consentOnFile` is
 * present only for admin, the event lead, the safeguarding lead and the under-18's team lead (canSeeMinorConsent).
 */
export type RosMinorDTO = { id: string; firstName: string; supervisor: string | null; consentOnFile?: boolean }

export type RosContactDTO = { label: string; person: PersonRef | null; phone?: string | null }

/**
 * The plan's first aid contact (optional; not an account). Adults only, like the rest of the page. The phone
 * reaches the screen only for those who may edit it (admin, event lead); everyone else sees it on the printed copy.
 */
export type RosFirstAidDTO = { name: string | null; phone?: string | null }

export type RosDTO = {
  planId: string
  eventDay: string
  location: string | null
  zone: string
  version: number
  locked: boolean
  lockDay: string
  lockedOn: string | null // the day it was locked (Lock now) or the lock day (automatic)
  eventLead: PersonRef
  viewerId: string
  viewerRole: PlanViewerRole
  canEdit: boolean
  canLock: boolean
  /** May add an "If something goes wrong" entry (editors, and the safeguarding lead before the lock). */
  canAddWhatIf: boolean
  /** May print rows for another adult (admin, event lead, team leads). Everyone may print their own. */
  canPrintOthers: boolean
  rows: RosRowDTO[]
  summary: RosSummary
  range: string | null // "7 am – 5:30 pm CT" on the event day (A14)
  contacts: RosContactDTO[]
  firstAid: RosFirstAidDTO
  /** May set the first aid contact (admin, event lead). */
  canEditFirstAid: boolean
  minors: RosMinorDTO[]
  whatIfs: RosWhatIfDTO[]
  /** Adults on the plan: the people who can be on point or decide. */
  adults: { id: string; name: string }[]
}

function ref(id: string, people: Map<string, PersonInfo>): PersonRef {
  const name = displayName(people.get(id))
  return { id, name, initials: initialsOf(name) }
}

export function firstNameOf(name: string): string {
  return name.trim().split(/\s+/)[0] || name
}

/** Everyone on the plan: event lead, safeguarding lead, team leads and members. */
export function planPeopleIds(plan: PlanAccess['plan']): string[] {
  const ids = new Set<string>([plan.eventLeadId])
  if (plan.safeguardingLeadId) ids.add(plan.safeguardingLeadId)
  for (const t of plan.teams) {
    ids.add(t.leadId)
    for (const m of t.members) ids.add(m.userId)
  }
  return Array.from(ids)
}

/** Plan access for the run of show: flag on, an adult on the plan. */
export async function rosAccess(planId: string, viewer: PlanViewer): Promise<PlanAccess | null> {
  if (!(await eventPlanningOn())) return null
  if (viewer.isMinor) return null
  const access = await loadPlanAccess(planId, viewer)
  if (!access || access.role === 'MINOR') return null
  return access
}

/** Is the run of show locked right now, and who may edit it. */
export function rosRights(access: PlanAccess, viewerId: string, now: Date = new Date()) {
  const { plan, role } = access
  const eventDay = eventDayKey(plan.event.startDate)
  const zone = planZone(plan)
  const locked = isLocked({ lockedAt: plan.runOfShowLockedAt, eventDay, today: dayKeyInZone(zone, now) })
  const leadsATeam = plan.teams.some((t) => t.leadId === viewerId)
  const base = { role, viewerId, safeguardingLeadId: plan.safeguardingLeadId, leadsATeam, locked }
  return {
    eventDay,
    zone,
    locked,
    leadsATeam,
    canEdit: canEditRunOfShow({ role, leadsATeam, locked }),
    canLock: canLockRunOfShow(role),
    canAddWhatIf: canAddWhatIf(base),
    /** May edit/delete this entry (sensitive ones: admin, event lead, safeguarding lead). */
    canEditWhatIf: (w: { situation: string; response: string; deciderId: string }, minorNames: string[]) =>
      canEditWhatIf({ ...base, sensitive: isSensitiveWhatIf(w, { safeguardingLeadId: plan.safeguardingLeadId, minorNames }) }),
  }
}

/** First names of the under-18s on the plan (to spot "If something goes wrong" entries that name them). */
export async function minorFirstNames(plan: PlanAccess['plan']): Promise<string[]> {
  const minors = Array.from(await minorIdsAmong(planPeopleIds(plan)))
  if (!minors.length) return []
  const people = await loadPeople(minors)
  return minors.map((id) => firstNameOf(displayName(people.get(id)))).filter((n) => n.length >= 2)
}

/**
 * When the version being worked on was opened (the "Save as version N" audit row), or null when unknown
 * (version 1, or a version set some other way). Used to tell rows added in this version from older ones.
 */
export async function versionOpenedAt(planId: string, version: number): Promise<Date | null> {
  if (version <= 1) return null
  const last = await prisma.auditLog.findFirst({
    where: { action: 'ROS_VERSION_SAVED', entityType: 'EventPlan', entityId: planId },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true, details: true },
  })
  if (!last?.details) return null
  try {
    const d = JSON.parse(last.details) as { to?: unknown }
    return d.to === version ? last.createdAt : null
  } catch {
    return null
  }
}

export async function getRunOfShow(planId: string, viewer: PlanViewer): Promise<RosDTO | null> {
  const access = await rosAccess(planId, viewer)
  if (!access) return null
  return buildRos(access, viewer)
}

async function buildRos(access: PlanAccess, viewer: PlanViewer): Promise<RosDTO> {
  const { plan, role } = access
  const rights = rosRights(access, viewer.userId)
  const version = plan.runOfShowVersion

  const [items, whatIfs, openedAt] = await Promise.all([
    prisma.runOfShowItem.findMany({ where: { planId: plan.id, archivedAt: null } }),
    prisma.planWhatIf.findMany({ where: { planId: plan.id }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }),
    versionOpenedAt(plan.id, version),
  ])

  const onPlan = planPeopleIds(plan)
  const supervisorIds = plan.teams.flatMap((t) => t.members.map((m) => m.supervisorId)).filter((x): x is string => Boolean(x))
  const people = await loadPeople([...onPlan, ...supervisorIds, ...items.map((i) => i.ownerId), ...whatIfs.map((w) => w.deciderId)])
  const minors = await minorIdsAmong(onPlan)

  const sorted = sortRows(items)
  const zone = rights.zone
  const rows: RosRowDTO[] = sorted.map((i) => ({
    id: i.id,
    day: i.day,
    startTime: i.startTime,
    minutes: i.minutes,
    endTime: endTime(i.startTime, i.minutes).time,
    timeLabel: rosTime(i.startTime, zone, i.day),
    rangeLabel: rosTimeRange(i.startTime, endTime(i.startTime, i.minutes).time, zone, i.day),
    title: i.title,
    place: i.place,
    owner: i.ownerId ? ref(i.ownerId, people) : null,
    support: i.support,
    notes: i.notes,
    audiences: i.audiences,
    status: rowStatus(i, version),
    changedNote: changedNote(i, version, openedAt, (t) => rosTime(t, zone, i.day)),
  }))

  const venueTeam = plan.teams.find((t) => isVenueTeam(t.name))
  const contacts: RosContactDTO[] = [
    { label: 'Event lead, runs the day', person: ref(plan.eventLeadId, people) },
    { label: 'Venue lead', person: venueTeam ? ref(venueTeam.leadId, people) : null },
    { label: 'Safeguarding lead', person: plan.safeguardingLeadId ? ref(plan.safeguardingLeadId, people) : null },
  ]

  // Each under-18 once (first team row wins), first name only. Consent status only for those allowed to see it.
  const seen = new Set<string>()
  const minorRows: RosMinorDTO[] = []
  for (const t of plan.teams) {
    for (const m of t.members) {
      if (!minors.has(m.userId) || seen.has(m.userId)) continue
      seen.add(m.userId)
      const minorTeamLeadIds = plan.teams.filter((x) => x.members.some((mm) => mm.userId === m.userId)).map((x) => x.leadId)
      const seeConsent = canSeeMinorConsent({ role, viewerId: viewer.userId, safeguardingLeadId: plan.safeguardingLeadId, minorTeamLeadIds })
      minorRows.push({
        id: m.userId,
        firstName: firstNameOf(displayName(people.get(m.userId))),
        supervisor: m.supervisorId ? displayName(people.get(m.supervisorId)) : null,
        ...(seeConsent ? { consentOnFile: m.consentOnFile } : {}),
      })
    }
  }
  const minorNames = minorRows.map((m) => m.firstName).filter((n) => n.length >= 2)

  const adults = onPlan
    .filter((id) => !minors.has(id))
    .map((id) => ({ id, name: displayName(people.get(id)) }))
    .sort((a, b) => a.name.localeCompare(b.name))

  const lockedOn = plan.runOfShowLockedAt
    ? dayKeyInZone(rights.zone, plan.runOfShowLockedAt)
    : rights.locked
      ? lockDay(rights.eventDay)
      : null

  return {
    planId: plan.id,
    eventDay: rights.eventDay,
    location: plan.event.location,
    zone: rights.zone,
    version,
    locked: rights.locked,
    lockDay: lockDay(rights.eventDay),
    lockedOn,
    eventLead: ref(plan.eventLeadId, people),
    viewerId: viewer.userId,
    viewerRole: role,
    canEdit: rights.canEdit,
    canLock: rights.canLock,
    canAddWhatIf: rights.canAddWhatIf,
    canPrintOthers: canPrintRowsFor({ role, viewerId: viewer.userId, targetId: '', leadsATeam: rights.leadsATeam }),
    rows,
    summary: changeSummary(sorted, version),
    range: dayRangeLabel(sorted, rights.eventDay, rights.zone),
    contacts,
    firstAid: { name: plan.firstAidName ?? null, ...(rights.canLock ? { phone: plan.firstAidPhone ?? null } : {}) },
    canEditFirstAid: rights.canLock,
    minors: minorRows,
    whatIfs: whatIfs.map((w) => ({
      id: w.id,
      situation: w.situation,
      response: w.response,
      decider: ref(w.deciderId, people),
      deciderNote:
        w.deciderId === plan.safeguardingLeadId ? 'safeguarding lead' : w.deciderId === plan.eventLeadId ? 'event lead' : null,
      canEdit: rights.canEditWhatIf(w, minorNames),
    })),
    adults,
  }
}

// ============================================
// The printed copy (adults only)
// ============================================

export type RosPrintDTO = {
  ros: RosDTO
  view: PrintView
  viewLabel: string
  rows: RosRowDTO[]
  /** Contacts with their phone numbers (adults' printed copy only). */
  contacts: RosContactDTO[]
  /** First aid contact with its phone (adults' printed copy only). */
  firstAid: { name: string | null; phone: string | null }
  /** "If something goes wrong", each with its decider's phone when on file (adults' printed copy only). */
  whatIfs: (RosWhatIfDTO & { deciderPhone: string | null })[]
  /** Under-18s: first name and supervisor; consent status only for those allowed to see it (as on screen). */
  minors: { firstName: string; supervisor: string | null; consentOnFile?: boolean }[]
}

async function phonesFor(ids: string[]): Promise<Map<string, string | null>> {
  if (!ids.length) return new Map()
  const users = await prisma.user.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      coachProfile: { select: { phone: true } },
      ambassadorProfile: { select: { phone: true } },
      associateProfile: { select: { phone: true } },
    },
  })
  return new Map(
    users.map((u) => [u.id, u.coachProfile?.phone?.trim() || u.ambassadorProfile?.phone?.trim() || u.associateProfile?.phone?.trim() || null])
  )
}

/** null = not available (not on the plan, a minor, or a "for" person who isn't an adult on the plan). */
export async function getRunOfShowPrint(planId: string, viewer: PlanViewer, view: PrintView): Promise<RosPrintDTO | null> {
  const access = await rosAccess(planId, viewer)
  if (!access) return null
  const ros = await buildRos(access, viewer)

  let viewLabel = 'Full team'
  let personName: string | undefined
  if (view.kind === 'speakers') viewLabel = 'Speakers'
  else if (view.kind === 'check-in') viewLabel = 'Check-in desk'
  else if (view.kind === 'person') {
    const adult = ros.adults.find((a) => a.id === view.userId)
    if (!adult) return null
    // Own rows: anyone. Another adult's rows: admin, event lead, team leads (else 404).
    if (!canPrintRowsFor({ role: access.role, viewerId: viewer.userId, targetId: view.userId, leadsATeam: access.plan.teams.some((t) => t.leadId === viewer.userId) })) {
      return null
    }
    personName = adult.name
    viewLabel = view.userId === viewer.userId ? `My rows (${adult.name})` : `Rows for ${adult.name}`
  }

  // Speakers' copy: rows ticked for Speakers, plus rows naming one of the plan's speakers (People tab).
  const speakerNames =
    view.kind === 'speakers'
      ? (
          await prisma.planContact.findMany({
            where: { planId: access.plan.id, kind: 'SPEAKER', archivedAt: null },
            select: { name: true },
          })
        ).map((c) => c.name)
      : []
  const rows = rowsForView(
    ros.rows.map((r) => ({ ...r, ownerId: r.owner?.id ?? null })),
    view,
    { speakerNames, personName }
  )

  const contactIds = ros.contacts.map((c) => c.person?.id).filter((x): x is string => Boolean(x))
  const deciderIds = ros.whatIfs.map((w) => w.decider.id)
  // Contacts and deciders are adults (the actions refuse under-18s); double-check anyway.
  const minors = await minorIdsAmong([...contactIds, ...deciderIds])
  const phones = await phonesFor(Array.from(new Set([...contactIds, ...deciderIds])).filter((id) => !minors.has(id)))
  const phoneOf = (id: string | undefined) => (id && !minors.has(id) ? phones.get(id) ?? null : null)
  const contacts = ros.contacts.map((c) => ({ ...c, phone: phoneOf(c.person?.id) }))
  const whatIfs = ros.whatIfs.map((w) => ({ ...w, deciderPhone: phoneOf(w.decider.id) }))

  return {
    ros,
    view,
    viewLabel,
    rows,
    contacts,
    firstAid: { name: access.plan.firstAidName ?? null, phone: access.plan.firstAidName ? access.plan.firstAidPhone ?? null : null },
    whatIfs,
    minors: ros.minors.map((m) => ({
      firstName: m.firstName,
      supervisor: m.supervisor,
      ...(m.consentOnFile === undefined ? {} : { consentOnFile: m.consentOnFile }),
    })),
  }
}
