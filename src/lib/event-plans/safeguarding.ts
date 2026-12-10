/**
 * Event plans: the under-18 safeguarding rules (docs/conference-planning/SPEC.md, section 2). Pure: no database.
 * Tested in safeguarding.test.ts; the database side is safeguarding-server.ts.
 *
 * - Leads, the event lead and the safeguarding lead are adults.
 * - No under-18s on adults-only teams (they hold contacts or money).
 * - An under-18 joins a team only once a safeguarding lead is set and an adult supervisor is named.
 * - The plan channel is ADULTS ONLY. Each team has its own channel: its members, its lead and the safeguarding
 *   lead; with an under-18 in it, the safeguarding lead must be in it and at least 2 adults.
 * - An under-18 viewer gets only forMinorViewer(): their own tasks, their lead's name, their supervisor and their
 *   own team's channel. No emails or phones, ever.
 */

import type { PlanMinorDTO, PlanViewer, PlanViewerRole, TaskGroupValue } from './types'

// ---------------------------------------------------------------------------
// Error texts (plain and kind; shown as-is)
// ---------------------------------------------------------------------------

export const LEAD_MUST_BE_ADULT = 'Team leads must be adults.'
export const EVENT_LEAD_MUST_BE_ADULT = 'The event lead must be an adult.'
export const SAFEGUARDING_LEAD_MUST_BE_ADULT = 'The safeguarding lead must be an adult.'
export const ADULTS_ONLY_TEAM =
  'This team handles contacts or money, so it is for adults only. Add them to another team.'
export const NEEDS_SAFEGUARDING_LEAD =
  'Set a safeguarding lead for this plan before adding someone under 18.'
export const NEEDS_SUPERVISOR = 'Add an adult supervisor for the day before adding someone under 18.'
export const SUPERVISOR_MUST_BE_ADULT = 'The supervisor for the day must be an adult.'
export const CHANNEL_NEEDS_SAFEGUARDING_LEAD =
  'Someone under 18 is on this team, so the team channel needs the safeguarding lead in it. Set a safeguarding lead for this plan first.'
export const CHANNEL_NEEDS_TWO_ADULTS =
  'Someone under 18 is on this team, so the team channel needs at least two adults in it. Add another adult to the team first.'
export const PLAN_CHANNEL_LOCKED =
  "This is an event plan's team channel. The plan's teams decide who is in it."

// ---------------------------------------------------------------------------
// Who the viewer is on the plan
// ---------------------------------------------------------------------------

/**
 * Admin wins. An under-18 anywhere on the plan is MINOR, whatever else the data says (a minor can't be a lead,
 * but if bad data ever made one, they still get only the minor view). Then event lead, safeguarding lead,
 * team lead, member. Not on the plan: null (the page 404s).
 */
export function viewerRoleOnPlan(input: {
  viewer: PlanViewer
  eventLeadId: string
  safeguardingLeadId: string | null
  teams: { leadId: string; memberIds: string[] }[]
}): PlanViewerRole | null {
  const { viewer, eventLeadId, safeguardingLeadId, teams } = input
  if (viewer.isAdmin) return 'ADMIN'
  const id = viewer.userId
  const isEventLead = id === eventLeadId
  const isSafeguardingLead = !!safeguardingLeadId && id === safeguardingLeadId
  const isTeamLead = teams.some((t) => t.leadId === id)
  const isMember = teams.some((t) => t.memberIds.includes(id))
  const onPlan = isEventLead || isSafeguardingLead || isTeamLead || isMember
  if (!onPlan) return null
  if (viewer.isMinor) return 'MINOR'
  if (isEventLead) return 'EVENT_LEAD'
  if (isSafeguardingLead) return 'SAFEGUARDING_LEAD'
  if (isTeamLead) return 'TEAM_LEAD'
  return 'MEMBER'
}

/**
 * May this viewer edit this team (tasks, members, status)? Admin and event lead: any team. The team's own lead:
 * that team (also when their plan role is SAFEGUARDING_LEAD because they hold both jobs). Under-18s: never.
 */
