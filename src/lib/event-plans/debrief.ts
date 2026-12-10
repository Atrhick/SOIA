// Event plans, Phase 3: the debrief (docs/conference-planning/SPEC.md P3-8, Debrief.dc.html).
// Pure rules only (no prisma, no session): goal status, lateness, the biggest budget differences, the default
// goal rows, who may do what, the lesson-to-task date and the funders' summary. Tested in debrief.test.ts.
// debrief-server.ts builds the page data; src/lib/actions/event-plan-debrief.ts applies the changes.
import { z } from 'zod'
import { dueFromOffset } from './dates'
import { formatMoney } from './budget'
import { stripContactText } from './safeguarding'
import type {
  DebriefDTO, DebriefGoalRow, DebriefLessonDTO, DebriefNumbersDTO, GoalStatus, PersonRef, PlanViewerRole,
} from './types'

// ============================================
// Words and limits
// ============================================

export const GOAL_STATUS_META: Record<GoalStatus, { word: string; shape: string; className: string }> = {
  MET: { word: 'Met', shape: '●', className: 'bg-[#F0FDF4] text-[#15803D]' },
  CLOSE: { word: 'Close', shape: '◆', className: 'bg-[#FFFBEB] text-[#B45309]' },
  SHORT: { word: 'Short', shape: '▲', className: 'bg-[#FEF2F2] text-[#B91C1C]' },
  NONE: { word: 'No number to compare', shape: '—', className: 'bg-gray-100 text-gray-700' },
}

export type LatenessValue = 'ON_TIME' | 'MINOR' | 'LATE' | 'OPEN'

export const LATENESS_META: Record<LatenessValue, { word: string; shape: string; className: string }> = {
  ON_TIME: { word: 'On time', shape: '●', className: 'bg-[#F0FDF4] text-[#15803D]' },
  MINOR: { word: 'Minor delay', shape: '◆', className: 'bg-[#FFFBEB] text-[#B45309]' },
  LATE: { word: 'Late', shape: '▲', className: 'bg-[#FEF2F2] text-[#B91C1C]' },
  OPEN: { word: 'Not done', shape: '○', className: 'bg-gray-100 text-gray-700' },
}

export const LESSON_KIND_LABEL: Record<DebriefLessonDTO['kind'], string> = {
  TASK_NOTE: 'Note on a task',
  NEW_TASK: 'New task',
  DECISION: 'Decision',
}

export const ANSWER_MAX = 1500
export const LESSON_MAX = 300
export const MAX_CUSTOM_GOALS = 8
export const AUTO_KINDS = ['REGISTERED', 'ATTENDED', 'MINORS', 'BUDGET'] as const
export type AutoKind = (typeof AUTO_KINDS)[number]

// ============================================
// Goals vs results
// ============================================

/**
 * The number in a goal or result cell: "150", "$1,200", "+$420", "−$6,500", "85%", "Break even" (0).
 * null when it isn't a number ("Every speaker stayed").
 */
export function parseGoalNumber(text: string | null | undefined): number | null {
  if (!text) return null
  const t = text.trim().toLowerCase()
  if (!t) return null
  if (t === 'break even' || t === 'breakeven' || t === 'break-even') return 0
  const clean = t.replace(/[−–]/g, '-').replace(/[$,%\s+]/g, '')
  if (!/^-?\d+(\.\d+)?$/.test(clean)) return null
  const n = Number(clean)
  return Number.isFinite(n) ? n : null
}

/**
 * ● Met (result at or above the goal), ◆ Close (no more than 10% below it), ▲ Short (below that),
 * NONE when either side isn't a number.
 */
export function goalStatus(goal: string | null | undefined, result: string | null | undefined): GoalStatus {
  const g = parseGoalNumber(goal)
  const r = parseGoalNumber(result)
  if (g === null || r === null) return 'NONE'
  if (r >= g) return 'MET'
  if (r >= g - Math.abs(g) * 0.1) return 'CLOSE'
  return 'SHORT'
}

/** The four rows every debrief starts with. Their results fill themselves; people type the goals. */
export function defaultGoals(capacity: number | null): DebriefGoalRow[] {
  return [
    { id: 'auto-registered', measure: 'Registered', goal: capacity ? String(capacity) : '', result: '', note: 'From the event sign-up', auto: 'REGISTERED' },
    { id: 'auto-attended', measure: 'Attended', goal: '', result: '', note: 'Checked in on the day', auto: 'ATTENDED' },
    { id: 'auto-minors', measure: 'Under-18 attendance', goal: '', result: '', note: null, auto: 'MINORS' },
    { id: 'auto-budget', measure: 'Budget balance', goal: 'Break even', result: '', note: 'See budget below', auto: 'BUDGET' },
  ]
}

