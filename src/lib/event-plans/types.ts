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
  // Phase 3 (optional, so older pages compile)
  guestAccess?: GuestAccess
  deskHref?: string | null // '/desk/<planId>' for FULL/DESK, else null
  coachEvent?: boolean // P3-14: the event belongs to a coach (Event.coachUserId set)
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
  /**
   * People who may be added to a team or own a task (adults first, minors flagged). `name` is the picker label
   * ("Mia Minor · Ambassador", for the option lists); `plainName` is just the name, for sentences ("Mia Minor is
   * under 18").
   */
  assignable: { id: string; name: string; plainName: string; isMinor: boolean }[]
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
  handlesGuests?: boolean // Phase 3: this team runs sign-ups and check-in (copied to PlanTeam.handlesGuests)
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
export type PlanTab = 'overview' | 'check-in' | 'teams' | 'timeline' | 'people' | 'guests' | 'run-of-show' | 'budget' | 'debrief' | 'files'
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
  savedTemplateId?: string | null // Phase 3: build from a PlanSavedTemplate instead of PLAN_TEMPLATES
}

// ---------- Phase 3 (docs/conference-planning/SPEC.md P3, BUILD-PHASE3.md contract) ----------
// PlanTab above gained 'guests' and 'debrief'; PlanHeaderDTO gained guestAccess / deskHref;
// TemplateTeam gained handlesGuests; CreatePlanInput gained savedTemplateId.

export type GuestStatusValue = 'REGISTERED' | 'WAITLISTED' | 'CANCELLED'
export type GuestConsentValue = 'NOT_NEEDED' | 'PENDING' | 'MISSING' | 'CONFIRMED' | 'DECLINED' | 'EXPIRED'
export type GuestSourceValue = 'SIGNUP' | 'ADDED' | 'UPLOAD' | 'WALK_UP'
export type GuestAccess = 'FULL' | 'DESK' | 'COUNTS' | 'NONE'

export type GuestCountsDTO = {
  capacity: number | null
  registered: number // REGISTERED (incl. under-18s waiting for consent)
  waitlisted: number
  adults: number // REGISTERED adults
  minors: number // REGISTERED under-18s
  consentConfirmed: number // REGISTERED under-18s with CONFIRMED
  consentPending: number // REGISTERED under-18s whose parent was asked and hasn't answered (PENDING): waiting for parent
  consentMissing: number // REGISTERED under-18s with no request yet (MISSING, DECLINED, EXPIRED): missing
  checkedIn: number
  minorsCheckedIn: number
  adultsOnDuty: number
  ratioOk: boolean // adultsOnDuty >= ceil(minors / 10)
  priceNote: string | null
  signupOpen: boolean
}

export type GuestRowDTO = {
  id: string
  firstName: string
  lastName: string
  isMinor: boolean
  status: GuestStatusValue
  consent: GuestConsentValue
  source: GuestSourceValue
  signedUpOn: string // yyyy-mm-dd
  waitlistPosition: number | null
  email: string | null // FULL only
  phone: string | null // FULL only
  parentName: string | null // FULL + DESK
  parentEmail: string | null // FULL only
  parentPhone: string | null // FULL only (DESK gets it only in DeskGuest)
  pickupName: string | null // FULL + DESK
  photoConsent: boolean | null
  needs: string | null // FULL raw; DESK stripContactText
  checkedInAt: string | null // ISO
  checkedInByName: string | null
  checkedOutAt: string | null
  cantEmailParent: boolean // parent address is suppressed
}

export type SignupSettingsDTO = {
  open: boolean
  slug: string | null
  publicUrl: string | null
  capacity: number | null
  closesOn: string | null
  intro: string | null
  priceNote: string | null
  minorsWelcome: boolean
  approval: SignupApprovalValue // P3-14: a coach's page waits for an admin's OK
}

export type GuestListDTO = {
  access: GuestAccess
  counts: GuestCountsDTO
  guests: GuestRowDTO[] // [] for COUNTS
  signup: SignupSettingsDTO | null // admin + event lead only
  canAdd: boolean
  canUpload: boolean
  canErase: boolean
  canExport: boolean
  deskHref: string | null
}

