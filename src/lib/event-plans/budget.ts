/**
 * Event plans, Phase 2: the Budget tab's pure rules (Budget.dc.html, FIXES.md "Money").
 * No server code, so the screens can import it too. Every amount is whole cents (Int).
 *
 * - totals and balance (balance = expected income - planned costs, contingency included);
 * - a cost line's status: On plan / At risk / Waiting for OK / Over plan;
 * - an income line's type and status;
 * - whether a change to "committed" needs the approver's OK;
 * - who the approver is (set on the plan, else the Budget team's lead, else the event lead; adults only);
 * - who may edit what;
 * - who sees which lines (leads see the whole budget; other adults see the totals and their own team's costs).
 */
import type { PlanViewerRole } from './types'

/** $10,000,000 in cents: the most any one amount may be. */
export const MAX_CENTS = 1_000_000_000

const usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0, minimumFractionDigits: 0 })
const usd2 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2, minimumFractionDigits: 2 })

/** 150000 -> "$1,500"; 150050 -> "$1,500.50"; -650000 -> "−$6,500" (a real minus sign); `sign` adds "+" to positives. */
export function formatMoney(cents: number, opts: { sign?: boolean } = {}): string {
  const abs = Math.abs(Math.round(cents))
  const body = abs % 100 === 0 ? usd0.format(abs / 100) : usd2.format(abs / 100)
  if (cents < 0) return `−${body}`
  if (opts.sign && cents > 0) return `+${body}`
  return body
}

/** What someone typed ("1,500", "$1500.5", "1500.50") -> cents, or null if it isn't a usable amount. */
export function parseMoney(text: string): number | null {
  const clean = text.replace(/[$,\s]/g, '')
  if (clean === '') return 0
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null
  const [whole, frac = ''] = clean.split('.')
  const cents = Number(whole) * 100 + Number((frac + '00').slice(0, 2))
  if (!Number.isSafeInteger(cents) || cents > MAX_CENTS) return null
  return cents
}

/** Cents -> the text to put back in an input ("1500" or "1500.50"). */
export function centsToInput(cents: number): string {
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2)
}

/** Whole percent of `whole`, 0 when there's no whole. */
export function pct(part: number, whole: number): number {
  if (whole <= 0) return 0
  return Math.round((part / whole) * 100)
}

// ============================================
// Cost lines
// ============================================

export type CostLineStatus = 'ON_PLAN' | 'AT_RISK' | 'WAITING' | 'OVER_PLAN'

export const COST_STATUS_META: Record<CostLineStatus, { word: string; shape: string; className: string }> = {
  ON_PLAN: { word: 'On plan', shape: '●', className: 'text-[#15803D] bg-[#F0FDF4]' },
  AT_RISK: { word: 'At risk', shape: '◆', className: 'text-[#B45309] bg-[#FFFBEB]' },
  WAITING: { word: 'Waiting for OK', shape: '◆', className: 'text-[#6D28D9] bg-[#F5F3FF]' },
  OVER_PLAN: { word: 'Over plan', shape: '▲', className: 'text-[#B91C1C] bg-[#FEF2F2]' },
}

export type CostStatusInput = {
  plannedCents: number
  committedCents: number
  isContingency?: boolean
  /** A committed figure waiting for the approver's OK. Not committed yet: it never makes a line Over plan. */
  pendingCommittedCents?: number | null
  /** An overdue task on the line's team (used only while nothing is committed yet). */
  overdueTaskTitle?: string | null
}

/**
 * - ▲ Over plan: committed is above planned; `overByCents` is how far.
 * - ◆ Waiting for OK: committed is within the plan but a pending request asks to go above it; `overByCents` is
 *   how far the request would go (the "+$500 asked"). Not counted as over plan until it's approved.
 * - ◆ At risk: committed is above 90% of planned but not yet all of it (little room left for what's still
 *   to buy), or nothing is committed yet while a task on the line's team is overdue.
 * - ● On plan: everything else. A line committed at exactly its plan is On plan (fully booked, no overrun).
 * The contingency line is never At risk for an overdue task.
 */