export function canEditTeam(role: PlanViewerRole, viewerId: string, teamLeadId: string): boolean {
  if (role === 'MINOR') return false
  if (role === 'ADMIN' || role === 'EVENT_LEAD') return true
  if (role === 'TEAM_LEAD' || role === 'SAFEGUARDING_LEAD') return !!viewerId && viewerId === teamLeadId
  return false
}

/**
 * May this viewer set an under-18's supervisor, consent and role on the day (setMinorDayDetails)? Only admins, the
 * event lead and the safeguarding lead. Not the team lead, even of the under-18's own team.
 */
export function canEditMinorDayDetails(role: PlanViewerRole): boolean {
  return role === 'ADMIN' || role === 'EVENT_LEAD' || role === 'SAFEGUARDING_LEAD'
}

// ---------------------------------------------------------------------------
// Adding people
// ---------------------------------------------------------------------------

/** A lead (team lead by default, or the event / safeguarding lead) must be an adult. Error text or null. */
export function checkLead(
  person: { isMinor: boolean },
  kind: 'team' | 'event' | 'safeguarding' = 'team'
): string | null {
  if (!person.isMinor) return null
  if (kind === 'event') return EVENT_LEAD_MUST_BE_ADULT
  if (kind === 'safeguarding') return SAFEGUARDING_LEAD_MUST_BE_ADULT
  return LEAD_MUST_BE_ADULT
}

/** Can this person join this team? Adults always can. Error text or null. */
export function checkAddMember(input: {
  teamAdultsOnly: boolean
  personIsMinor: boolean
  supervisorId: string | null
  supervisorIsMinor: boolean
  safeguardingLeadId: string | null
}): string | null {
  if (!input.personIsMinor) return null
  if (input.teamAdultsOnly) return ADULTS_ONLY_TEAM
  if (!input.safeguardingLeadId) return NEEDS_SAFEGUARDING_LEAD
  if (!input.supervisorId) return NEEDS_SUPERVISOR
  if (input.supervisorIsMinor) return SUPERVISOR_MUST_BE_ADULT
  return null
}

// ---------------------------------------------------------------------------
// Channels
// ---------------------------------------------------------------------------

function unique(ids: (string | null | undefined)[]): string[] {
  return Array.from(new Set(ids.filter((x): x is string => !!x)))
}

/**
 * The plan channel is ADULTS ONLY: every adult on any team (leads and members), the event lead and the
 * safeguarding lead. Anyone in `minorIds` is left out, whatever their place on the plan.
 */
export function planChannelMembersFor(input: {
  memberIds: string[]
  minorIds: string[]
  eventLeadId: string
  safeguardingLeadId: string | null
}): string[] {
  const minors = new Set(input.minorIds)
  return unique([...input.memberIds, input.eventLeadId, input.safeguardingLeadId]).filter((id) => !minors.has(id))
}

/**
 * A team's own channel: its members, its lead and the safeguarding lead. With an under-18 in it, the
 * safeguarding lead must be set (and an adult), and at least 2 adults must be in it; otherwise an error.
 * `ids` is always the computed list; callers must not apply it when `error` is set.
 */
export function teamChannelMembersFor(input: {
  teamMemberIds: string[]
  leadId: string
  minorIds: string[]
  safeguardingLeadId: string | null
}): { ids: string[]; error: string | null } {
  const minors = new Set(input.minorIds)
  const ids = unique([...input.teamMemberIds, input.leadId, input.safeguardingLeadId])
  const hasMinor = ids.some((id) => minors.has(id))
  if (!hasMinor) return { ids, error: null }
  if (!input.safeguardingLeadId) return { ids, error: CHANNEL_NEEDS_SAFEGUARDING_LEAD }
  if (minors.has(input.safeguardingLeadId)) return { ids, error: SAFEGUARDING_LEAD_MUST_BE_ADULT }
  const adults = ids.filter((id) => !minors.has(id))
  if (adults.length < 2) return { ids, error: CHANNEL_NEEDS_TWO_ADULTS }
  return { ids, error: null }
}

