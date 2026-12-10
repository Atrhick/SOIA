/**
 * Event plans: the shared contract between the loaders (server.ts), the actions
 * (src/lib/actions/event-plans.ts), the safeguarding rules (safeguarding.ts) and the screens
 * (src/components/event-plans/*). Spec: docs/conference-planning/SPEC.md.
 *
 * Every date sent to the browser is a yyyy-mm-dd "day key" (tasks store midnight UTC of the day)
 * or an ISO string. No Date objects, no emails or phones for an under-18 viewer.
 */

import type { ReactNode } from 'react'

export type PlanKindValue = 'CONFERENCE' | 'MEETING' | 'BLANK'
export type TeamStatusValue = 'ON_TRACK' | 'AT_RISK' | 'BEHIND'
export type TaskGroupValue = 'TODO' | 'DOING' | 'DONE'

/** What the viewer is on this plan. Admin wins over everything else. */
export type PlanViewerRole =
  | 'ADMIN'
  | 'EVENT_LEAD'
  | 'SAFEGUARDING_LEAD'
  | 'TEAM_LEAD'
  | 'MEMBER'
  | 'MINOR'

export type PlanViewer = {
  userId: string
  isAdmin: boolean
  isMinor: boolean
  /** ADMIN | COACH | AMBASSADOR: the current view, used for links (/admin/plans, /coach/plans...). */
  roleView: 'ADMIN' | 'COACH' | 'AMBASSADOR'
  isImpersonating: boolean
}

export type PersonRef = { id: string; name: string; initials: string }

export type PlanHeaderDTO = {
  planId: string
  eventId: string
  eventName: string
  kind: PlanKindValue
  eventDay: string // yyyy-mm-dd
  location: string | null
  daysToGo: number // negative once the event has passed
  eventLead: PersonRef
  safeguardingLead: PersonRef | null
  channelHref: string | null // the plan channel (ADULTS ONLY); null for a minor
  filesHref: string | null // null for a minor
  basePath: string // e.g. /admin/plans/<id>
  viewerRole: PlanViewerRole
  canEditPlan: boolean // admin or event lead
  timeZone?: string | null // EventPlan.timeZone; null/absent = America/Chicago (use planZone / headerZone)
}

export type PlanTaskDTO = {
  id: string
  title: string
  teamId: string | null
  teamName: string | null
  owner: PersonRef | null
  group: TaskGroupValue
  dueDay: string | null
  dueOffsetDays: number | null
  overdue: boolean
  waitingOn: string | null // the free-text note
  waitingSince: string | null // ISO
  waitingDays: number | null
  waitingOnTask: { id: string; title: string } | null
  waitingOnUser: PersonRef | null
  blocks: { id: string; title: string }[] // open tasks waiting on this one
  commentCount: number
  canEdit: boolean
}

export type PlanMilestoneDTO = {
  id: string
  name: string
  teamId: string | null
  teamName: string | null
  dueDay: string | null
  dueOffsetDays: number | null
  fixedKind: string | null
  done: boolean
  overdue: boolean
}

export type PlanMemberDTO = {
  userId: string
  person: PersonRef
  isLead: boolean
  isMinor: boolean
  roleLabel: string // "Lead", "Coach", "Ambassador · Under 18", ...
  // Only filled for admin / event lead / safeguarding lead / that team's lead:
  supervisor: PersonRef | null
  consentOnFile: boolean | null
  dayRole: string | null
}

export type PlanTeamDTO = {
  id: string
  name: string
  owns: string | null
  doesntOwn: string | null
  lead: PersonRef
  adultsOnly: boolean
  status: TeamStatusValue | null // set by the lead
  suggested: TeamStatusValue // from status.ts
  statusNote: string | null
  statusSetAt: string | null
  statusSetBy: PersonRef | null
  done: number
  total: number
  overdue: number
  nextMilestone: PlanMilestoneDTO | null
  members: PlanMemberDTO[]
  channelHref: string | null // this team's own channel, for people in it; null otherwise
  canEdit: boolean // admin, event lead or this team's lead
}

export type PlanDecisionDTO = {
  id: string
  decision: string
  teamName: string | null
  decidedBy: PersonRef
  decidedOn: string
}

export type TeamUpdateDTO = {
  teamId: string
  teamName: string
  lead: PersonRef
  status: TeamStatusValue | null
  suggested: TeamStatusValue
  done: string | null
  next: string | null
  needsHelp: string | null
  updated: boolean // updated for this check-in
}

export type CheckInDTO = {
  nextOn: string // yyyy-mm-dd
  time: string // "18:00"
  link: string | null
  updateBy: string // ISO: the day before at 21:00 in the plan zone
  updates: TeamUpdateDTO[]
  agenda: {
    overdue: PlanTaskDTO[]
    waiting: PlanTaskDTO[] // longest first
    needsDecision: { teamName: string; text: string }[]
  }
  waitingOnViewer: PlanTaskDTO[] // tasks others wait on the viewer for
  viewerWaitingOn: PlanTaskDTO[] // the viewer's tasks waiting on someone
  last: { heldOn: string; notes: string | null; postedAt: string | null } | null
}

/** Full plan for adults. */
export type PlanAdultDTO = {
  kind: 'adult'
  header: PlanHeaderDTO
  teams: PlanTeamDTO[]
  tasks: PlanTaskDTO[]
  milestones: PlanMilestoneDTO[]
  decisions: PlanDecisionDTO[]
  totals: { done: number; total: number; overdue: number; waiting: number; longestWaitDays: number }
  registered: { count: number; capacity: number | null } | null
  checkIn: CheckInDTO
  /** People who may be added to a team or own a task (adults first, minors flagged). */
  assignable: { id: string; name: string; isMinor: boolean }[]
}

/** What an under-18 member gets. Built by forMinorViewer(); nothing else crosses to them. */
export type PlanMinorDTO = {
  kind: 'minor'
  planId: string
  eventName: string
  eventDay: string
  daysToGo: number
  teamName: string
  teamLead: { name: string; initials: string }
  supervisor: { name: string } | null
  dayRole: string | null
  tasks: { id: string; title: string; group: TaskGroupValue; dueDay: string | null; note: string | null }[]
  channelHref: string | null // THEIR TEAM's channel, never the plan channel
  timeZone?: string | null
}

export type PlanForViewer = PlanAdultDTO | PlanMinorDTO

/** Template data (templates.ts). Offsets are days from the event day. */
export type TemplateTask = { title: string; offset: number }
export type TemplateTeam = {
  key: string
  name: string
  owns: string
  doesntOwn: string
  adultsOnly: boolean
  tasks: TemplateTask[]
}
export type TemplateMilestone = { name: string; offset: number; teamKey: string | null; fixedKind?: string }
export type PlanTemplate = {
  kind: PlanKindValue
  label: string
  blurb: string
  teams: TemplateTeam[]
  milestones: TemplateMilestone[]
}

/** The props every plan page passes to <PlanShell> (src/components/event-plans/plan-shell.tsx). */
export type PlanTab = 'overview' | 'check-in' | 'teams' | 'timeline' | 'people' | 'run-of-show' | 'budget' | 'files'
export type PlanShellProps = {
  header: PlanHeaderDTO
  current: PlanTab
  children: ReactNode
}

/** Result shape of every event-plan action. */
export type ActionResult<T = undefined> = { ok: true; data?: T } | { ok: false; error: string }

/** Input to createPlanFromEvent / createPlanRecords. */
export type CreatePlanInput = {
  eventId: string
  kind: PlanKindValue
  eventLeadId: string
  safeguardingLeadId: string | null
  teams: { key: string; include: boolean; leadId: string }[]
}