export function costLineStatus(line: CostStatusInput): { status: CostLineStatus; overByCents: number; reason: string | null } {
  const committed = line.committedCents
  if (committed > line.plannedCents) {
    return { status: 'OVER_PLAN', overByCents: committed - line.plannedCents, reason: null }
  }
  const asked = line.pendingCommittedCents ?? 0
  if (asked > line.plannedCents) {
    return { status: 'WAITING', overByCents: asked - line.plannedCents, reason: null }
  }
  if (line.plannedCents > 0 && committed < line.plannedCents && committed * 10 > line.plannedCents * 9) {
    return { status: 'AT_RISK', overByCents: 0, reason: 'Over 90% committed' }
  }
  if (committed === 0 && !line.isContingency && line.overdueTaskTitle) {
    return { status: 'AT_RISK', overByCents: 0, reason: `Nothing committed yet · "${line.overdueTaskTitle}" is overdue` }
  }
  return { status: 'ON_PLAN', overByCents: 0, reason: null }
}

/** The words in a cost line's status pill: "Over plan +$200", "Waiting for OK · +$500 asked", "On plan". */
export function costStatusWords(status: CostLineStatus, overByCents: number): string {
  const word = COST_STATUS_META[status].word
  if (status === 'OVER_PLAN') return `${word} ${formatMoney(overByCents, { sign: true })}`
  if (status === 'WAITING') return `${word} · ${formatMoney(overByCents, { sign: true })} asked`
  return word
}

/** Cost lines by status, for the total row: only lines really committed over plan count as "over plan". */
export function statusCounts(lines: { status: CostLineStatus }[]): { over: number; atRisk: number; waiting: number } {
  return {
    over: lines.filter((l) => l.status === 'OVER_PLAN').length,
    atRisk: lines.filter((l) => l.status === 'AT_RISK').length,
    waiting: lines.filter((l) => l.status === 'WAITING').length,
  }
}

const MONTH_INDEX: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
}
const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/**
 * Adds the weekday to bare dates in a typed note: "Rest due 31 Jan" -> "Rest due Sun 31 Jan". The year is the
 * one that puts the date nearest `todayKey` (yyyy-mm-dd). Dates that already have a weekday, or carry a year,
 * are left alone.
 */
export function withWeekdays(text: string, todayKey: string): string {
  const [ty, tm, td] = todayKey.split('-').map(Number)
  if (!ty || !tm || !td) return text
  const today = Date.UTC(ty, tm - 1, td)
  return text.replace(
    /(^|[^A-Za-z0-9])(?:(Sun|Mon|Tue|Wed|Thu|Fri|Sat)[a-z]*,?\s+)?(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)(?![a-z])(\s+\d{4})?/g,
    (whole, lead: string, wd: string | undefined, day: string, mon: string, year: string | undefined) => {
      if (wd || year) return whole
      const m = MONTH_INDEX[mon.toLowerCase()]
      const d = Number(day)
      let best: number | null = null
      for (const y of [ty - 1, ty, ty + 1]) {
        const t = Date.UTC(y, m, d)
        if (new Date(t).getUTCDate() !== d) continue // 30 Feb and the like
        if (best === null || Math.abs(t - today) < Math.abs(best - today)) best = t
      }
      if (best === null) return whole
      return `${lead}${WEEKDAY_SHORT[new Date(best).getUTCDay()]} ${day} ${mon}`
    }
  )
}

/** "One-day conference", "Three-day meeting"; null when the length can't be worked out. */
export function eventLengthWords(kind: 'CONFERENCE' | 'MEETING' | 'BLANK', startDay: string, endDay: string | null): string {
  const noun = kind === 'CONFERENCE' ? 'conference' : kind === 'MEETING' ? 'meeting' : 'event'
  const days = endDay && endDay > startDay ? Math.round((Date.parse(endDay) - Date.parse(startDay)) / 86_400_000) + 1 : 1
  const words = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven']
  return `${words[days - 1] ?? String(days)}-day ${noun}`
}

// ============================================
// Income lines
// ============================================

export type IncomeType = 'SPONSOR' | 'TICKETS' | 'OTHER'
export type IncomeStatus = 'INVITED' | 'PLEDGED' | 'PART_RECEIVED' | 'RECEIVED' | 'NONE'