/**
 * Can this viewer read this channel of the plan? Under-18s: never the plan channel, and only a team channel
 * they are in. Admins: any. Other adults: the plan channel, and a team channel only when they are in it.
 */
export function canReadPlanChannel(input: {
  role: PlanViewerRole
  viewerId: string
  channel: { kind: 'PLAN' } | { kind: 'TEAM'; memberIds: string[] }
}): boolean {
  const { role, viewerId, channel } = input
  if (channel.kind === 'PLAN') return role !== 'MINOR'
  if (role === 'ADMIN') return true
  return !!viewerId && channel.memberIds.includes(viewerId)
}

// ---------------------------------------------------------------------------
// What an under-18 gets
// ---------------------------------------------------------------------------

export const CONTACT_REMOVED = '(contact removed)'
export const NOTE_MAX = 140

// Letters and digits, ASCII or full-width ("ｊｕｓｔｉｎ", "０１４２").
const W = 'A-Za-z0-9\\uFF10-\\uFF19\\uFF21-\\uFF3A\\uFF41-\\uFF5A'
const TLD = '[A-Za-z\\uFF21-\\uFF3A\\uFF41-\\uFF5A]{2,}'
// "@", with or without spaces around it; also full-width "＠" and small "﹫".
const AT_SIGN = '\\s*[@\\uFF20\\uFE6B]\\s*'
// "(at)", "[at]", "{at}", "<at>" (spaces allowed inside and around) or the word " at ".
const AT_WORD = '\\s*[(\\[{<]\\s*at\\s*[)\\]}>]\\s*|\\s+at\\s+'
// A dot: tight (".", full-width "．", "。"), with a space before it ("y . com", "y .com"; a full stop at the
// end of a sentence has no space before it, so "home. Then" is left alone), "(dot)" / "[dot]" or the word " dot ".
const DOT = '\\s*[(\\[{<]\\s*dot\\s*[)\\]}>]\\s*|\\s+dot\\s+|\\s+[.\\uFF0E\\u3002]\\s*|[.\\uFF0E\\u3002]'
const LABEL = `[${W}-]+`
// Any email: "x@y.com", "x @ y.com", "x@y . com", "x＠y．com", "x (at) y (dot) com", "x at y dot com".
const EMAIL_RE = new RegExp(
  `[${W}._%+-]+(?:${AT_SIGN}|${AT_WORD})${LABEL}(?:(?:${DOT})${LABEL})*(?:${DOT})${TLD}(?![${W}])`,
  'gi'
)
const LINK_RE = /\b(?:mailto|tel|sms|whatsapp):\S*|\bwa\.me\/\S*/gi
// A phone-like run: groups of digits split by spaces, dots, dashes or brackets. Inside a group the letters O/o
// (for 0) and I/l (for 1) count as digits, as do full-width digits ("702-555-O101", "７０２ ５５５ ０１４２"),
// but every group needs at least one real digit, so words never match. Kept only with 7 to 15 digits, and never
// when it is a date, a year range or money (see stripContactText). No "/" or ":" separators: dates and times.
const PH_CHAR = '0-9\\uFF10-\\uFF19OoIl'
const PH_GROUP = `[${PH_CHAR}]*[0-9\\uFF10-\\uFF19][${PH_CHAR}]*`
const PH_SEP = '[\\s().\\-\\uFF0E\\uFF0D\\u3000]{1,3}'
const PHONE_RE = new RegExp(`(?<![A-Za-z0-9\\uFF10-\\uFF19])[+\\uFF0B]?\\(?${PH_GROUP}(?:${PH_SEP}${PH_GROUP})*(?![A-Za-z0-9\\uFF10-\\uFF19])`, 'g')
const PH_DIGIT_RE = new RegExp(`[${PH_CHAR}]`, 'g')
const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const DATE_RE = /^\d{1,2}[-.]\d{1,2}[-.]\d{2,4}$/
const YEAR_RANGE_RE = /^(?:19|20)\d{2}\s*-\s*(?:19|20)\d{2}$/
// A big number written in thousands ("1 500 000", "12 000"), kept when a count or money word sits next to it.
const THOUSANDS_RE = /^\d{1,3}(?:[ \u00A0]\d{3})+$/
const COUNT_WORD =
  '(?:tickets?|people|persons?|places?|seats?|guests?|attendees?|participants?|members?|youths?|students?|copies|items?|units?|' +
  'budget|total|raised|pledged|usd|kes|ksh|zar|ngn|php|ugx|tzs|rwf|mwk|zmw|gbp|eur|dollars?|shillings?|rand|naira|pesos?|kwacha|francs?)'