/** An automatic row's result from the numbers ('' when the viewer can't see the budget). */
export function autoResult(auto: AutoKind, numbers: DebriefNumbersDTO): string {
  if (auto === 'REGISTERED') return String(numbers.registered)
  if (auto === 'ATTENDED') return String(numbers.attended)
  if (auto === 'MINORS') return String(numbers.minorsAttended)
  if (numbers.actualIncomeCents === null || numbers.actualCostCents === null) return ''
  return formatMoney(numbers.actualIncomeCents - numbers.actualCostCents, { sign: true })
}

/** Stored rows (any order, possibly old) -> the four automatic rows first, results filled, statuses set. */
export function goalsWithResults(stored: DebriefGoalRow[], numbers: DebriefNumbersDTO, capacity: number | null): (DebriefGoalRow & { status: GoalStatus })[] {
  const defaults = defaultGoals(capacity)
  const autos = defaults.map((d) => {
    const saved = stored.find((s) => s.auto === d.auto)
    const row = saved ? { ...saved, id: d.id, measure: d.measure, auto: d.auto } : d
    return { ...row, result: autoResult(d.auto as AutoKind, numbers) }
  })
  const custom = stored.filter((s) => !s.auto).slice(0, MAX_CUSTOM_GOALS)
  return [...autos, ...custom].map((g) => ({ ...g, status: goalStatus(g.goal, g.result) }))
}

const goalText = (max: number) => z.string().trim().max(max, `Keep it under ${max} characters`)

export const GoalRowSchema = z.object({
  id: z.string().trim().min(1).max(40),
  measure: goalText(80).min(1, 'Name what you measured'),
  goal: goalText(60),
  result: goalText(60),
  note: goalText(200).nullable(),
  auto: z.enum(AUTO_KINDS).nullable(),
})

export const GoalRowsSchema = z.array(GoalRowSchema).max(AUTO_KINDS.length + MAX_CUSTOM_GOALS, `Up to ${MAX_CUSTOM_GOALS} rows of your own`)

/** PlanDebrief.goals as stored (Json) -> rows; anything that doesn't fit is dropped, never thrown. */
export function readGoals(json: unknown): DebriefGoalRow[] {
  if (!Array.isArray(json)) return []
  const out: DebriefGoalRow[] = []
  for (const r of json) {
    const p = GoalRowSchema.safeParse(r)
    if (p.success) out.push(p.data)
  }
  return out
}

/** The numbers frozen by "Close the debrief". */
export const SnapshotSchema = z.object({
  registered: z.number().int(),
  attended: z.number().int(),
  minorsAttended: z.number().int(),
  plannedCostCents: z.number().int(),
  actualCostCents: z.number().int(),
  plannedIncomeCents: z.number().int(),
  actualIncomeCents: z.number().int(),
})
export type DebriefSnapshot = z.infer<typeof SnapshotSchema>

export function readSnapshot(json: unknown): DebriefSnapshot | null {
  const p = SnapshotSchema.safeParse(json)
  return p.success ? p.data : null
}

// ============================================
// Timeline & logistics
// ============================================

const DAY_MS = 86_400_000
const keyMs = (k: string) => Date.UTC(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1, Number(k.slice(8, 10)))

/** ● On time (done by the due day), ◆ 1–3 days late, ▲ more than 3 days late; OPEN when not done. */
export function latenessStatus(dueDay: string, doneDay: string | null): { status: LatenessValue; lateDays: number | null } {
  if (!doneDay) return { status: 'OPEN', lateDays: null }
  const late = Math.round((keyMs(doneDay) - keyMs(dueDay)) / DAY_MS)
  if (late <= 0) return { status: 'ON_TIME', lateDays: 0 }
  return { status: late <= 3 ? 'MINOR' : 'LATE', lateDays: late }
}

export function latenessWords(status: LatenessValue, lateDays: number | null): string {
  if (status === 'ON_TIME') return 'On time'
  if (status === 'OPEN') return 'Not done'
  return `${lateDays} ${lateDays === 1 ? 'day' : 'days'} late`
}

// ============================================
// Budget
// ============================================

export type DebriefBudgetLine = {
  id: string
  kind: 'COST' | 'INCOME'
  name: string
  note: string | null
  plannedCents: number
  actualCents: number
  isContingency: boolean
}

/** The lines with the largest absolute difference between planned and actual (none that match the plan). */
export function biggestDifferences<T extends { name: string; plannedCents: number; actualCents: number }>(lines: T[], n = 4): T[] {
  return lines
    .filter((l) => l.actualCents !== l.plannedCents)
    .sort((a, b) => {
      const d = Math.abs(b.actualCents - b.plannedCents) - Math.abs(a.actualCents - a.plannedCents)
      return d !== 0 ? d : a.name.localeCompare(b.name)
    })
    .slice(0, n)
}