export const INCOME_STATUS_META: Record<IncomeStatus, { word: string; shape: string; className: string }> = {
  INVITED: { word: 'Invited', shape: '○', className: 'text-[#374151] bg-[#F3F4F6]' },
  PLEDGED: { word: 'Pledged', shape: '◐', className: 'text-[#B45309] bg-[#FFFBEB]' },
  PART_RECEIVED: { word: 'Part received', shape: '◐', className: 'text-[#0369A1] bg-[#F0F9FF]' },
  RECEIVED: { word: 'Received', shape: '●', className: 'text-[#15803D] bg-[#F0FDF4]' },
  NONE: { word: 'Nothing expected', shape: '○', className: 'text-[#374151] bg-[#F3F4F6]' },
}

/**
 * Sponsor: linked to a contact, or the line sits with a sponsors team. Tickets: the line sits with a
 * registration team, or its name says tickets / places. Anything else: other.
 */
export function incomeType(line: { contactId: string | null; name: string; teamName: string | null }): IncomeType {
  const team = (line.teamName ?? '').toLowerCase()
  if (line.contactId || team.startsWith('sponsor')) return 'SPONSOR'
  if (team.startsWith('registration') || /ticket|places?\b|registration/i.test(line.name)) return 'TICKETS'
  return 'OTHER'
}

/** ○ Invited (sponsor, nothing pledged) / ◐ Pledged / ◐ Part received / ● Received; non-sponsors at $0 = Nothing expected. */
export function incomeStatus(line: { plannedCents: number; receivedCents: number; type: IncomeType }): IncomeStatus {
  const { plannedCents: planned, receivedCents: received } = line
  if (received > 0 && received >= planned) return 'RECEIVED'
  if (received > 0) return 'PART_RECEIVED'
  if (planned > 0) return 'PLEDGED'
  return line.type === 'SPONSOR' ? 'INVITED' : 'NONE'
}

// ============================================
// Totals
// ============================================

export type MoneyLine = {
  kind: 'COST' | 'INCOME'
  plannedCents: number
  committedCents: number
  spentCents: number
  isContingency: boolean
}

export type BudgetTotals = {
  plannedCents: number // costs incl. contingency
  contingencyCents: number
  committedCents: number
  spentCents: number
  costLines: number
  incomeExpectedCents: number
  incomeReceivedCents: number
  /** Expected income minus planned costs. Negative = income is short of plan. */
  balanceCents: number
  /** Income received minus spent. */
  cashTodayCents: number
  committedPct: number
  spentPct: number
  receivedPct: number
  /** Contingency as a whole percent of all planned costs (10 for the sample: $3,000 of $30,000). */
  contingencyPct: number
}

export function budgetTotals(lines: MoneyLine[]): BudgetTotals {
  let planned = 0
  let contingency = 0
  let committed = 0
  let spent = 0
  let costLines = 0
  let expected = 0
  let received = 0
  for (const l of lines) {
    if (l.kind === 'COST') {
      planned += l.plannedCents
      committed += l.committedCents
      spent += l.spentCents
      costLines += 1
      if (l.isContingency) contingency += l.plannedCents
    } else {
      expected += l.plannedCents
      received += l.spentCents
    }
  }
  return {
    plannedCents: planned,
    contingencyCents: contingency,
    committedCents: committed,
    spentCents: spent,
    costLines,
    incomeExpectedCents: expected,
    incomeReceivedCents: received,
    balanceCents: expected - planned,
    cashTodayCents: received - spent,
    committedPct: pct(committed, planned),
    spentPct: pct(spent, planned),
    receivedPct: pct(received, expected),
    contingencyPct: pct(contingency, planned),
  }
}

/** The bar under a line's committed figure: widths in % of the bar (the plan mark sits at 80% unless committed runs past 125%). */
export function lineBar(line: { plannedCents: number; committedCents: number; spentCents: number }): {
  planAt: number
  committed: number
  spent: number
  over: number
} {
  const scale = Math.max(line.plannedCents / 0.8, line.committedCents, line.spentCents, 1)
  const w = (c: number) => Math.round((c / scale) * 1000) / 10
  const within = Math.min(line.committedCents, line.plannedCents)
  return {
    planAt: w(line.plannedCents),
    committed: w(within),
    spent: w(Math.min(line.spentCents, line.plannedCents)),
    over: w(Math.max(0, line.committedCents - line.plannedCents)),
  }
}

// ============================================
// Approval
// ============================================