const COUNT_BEFORE_RE = new RegExp(`\\b${COUNT_WORD}[\\s:]*$`, 'i')
const COUNT_AFTER_RE = new RegExp(`^\\s*${COUNT_WORD}\\b`, 'i')

/** Replaces anything that looks like an email address or a phone number with "(contact removed)". */
export function stripContactText(text: string): string {
  return text
    .replace(LINK_RE, CONTACT_REMOVED)
    .replace(EMAIL_RE, CONTACT_REMOVED)
    .replace(PHONE_RE, (m: string, offset: number, whole: string) => {
      const t = m.trim()
      if (ISO_DAY_RE.test(t) || DATE_RE.test(t) || YEAR_RANGE_RE.test(t)) return m // 2027-04-24, 12-09-2026, 2025-2026
      if (/[$€£¥]\s*$/.test(whole.slice(Math.max(0, offset - 2), offset))) return m // money: $1 500 000
      if (
        THOUSANDS_RE.test(t) &&
        (COUNT_BEFORE_RE.test(whole.slice(Math.max(0, offset - 20), offset)) || COUNT_AFTER_RE.test(whole.slice(offset + m.length, offset + m.length + 20)))
      ) {
        return m // a count or amount: "tickets 1 500 000", "1 500 000 shillings"
      }
      const digits = (m.match(PH_DIGIT_RE) ?? []).length
      return digits >= 7 && digits <= 15 ? CONTACT_REMOVED : m
    })
}

/** A task note for an under-18: contacts stripped first, then whitespace tidied and cut to about 140 characters. */
export function minorNote(description: string | null | undefined): string | null {
  if (!description) return null
  const clean = stripContactText(description).replace(/\s+/g, ' ').trim()
  if (!clean) return null
  if (clean.length <= NOTE_MAX) return clean
  const cut = clean.slice(0, NOTE_MAX - 1)
  const space = cut.lastIndexOf(' ')
  return `${(space > NOTE_MAX * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`
}

/** "Justin Nguyen" -> "JN"; one name -> one letter; empty -> "?". */
export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  const first = parts[0][0] ?? ''
  const last = parts.length > 1 ? parts[parts.length - 1][0] ?? '' : ''
  return (first + last).toUpperCase() || '?'
}

/**
 * The ONLY shape an under-18 viewer receives. Built from named fields, so nothing else on the input can cross.
 * `plan.channelHref` must be the viewer's own TEAM channel, never the plan channel.
 */
export function forMinorViewer(input: {
  plan: { id: string; eventName: string; eventDay: string; daysToGo: number; channelHref: string | null }
  team: { name: string; leadName: string }
  supervisorName: string | null
  dayRole: string | null
  tasks: { id: string; title: string; group: TaskGroupValue; dueDay: string | null; description: string | null }[]
}): PlanMinorDTO {
  const leadName = stripContactText(input.team.leadName).trim()
  const supervisorName = input.supervisorName ? stripContactText(input.supervisorName).trim() : ''
  const dayRole = input.dayRole ? stripContactText(input.dayRole).trim() : ''
  return {
    kind: 'minor',
    planId: input.plan.id,
    eventName: input.plan.eventName,
    eventDay: input.plan.eventDay,
    daysToGo: input.plan.daysToGo,
    teamName: input.team.name,
    teamLead: { name: leadName, initials: initialsOf(leadName) },
    supervisor: supervisorName ? { name: supervisorName } : null,
    dayRole: dayRole || null,
    tasks: input.tasks.map((t) => ({
      id: t.id,
      title: stripContactText(t.title),
      group: t.group,
      dueDay: t.dueDay,
      note: minorNote(t.description),
    })),
    channelHref: input.plan.channelHref,
  }
}