// ============================================
// Who may do what (adults only: an under-18 never gets the debrief)
// ============================================

/** Any adult on the plan sees the debrief tab. Under-18s don't (Phase 3, Q5). */
export function canSeeDebrief(role: PlanViewerRole | null, viewerIsMinor: boolean): boolean {
  return role !== null && role !== 'MINOR' && !viewerIsMinor
}

/** Facilitator and meeting date: admin or event lead. */
export function canSetDebriefDetails(role: PlanViewerRole): boolean {
  return role === 'ADMIN' || role === 'EVENT_LEAD'
}

/** Plan-level debrief edits (goals, asking teams, reminders, every lesson): admin, event lead, the facilitator. */
export function canEditDebrief(input: { role: PlanViewerRole; viewerId: string; facilitatorId: string | null; closed: boolean }): boolean {
  if (input.closed || input.role === 'MINOR') return false
  if (input.role === 'ADMIN' || input.role === 'EVENT_LEAD') return true
  return input.facilitatorId !== null && input.facilitatorId === input.viewerId
}

/** Close: admin or event lead, once the event day has come, while it is open. Reopen: admins only. */
export function canCloseDebrief(input: { role: PlanViewerRole; isOpen: boolean; closed: boolean }): boolean {
  return (input.role === 'ADMIN' || input.role === 'EVENT_LEAD') && input.isOpen && !input.closed
}

export function canReopenDebrief(input: { role: PlanViewerRole; closed: boolean }): boolean {
  return input.role === 'ADMIN' && input.closed
}

/** A team's form: an adult lead or member of that team, from the event day on, until the debrief is closed. */
export function canAnswerTeamDebrief(input: {
  role: PlanViewerRole
  viewerId: string
  viewerIsMinor: boolean
  team: { leadId: string; memberIds: string[] }
  isOpen: boolean
  closed: boolean
}): boolean {
  if (input.role === 'MINOR' || input.viewerIsMinor) return false
  if (!input.isOpen || input.closed) return false
  return input.team.leadId === input.viewerId || input.team.memberIds.includes(input.viewerId)
}

/**
 * "Send {lead} a reminder": someone with debrief rights, after the teams were asked, while the lead hasn't
 * sent, at most once a day (plan days), never to themselves.
 */
export function canRemind(input: {
  canEdit: boolean
  viewerId: string
  leadId: string
  askedAt: string | null
  leadSent: boolean
  lastReminderDay: string | null
  todayKey: string
}): boolean {
  if (!input.canEdit || !input.askedAt || input.leadSent) return false
  if (input.viewerId === input.leadId) return false
  return input.lastReminderDay !== input.todayKey
}

/** Add a lesson: plan-level editors for any team (or none); a team lead for their own team. */
export function canAddLesson(input: { canEdit: boolean; viewerId: string; teamLeadId: string | null; closed: boolean }): boolean {
  if (input.closed) return false
  if (input.canEdit) return true
  return input.teamLeadId !== null && input.teamLeadId === input.viewerId
}

/** "1 day after" -> the due day of the task "Make it a task now" creates. */
export function lessonTaskDue(eventDay: string, offsetDays: number): string {
  return dueFromOffset(eventDay, offsetDays)
}

/**
 * Section 6 when the Save as template panel isn't shown (QA F6): an admin is told when they can save it;
 * everyone else that an admin can.
 */
export function saveTemplateNote(d: { viewerIsAdmin: boolean; canSaveTemplate: boolean }): string {
  return d.viewerIsAdmin && !d.canSaveTemplate
    ? 'You can save this plan as a template once the event is over.'
    : 'An admin can save this plan as a template.'
}

// ============================================
// Read-only while viewing as someone (same idea as src/components/event-plans/read-only.ts)
// ============================================

/** Every "may change" flag off; what is shown stays the same. canSaveTemplate stays: the panel shows, read-only. */
export function viewOnlyDebrief<D extends DebriefPageDTO>(d: D): D {
  return {
    ...d,
    canEditPlanLevel: false,
    canSetDetails: false,
    canClose: false,
    canReopen: false,
    canAsk: false,
    canAddLesson: false,
    mine: {},
    teams: d.teams.map((t) => ({ ...t, canAnswer: false, canRemind: false })),
    lessons: d.lessons.map((l) => ({ ...l, canEdit: false, canMakeTask: false, canLogDecision: false })),
  }
}