export type PublicEventDTO = {
  slug: string
  eventName: string
  whenText: string // "Sat 24 Apr 2027 · 8:30 am CT"
  location: string | null
  intro: string | null
  priceNote: string | null
  placesLeft: number | null // null = no limit or 20+ left
  full: boolean
  open: boolean
  minorsWelcome: boolean
  comingSoon: boolean // P3-14: open but waiting for an admin's approval: "Coming soon", no form
}

export type CsvGuestRow = {
  line: number
  firstName: string
  lastName: string
  email: string | null
  phone: string | null
  isMinor: boolean
  parentName: string | null
  parentEmail: string | null
  parentPhone: string | null
  needs: string | null
  error: string | null
  duplicate: boolean
}
export type CsvImportPreview = { rows: CsvGuestRow[]; ok: number; errors: number; duplicates: number; toWaitlist: number }

// ---- Check-in desk
export type DeskGuest = {
  id: string
  firstName: string
  lastName: string
  isMinor: boolean
  status: GuestStatusValue
  consent: GuestConsentValue
  pickupName: string | null
  parentPhone: string | null // under-18s only
  photoConsent: boolean | null
  needs: string | null // stripped
  checkedInAt: string | null
  checkedInByName: string | null
  checkedInOpId: string | null
  checkedOutAt: string | null
}
export type DeskJob = { id: string; day: string; startTime: string; minutes: number; title: string; place: string | null }
export type DeskSnapshot = {
  planId: string
  eventName: string
  eventDay: string
  timeZone: string
  viewer: { id: string; firstName: string; access: 'FULL' | 'DESK' }
  safeguardingLead: { name: string } | null
  guestTeamLead: { name: string } | null
  eventLead: { name: string }
  supervises: { firstName: string }[]
  myJobs: DeskJob[]
  guests: DeskGuest[]
  counts: { registered: number; checkedIn: number }
  cursor: number // EventPlan.guestSeq
  generatedAt: string
  purgeAfter: string // yyyy-mm-dd
  planChannelHref: string | null
  /** P3-7a: server-ordered wipe. When true the device deletes its store and queue first; guests/myJobs are []. */
  purge: boolean
}
export type DeskOpKind = 'CHECK_IN' | 'UNDO_CHECK_IN' | 'CHECK_OUT' | 'WALK_UP'
export type DeskOp = {
  opId: string // uuid made on the device
  kind: DeskOpKind
  guestId: string // WALK_UP: the uuid the device gave the new guest
  at: string // device time, ISO
  undoOfOpId?: string
  walkUp?: {
    firstName: string
    lastName: string
    isMinor: boolean
    email?: string | null
    parentName?: string | null
    parentEmail?: string | null
    parentPhone?: string | null
  }
}
export type DeskOpOutcome = 'APPLIED' | 'ALREADY' | 'REFUSED_CONSENT' | 'REFUSED_STATUS' | 'NOT_FOUND' | 'UNDO_STALE'
export type DeskSyncRequest = { deviceId: string; cursor: number | null; ops: DeskOp[] }
export type DeskSyncResponse = {
  results: { opId: string; outcome: DeskOpOutcome; message: string | null; guest: DeskGuest | null }[]
  changes: DeskGuest[] // guests changed since cursor (other desks, staff edits)
  removedIds: string[] // erased guests
  cursor: number
  counts: { registered: number; checkedIn: number }
  serverTime: string
  /** P3-7a: server-ordered wipe. When true: changes [] and no guest data; the device wipes before anything else. */
  purge: boolean
}