/**
 * Does setting committed to `newCommittedCents` need the approver's OK? Only when it goes above the plan AND
 * above what's committed now (lowering is always fine), and the person changing it can't approve it themselves.
 */
export function needsApproval(input: {
  plannedCents: number
  currentCommittedCents: number
  newCommittedCents: number
  canApprove: boolean
}): boolean {
  if (input.canApprove) return false
  return input.newCommittedCents > input.plannedCents && input.newCommittedCents > input.currentCommittedCents
}

export type ApproverSource = 'SET' | 'BUDGET_LEAD' | 'EVENT_LEAD'

/** Is this the plan's Budget team? ("Budget", any case.) */
export function isBudgetTeam(name: string): boolean {
  return name.trim().toLowerCase() === 'budget'
}

/**
 * Who approves spending over a line: `budgetApproverId` if set and an adult, else the lead of a team named
 * "Budget" (if an adult), else the event lead. Never an under-18.
 */
export function resolveApprover(input: {
  budgetApproverId: string | null
  eventLeadId: string
  teams: { name: string; leadId: string }[]
  minorIds: Iterable<string>
}): { userId: string; source: ApproverSource } {
  const minors = new Set(input.minorIds)
  if (input.budgetApproverId && !minors.has(input.budgetApproverId)) return { userId: input.budgetApproverId, source: 'SET' }
  const budget = input.teams.find((t) => isBudgetTeam(t.name) && !minors.has(t.leadId))
  if (budget) return { userId: budget.leadId, source: 'BUDGET_LEAD' }
  return { userId: input.eventLeadId, source: 'EVENT_LEAD' }
}

/** "Approved +$500 over plan for Venue hire" */
export function approvalDecisionText(lineName: string, plannedCents: number, newCommittedCents: number): string {
  return `Approved ${formatMoney(Math.max(0, newCommittedCents - plannedCents), { sign: true })} over plan for ${lineName}`
}

// ============================================
// Who may do what
// ============================================

/** Admin, event lead and the approver edit any line (and add lines for any team). */
export function canEditAnyLine(role: PlanViewerRole, viewerId: string, approverId: string): boolean {
  if (role === 'MINOR') return false
  return role === 'ADMIN' || role === 'EVENT_LEAD' || viewerId === approverId
}

/**
 * What this viewer may change on one line:
 * - ALL: every field (admin, event lead, approver);
 * - AMOUNTS: committed, spent and the note (the line's owner, or the lead of the line's team), with raises
 *   above the plan going to the approver;
 * - NONE.
 */
export function lineEditScope(input: {
  role: PlanViewerRole
  viewerId: string
  approverId: string
  line: { ownerId: string | null; teamLeadId: string | null }
}): 'ALL' | 'AMOUNTS' | 'NONE' {
  if (input.role === 'MINOR') return 'NONE'
  if (canEditAnyLine(input.role, input.viewerId, input.approverId)) return 'ALL'
  if (input.line.ownerId === input.viewerId || input.line.teamLeadId === input.viewerId) return 'AMOUNTS'
  return 'NONE'
}

/** Teams this viewer may add lines for: all of them for full editors, else the teams they lead. */
export function teamsForNewLines<T extends { id: string; leadId: string }>(input: {
  role: PlanViewerRole
  viewerId: string
  approverId: string
  teams: T[]
}): T[] {
  if (input.role === 'MINOR') return []
  if (canEditAnyLine(input.role, input.viewerId, input.approverId)) return input.teams
  return input.teams.filter((t) => t.leadId === input.viewerId)
}

// ============================================
// Who sees which lines
// ============================================

/**
 * The whole budget, every cost and income line: admins, the event lead, the approver and every team lead.
 * Everyone else on the plan (other adults) sees the totals plus the lines `canSeeLine` lets through.
 */
export function seesFullBudget(input: {
  role: PlanViewerRole
  viewerId: string
  approverId: string
  teams: { leadId: string }[]
}): boolean {
  if (input.role === 'MINOR') return false
  if (input.role === 'ADMIN' || input.role === 'EVENT_LEAD' || input.role === 'TEAM_LEAD') return true
  if (input.viewerId === input.approverId) return true
  // A safeguarding lead who also leads a team is still a team lead.
  return input.teams.some((t) => t.leadId === input.viewerId)
}