// ============================================
// The page's data (DebriefDTO from types.ts plus what this page needs; local, see BUILD-PHASE3 ground rules)
// ============================================

export type DebriefLessonRow = DebriefLessonDTO & { canMakeTask: boolean; canLogDecision: boolean }

export type DebriefPageDTO = Omit<DebriefDTO, 'lessons'> & {
  planId: string
  eventName: string
  eventDay: string
  eventLead: PersonRef
  today: string
  viewerId: string
  /** The viewer is an admin on this plan (section 6 says when they can save it as a template). */
  viewerIsAdmin: boolean
  /** Budget lines, only for people who see the full budget (seesFullBudget). */
  budget: { costs: DebriefBudgetLine[]; income: DebriefBudgetLine[]; biggest: DebriefBudgetLine[] } | null
  tasksClosed: number // archived = "closed as not needed"
  decisionsTotal: number
  lessons: DebriefLessonRow[]
  /** The viewer's own answer per team id they may answer for (drafts included). */
  mine: Record<string, TeamAnswer | null>
  /** Adults on the plan, for the facilitator picker. */
  adults: { id: string; name: string }[]
  /** Plan tasks by title, for a TASK_NOTE lesson. */
  taskTitles: { title: string; teamId: string | null }[]
  /** Teams the viewer may add lessons for (all for plan-level editors). */
  lessonTeams: { id: string; name: string; leadName: string }[]
  canSetDetails: boolean
  canReopen: boolean
  canAsk: boolean
  canAddLesson: boolean
  templatePreview: { teams: number; tasks: number; milestones: number; rosRows: number; whatIfs: number; lessons: number } | null
}

export type TeamAnswer = { wentWell: string | null; toChange: string | null; toKeep: string | null; numbersNote: string | null; submittedAt: string | null }

// ============================================
// The funders' print: goals, timeline summary, budget totals, lessons. No names, no team answers.
// ============================================

/** Emails, phones and links go first (so "ben@x.org" isn't half-replaced); then every full name, then every first name (whole word, any case), becomes "[name]". */
export function scrubPeople(text: string, names: string[]): string {
  const full = Array.from(new Set(names.map((n) => n.trim()).filter((n) => n.length > 1)))
  const firsts = Array.from(new Set(full.map((n) => n.split(/\s+/)[0]).filter((n) => n.length > 1)))
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  let out = stripContactText(text)
  for (const n of [...full.sort((a, b) => b.length - a.length), ...firsts.sort((a, b) => b.length - a.length)]) {
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${esc(n)}(?![\\p{L}\\p{N}])`, 'giu'), '[name]')
  }
  return out
}

export type FunderSummary = {
  eventName: string
  eventDay: string
  eventLeadName: string
  goals: { measure: string; goal: string; result: string; status: GoalStatus; note: string | null }[]
  timeline: { name: string; dueDay: string; doneDay: string | null; status: LatenessValue; lateDays: number | null }[]
  tasksDone: number
  tasksTotal: number
  totals: { plannedCostCents: number; actualCostCents: number; plannedIncomeCents: number; actualIncomeCents: number } | null
  lessons: { text: string; teamName: string | null }[]
  closed: boolean
}

/**
 * What the funders' print may hold (SPEC P3-8): it may leave the organization. Team answers, decisions,
 * budget lines and the facilitator are left out; free text has every plan person's and guest's name replaced
 * (`names`), and emails and phones removed. The event lead is named once, in the header.
 */
export function funderSummary(d: DebriefPageDTO, names: string[]): FunderSummary {
  const n = d.numbers
  const totals =
    n.plannedCostCents !== null && n.actualCostCents !== null && n.plannedIncomeCents !== null && n.actualIncomeCents !== null
      ? { plannedCostCents: n.plannedCostCents, actualCostCents: n.actualCostCents, plannedIncomeCents: n.plannedIncomeCents, actualIncomeCents: n.actualIncomeCents }
      : null
  const s = (t: string) => scrubPeople(t, names)
  return {
    eventName: d.eventName,
    eventDay: d.eventDay,
    eventLeadName: d.eventLead.name,
    goals: d.goals.map((g) => ({ measure: s(g.measure), goal: s(g.goal), result: s(g.result), status: g.status, note: g.note ? s(g.note) : null })),
    timeline: d.timeline.map((t) => ({ name: s(t.name), dueDay: t.dueDay, doneDay: t.doneDay, status: t.status, lateDays: t.lateDays })),
    tasksDone: d.tasksDone,
    tasksTotal: d.tasksTotal,
    totals,
    lessons: d.lessons.map((l) => ({ text: s(l.text), teamName: l.teamName })),
    closed: d.closedAt !== null,
  }
}