// ---- Debrief
export type GoalStatus = 'MET' | 'CLOSE' | 'SHORT' | 'NONE'
export type DebriefGoalRow = {
  id: string
  measure: string
  goal: string
  result: string
  note: string | null
  auto: 'REGISTERED' | 'ATTENDED' | 'MINORS' | 'BUDGET' | null
}
export type TeamDebriefAnswerDTO = {
  userId: string
  name: string
  isLead: boolean
  wentWell: string | null
  toChange: string | null
  toKeep: string | null
  numbersNote: string | null
  submittedAt: string | null
}
export type TeamDebriefDTO = {
  teamId: string
  teamName: string
  lead: PersonRef
  state: 'IN' | 'WAITING'
  leadAnswer: TeamDebriefAnswerDTO | null
  others: TeamDebriefAnswerDTO[]
  lastReminderAt: string | null
  canAnswer: boolean // the viewer may fill in this team's form
  canRemind: boolean
}
export type DebriefLessonKindValue = 'TASK_NOTE' | 'NEW_TASK' | 'DECISION'
export type DebriefLessonDTO = {
  id: string
  text: string
  kind: DebriefLessonKindValue
  teamId: string | null
  teamName: string | null
  taskTitle: string | null
  offsetDays: number | null
  includeInTemplate: boolean
  taskId: string | null
  decisionId: string | null
  canEdit: boolean
}
export type DebriefNumbersDTO = {
  registered: number
  attended: number
  minorsAttended: number
  plannedCostCents: number | null // null when the viewer can't see the full budget
  actualCostCents: number | null
  plannedIncomeCents: number | null
  actualIncomeCents: number | null
  frozen: boolean
}
export type DebriefDTO = {
  isOpen: boolean // today >= event day
  opensOn: string
  meetingDay: string | null // the DEBRIEF milestone's due day
  heldOn: string | null
  heldAt: string | null
  facilitator: PersonRef | null
  goals: (DebriefGoalRow & { status: GoalStatus })[]
  numbers: DebriefNumbersDTO
  decisions: { id: string; decision: string; decidedOn: string; decidedBy: string }[]
  timeline: { name: string; dueDay: string; doneDay: string | null; lateDays: number | null; status: 'ON_TIME' | 'MINOR' | 'LATE' | 'OPEN' }[]
  tasksDone: number
  tasksTotal: number
  teams: TeamDebriefDTO[]
  lessons: DebriefLessonDTO[]
  askedAt: string | null
  closedAt: string | null
  canEditPlanLevel: boolean
  canClose: boolean
  canSaveTemplate: boolean // admin && event day passed
  savedTemplate: { id: string; name: string } | null
}

// ---- Saved templates
export type SavedTemplateData = {
  v: 1
  kind: PlanKindValue
  teams: {
    key: string
    name: string
    owns: string | null
    doesntOwn: string | null
    adultsOnly: boolean
    handlesGuests: boolean
    tasks: { title: string; offset: number; description: string | null; note: string | null }[]
  }[]
  milestones: TemplateMilestone[]
  runOfShow: {
    dayOffset: number
    startTime: string
    minutes: number
    title: string
    place: string | null
    notes: string | null
    audiences: string[]
    ownerTeamKey: string | null
  }[]
  whatIfs: { situation: string; response: string; deciderTeamKey: string | null; decider: 'TEAM_LEAD' | 'EVENT_LEAD' | 'SAFEGUARDING_LEAD' }[]
  budgetLines: { kind: 'COST' | 'INCOME'; name: string; teamKey: string | null; isContingency: boolean; plannedCents: number | null }[]
}
export type SavedTemplateReport = { goals: DebriefGoalRow[]; lessons: string[] }
export type SavedTemplateOption = {
  id: string
  name: string
  kind: PlanKindValue
  fromEventName: string
  fromEventDay: string
  savedOn: string
  teams: { key: string; name: string; owns: string; doesntOwn: string; tasks: number; adultsOnly: boolean }[]
  teamCount: number
  taskCount: number
  milestoneCount: number
}

// ---- P3-14: coaches create and run events
/** NOT_NEEDED: an organization event. WAITING / APPROVED: a coach's event (signupApprovedAt null / set). */
export type SignupApprovalValue = 'NOT_NEEDED' | 'WAITING' | 'APPROVED'

/** createCoachEvent / updateCoachEvent input. startDate/endDate as the events form sends them (datetime-local). */
export type CoachEventInput = {
  name: string
  description: string | null
  location: string | null
  startDate: string
  endDate: string | null
  programId: string | null // one of the coach's own programs
}

/** A person a coach (or an admin) may pick as a plan's safeguarding lead. */
export type SafeguardingLeadOption = { id: string; name: string; isAdmin: boolean; approved: boolean }

/** One row of the admin "Coach events" oversight list. */
export type CoachEventRowDTO = {
  eventId: string
  eventName: string
  eventDay: string // yyyy-mm-dd
  coach: { id: string; name: string } // User id
  programName: string | null
  planId: string | null
  planArchived: boolean
  eventLead: { id: string; name: string } | null
  safeguardingLead: { id: string; name: string; approved: boolean } | null
  signupOpen: boolean
  signupApproval: SignupApprovalValue
  guestsRegistered: number
}