/**
 * One line, for a viewer without the full budget: cost lines of a team they are on, and any line they own
 * (it's theirs to keep up to date). Income lines of other people, plan-wide lines and other teams' lines: no.
 */
export function canSeeLine(input: {
  full: boolean
  viewerId: string
  /** Teams the viewer is a member of (or leads). */
  myTeamIds: Iterable<string>
  line: { kind: 'COST' | 'INCOME'; teamId: string | null; ownerId: string | null }
}): boolean {
  if (input.full) return true
  if (input.line.ownerId && input.line.ownerId === input.viewerId) return true
  if (input.line.kind !== 'COST' || !input.line.teamId) return false
  return new Set(input.myTeamIds).has(input.line.teamId)
}

/** Teams the viewer is on (member or lead). */
export function myTeamIdsOf(viewerId: string, teams: { id: string; leadId: string; members: { userId: string }[] }[]): string[] {
  return teams.filter((t) => t.leadId === viewerId || t.members.some((m) => m.userId === viewerId)).map((t) => t.id)
}

/** The approver, or an admin, decides a pending request. */
export function canDecideRequest(role: PlanViewerRole, viewerId: string, approverId: string): boolean {
  return role === 'ADMIN' || (role !== 'MINOR' && viewerId === approverId)
}

/** Admin or event lead sets the approver. */
export function canSetApprover(role: PlanViewerRole): boolean {
  return role === 'ADMIN' || role === 'EVENT_LEAD'
}

// ============================================
// What the Budget tab gets (budget-server.ts builds it; adults only)
// ============================================

export type BudgetPersonRef = { id: string; name: string; initials: string }

export type BudgetRequestDTO = {
  id: string
  newCommittedCents: number
  overByCents: number // above the line's plan
  reason: string
  requestedBy: BudgetPersonRef
  requestedOn: string // ISO
  canDecide: boolean
}

export type BudgetLineDTO = {
  id: string
  kind: 'COST' | 'INCOME'
  name: string
  teamId: string | null
  teamName: string | null
  owner: BudgetPersonRef | null
  contactId: string | null
  contactLabel: string | null // organization or name, for income linked to a sponsor contact
  contactRole: string | null // "Gold sponsor"
  plannedCents: number
  committedCents: number
  spentCents: number
  isContingency: boolean
  note: string | null
  /** COST only. */
  status: CostLineStatus
  overByCents: number
  statusReason: string | null
  pending: BudgetRequestDTO | null
  /** The latest approved or declined request, for the status note ("approved by Lina, 2 Dec"). */
  lastDecision: { status: 'APPROVED' | 'DECLINED'; decidedBy: BudgetPersonRef | null; decidedOn: string | null; note: string | null } | null
  /** INCOME only. */
  incomeType: IncomeType
  incomeStatus: IncomeStatus
  editScope: 'ALL' | 'AMOUNTS' | 'NONE'
}

export type BudgetDTO = {
  planId: string
  /**
   * true: every line below. false: `costs` holds only the viewer's team's (and own) lines and `income` only
   * lines they own; `totals` and the counts still cover the whole plan.
   */
  fullView: boolean
  costs: BudgetLineDTO[] // contingency last
  income: BudgetLineDTO[]
  /** Whole plan, every line (also for a viewer who sees only some of them). */
  totals: BudgetTotals
  /** Expected income by type, for the income total's split; null when the viewer doesn't see the full budget. */
  incomeSplit: { sponsorsCents: number; ticketsCents: number; otherCents: number } | null
  overCount: number
  atRiskCount: number
  /** Cost lines whose only overrun is a request still waiting for the OK (not counted in overCount). */
  waitingCount: number
  pendingCount: number
  approver: BudgetPersonRef
  approverSource: ApproverSource
  canSetApprover: boolean
  canEditAny: boolean
  /** Teams the viewer may add lines for. */
  addTeams: { id: string; name: string }[]
  /** Adults on the plan: owners and approver choices. */
  adults: BudgetPersonRef[]
  /** Sponsor contacts on the plan, for linking income (PEOPLE's PlanContact rows). */
  sponsorContacts: { id: string; label: string }[]
  viewerId: string
  /** "One-day conference" from the event's start and end dates. */
  eventLength: string | null
}