/** A copy of the row without its `email` and `phone` fields. */
export function stripContact<T extends Record<string, unknown>>(row: T): Omit<T, 'email' | 'phone'> {
  const { email: _email, phone: _phone, ...rest } = row
  return rest as Omit<T, 'email' | 'phone'>
}

// ---------------------------------------------------------------------------
// Under-18s and "waiting on" (QA 2026-12-10)
// ---------------------------------------------------------------------------

export const MINOR_BLOCKER_OTHER_TEAM =
  'This task belongs to someone under 18, so it can wait only on a task from their own team.'
export const MINOR_BLOCKER_PERSON =
  'This task belongs to someone under 18, so it can wait only on someone in their own team.'
export const MINOR_BLOCKER_MOVE =
  'This task waits on something outside the team. Clear what it waits on first, then change it.'
export const YOUR_TEAM_LEAD = 'your team lead'

/**
 * May a task owned by an under-18 wait on this? Only on a task of the same team, or a person in that team
 * (its lead, its members, or the plan's safeguarding lead). Adults' tasks: anything on the plan (null).
 * `blockerTeamId` is the team of the task it waits on (null = a task with no team); leave it out when the
 * task does not wait on a task.
 */
export function checkMinorBlocker(input: {
  ownerIsMinor: boolean
  taskTeamId: string | null
  blockerTeamId?: string | null
  waitingOnUserId?: string | null
  teamPeopleIds: readonly string[]
}): string | null {
  if (!input.ownerIsMinor) return null
  if (input.blockerTeamId !== undefined && (!input.taskTeamId || input.blockerTeamId !== input.taskTeamId)) {
    return MINOR_BLOCKER_OTHER_TEAM
  }
  if (input.waitingOnUserId && !input.teamPeopleIds.includes(input.waitingOnUserId)) return MINOR_BLOCKER_PERSON
  return null
}

/**
 * The "waiting on" text an under-18 may see on their own task. When it waits on another team's task (or a
 * task that is gone) or on someone outside their team, they see their team lead's name, never the other
 * team's task title. Anything else: the stored text with contacts stripped. Null when there is no text.
 */
export function minorWaitingText(input: {
  waitingOn: string | null
  taskTeamId: string | null
  /** Set when the task waits on a task: that task's team (null = no team, or the task is gone). */
  blocker?: { teamId: string | null } | null
  waitingOnUserId?: string | null
  teamPeopleIds: readonly string[]
  leadName: string | null
}): string | null {
  const otherTask = input.blocker !== undefined && (!input.blocker || !input.taskTeamId || input.blocker.teamId !== input.taskTeamId)
  const otherPerson = !!input.waitingOnUserId && !input.teamPeopleIds.includes(input.waitingOnUserId)
  if (otherTask || otherPerson) {
    const lead = input.leadName ? stripContactText(input.leadName).trim() : ''
    return lead || YOUR_TEAM_LEAD
  }
  if (!input.waitingOn) return null
  return stripContactText(input.waitingOn)
}

/** Should this person be offered in a team's "Add member" list? Under-18s only where they may join. */
export function offerAsMember(
  person: { isMinor: boolean },
  team: { adultsOnly: boolean },
  safeguardingLeadId: string | null | undefined
): boolean {
  if (!person.isMinor) return true
  return !team.adultsOnly && !!safeguardingLeadId
}

/**
 * The open tasks offered in "Task it waits on" for `task`: for an under-18's task only tasks of the same
 * team; otherwise every other open task. Generic so the UI can pass its PlanTaskDTO rows.
 */
export function blockerTaskOptions<T extends { id: string; teamId: string | null; group: string }>(
  tasks: readonly T[],
  task: { id: string; teamId: string | null },
  ownerIsMinor: boolean
): T[] {
  return tasks.filter(
    (t) => t.group !== 'DONE' && t.id !== task.id && (!ownerIsMinor || (!!task.teamId && t.teamId === task.teamId))
  )
}
