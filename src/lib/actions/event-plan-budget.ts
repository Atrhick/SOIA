'use server'

// Event plans, Phase 2: every change on the Budget tab (Budget.dc.html). Rules: src/lib/event-plans/budget.ts.
// Each action: the EVENT_PLANNING flag, the viewer (not viewing as someone, not under 18), plan access, Zod,
// the budget permissions, an audit row, revalidatePath. Amounts are whole cents, 0 to $10,000,000.
// Raising a line's committed figure above its plan without the right to approve it creates a PENDING
// PlanSpendRequest instead; the approver (or an admin) approves (applied + logged as a decision) or declines.

import { refuseIfPaused } from '@/lib/coach-path/paused'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { loadPeople } from '@/lib/tasks/server'
import { displayName, eventPlanningOn, loadPlanAccess, planToday, planViewerFromSession, type PlanAccess } from '@/lib/event-plans/server'
import { minorIdsAmong } from '@/lib/event-plans/safeguarding-server'
import {
  MAX_CENTS, approvalDecisionText, canDecideRequest, canEditAnyLine, canSeeLine, canSetApprover, lineEditScope, myTeamIdsOf, needsApproval,
  seesFullBudget, teamsForNewLines,
} from '@/lib/event-plans/budget'
import { notifySpendDecided, notifySpendRequested, planAdultsAndApprover } from '@/lib/event-plans/budget-server'
import type { ActionResult, PlanViewer } from '@/lib/event-plans/types'

// ============================================
// Shared (own copy of the helpers in event-plans.ts)
// ============================================

const id = z.string().min(1).max(64)
const cents = z
  .number({ error: 'Enter an amount' })
  .int('Use whole cents')
  .min(0, 'Amounts can’t be negative')
  .max(MAX_CENTS, 'Keep each amount at $10,000,000 or less')
const shortText = (max: number) => z.string().trim().max(max, `Keep it under ${max} characters`)

const NOT_FOUND = 'That plan is not available. Reload the page and try again.'
const LINE_GONE = 'That budget line is no longer there. Reload the page.'
const NO_RIGHTS = 'You can’t change this part of the budget.'

function fail(error: string): { ok: false; error: string } {
  return { ok: false, error }
}

function revalidate() {
  revalidatePath('/admin/plans', 'layout')
  revalidatePath('/coach/plans', 'layout')
  revalidatePath('/ambassador/plans', 'layout')
}

type Gate = { ok: true; viewer: PlanViewer } | { ok: false; error: string }

/** Flag on, signed in, not viewing as someone, an adult. */
async function gate(): Promise<Gate> {
  { const paused = await refuseIfPaused(); if (paused) return fail(paused) } // Pause (Release 3)
  if (!(await eventPlanningOn())) return fail('Event plans are turned off.')
  const viewer = await planViewerFromSession()
  if (!viewer) return fail('Unauthorized')
  if (viewer.isImpersonating) return fail('Not available while viewing as another user')
  if (viewer.isMinor) return fail(NO_RIGHTS)
  return { ok: true, viewer }
}

function parse<T extends z.ZodTypeAny>(schema: T, input: unknown): { ok: true; data: z.infer<T> } | { ok: false; error: string } {
  const r = schema.safeParse(input)
  if (!r.success) return fail(r.error.issues[0]?.message ?? 'Invalid input')
  return { ok: true, data: r.data }
}

async function audit(userId: string, action: string, entityType: string, entityId: string, details: Record<string, unknown>) {
  await prisma.auditLog.create({ data: { userId, action, entityType, entityId, details: JSON.stringify(details) } })
}

type Access = PlanAccess & { approverId: string; adultIds: Set<string> }

async function budgetAccess(viewer: PlanViewer, planId: string): Promise<Access | null> {
  const access = await loadPlanAccess(planId, viewer)
  if (!access || access.role === 'MINOR') return null
  const { adultIds, approverId } = await planAdultsAndApprover(access.plan)
  return { ...access, approverId, adultIds: new Set(adultIds) }
}

/**
 * The line and the viewer's access to it. A line the viewer can't see on the Budget tab (another team's
 * costs, income they don't own, for someone without the full budget) is answered as if it weren't there.
 */
async function lineAccess(viewer: PlanViewer, lineId: string) {
  const line = await prisma.planBudgetLine.findUnique({ where: { id: lineId } })
  if (!line || line.archivedAt) return null
  const access = await budgetAccess(viewer, line.planId)
  if (!access) return null
  const full = seesFullBudget({ role: access.role, viewerId: viewer.userId, approverId: access.approverId, teams: access.plan.teams })
  const seen = canSeeLine({
    full,
    viewerId: viewer.userId,
    myTeamIds: myTeamIdsOf(viewer.userId, access.plan.teams),
    line: { kind: line.kind, teamId: line.teamId, ownerId: line.ownerId },
  })
  if (!seen) return null
  return { ...access, line }
}

/** Owner must be an adult on the plan (or empty). Error text or null. */
function checkOwner(access: Access, ownerId: string | null | undefined): string | null {
  if (!ownerId) return null
  return access.adultIds.has(ownerId) ? null : 'Pick an adult on this plan as the owner.'
}

function checkTeam(access: Access, teamId: string | null | undefined): string | null {
  if (!teamId) return null
  return access.plan.teams.some((t) => t.id === teamId) ? null : 'Pick a team on this plan.'
}

async function checkContact(planId: string, contactId: string | null | undefined): Promise<string | null> {
  if (!contactId) return null
  const c = await prisma.planContact.findFirst({ where: { id: contactId, planId, archivedAt: null }, select: { id: true } })
  return c ? null : 'Pick a contact on this plan.'
}

// ============================================
// Lines
// ============================================

const addSchema = z.object({
  planId: id,
  kind: z.enum(['COST', 'INCOME']),
  name: shortText(120).min(1, 'Enter what the line is for'),
  teamId: id.nullable().optional(),
  ownerId: id.nullable().optional(),
  contactId: id.nullable().optional(),
  plannedCents: cents,
  committedCents: cents.optional(),
  spentCents: cents.optional(),
  isContingency: z.boolean().optional(),
  note: shortText(1000).nullable().optional(),
})

/** Admin, event lead and approver add lines for any team; a team lead adds lines for their own team. */
export async function addBudgetLine(input: unknown): Promise<ActionResult<{ lineId: string }>> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(addSchema, input)
  if (!p.ok) return p
  const d = p.data
  const access = await budgetAccess(g.viewer, d.planId)
  if (!access) return fail(NOT_FOUND)
  const { plan, role, approverId } = access
  const full = canEditAnyLine(role, g.viewer.userId, approverId)
  const allowedTeams = teamsForNewLines({ role, viewerId: g.viewer.userId, approverId, teams: plan.teams })
  if (!full) {
    if (!allowedTeams.length) return fail(NO_RIGHTS)
    if (!d.teamId || !allowedTeams.some((t) => t.id === d.teamId)) return fail('Pick a team you lead.')
    if (d.isContingency) return fail('Only the budget approver or the event lead can set the contingency.')
  }
  const err = checkTeam(access, d.teamId) ?? checkOwner(access, d.ownerId) ?? (await checkContact(plan.id, d.contactId))
  if (err) return fail(err)
  const committed = d.kind === 'COST' ? d.committedCents ?? 0 : 0
  const spent = d.spentCents ?? 0
  if (d.kind === 'COST' && !full && committed > d.plannedCents) {
    return fail('Committed is over the plan. Add the line at its plan, then ask for the extra from the line.')
  }
  if (d.kind === 'COST' && spent > committed) return fail('Spent can’t be more than committed (committed includes what’s paid).')

  const last = await prisma.planBudgetLine.aggregate({ where: { planId: plan.id }, _max: { sortOrder: true } })
  const row = await prisma.planBudgetLine.create({
    data: {
      planId: plan.id,
      kind: d.kind,
      name: d.name,
      teamId: d.teamId ?? null,
      ownerId: d.ownerId ?? null,
      contactId: d.contactId ?? null,
      plannedCents: d.plannedCents,
      committedCents: committed,
      spentCents: spent,
      isContingency: d.kind === 'COST' && Boolean(d.isContingency),
      note: d.note || null,
      sortOrder: (last._max.sortOrder ?? 0) + 1,
    },
    select: { id: true },
  })
  await audit(g.viewer.userId, 'PLAN_BUDGET_LINE_ADDED', 'PlanBudgetLine', row.id, {
    planId: plan.id, kind: d.kind, name: d.name, plannedCents: d.plannedCents, committedCents: committed, spentCents: spent,
  })
  revalidate()
  return { ok: true, data: { lineId: row.id } }
}

const updateSchema = z.object({
  lineId: id,
  name: shortText(120).min(1, 'Enter what the line is for').optional(),
  teamId: id.nullable().optional(),
  ownerId: id.nullable().optional(),
  contactId: id.nullable().optional(),
  plannedCents: cents.optional(),
  committedCents: cents.optional(),
  spentCents: cents.optional(),
  isContingency: z.boolean().optional(),
  note: shortText(1000).nullable().optional(),
  /** Why the line needs more (used when the change goes to the approver). */
  reason: shortText(1000).optional(),
})

/**
 * Full editors (admin, event lead, approver) change anything. The line's owner and its team's lead change
 * committed, spent and the note; a committed figure above the plan becomes a request to the approver
 * (`data.requested`), and the rest of the change is saved.
 */
export async function updateBudgetLine(input: unknown): Promise<ActionResult<{ requested: boolean; approverName: string | null }>> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(updateSchema, input)
  if (!p.ok) return p
  const d = p.data
  const access = await lineAccess(g.viewer, d.lineId)
  if (!access) return fail(LINE_GONE)
  const { plan, role, approverId, line } = access
  const team = line.teamId ? plan.teams.find((t) => t.id === line.teamId) ?? null : null
  const scope = lineEditScope({ role, viewerId: g.viewer.userId, approverId, line: { ownerId: line.ownerId, teamLeadId: team?.leadId ?? null } })
  if (scope === 'NONE') return fail(NO_RIGHTS)
  if (scope === 'AMOUNTS') {
    const touched = (['name', 'teamId', 'ownerId', 'contactId', 'plannedCents', 'isContingency'] as const).filter(
      (k) => d[k] !== undefined && d[k] !== line[k]
    )
    if (touched.length) return fail('Only the budget approver or the event lead can change the line itself or its plan.')
  }
  const err = checkTeam(access, d.teamId) ?? checkOwner(access, d.ownerId) ?? (await checkContact(plan.id, d.contactId))
  if (err) return fail(err)

  const planned = d.plannedCents ?? line.plannedCents
  const wantCommitted = line.kind === 'COST' ? d.committedCents ?? line.committedCents : 0
  const spent = d.spentCents ?? line.spentCents
  const ask =
    line.kind === 'COST' &&
    needsApproval({
      plannedCents: planned,
      currentCommittedCents: line.committedCents,
      newCommittedCents: wantCommitted,
      canApprove: scope === 'ALL',
    })
  const committed = ask ? line.committedCents : wantCommitted
  if (line.kind === 'COST' && spent > committed) {
    return fail(
      ask
        ? 'Spent can’t be more than committed. Save the spent figure after the extra is approved.'
        : 'Spent can’t be more than committed (committed includes what’s paid).'
    )
  }

  const reason = d.reason?.trim() || 'No reason given'
  const result = await prisma.$transaction(async (tx) => {
    await tx.planBudgetLine.update({
      where: { id: line.id },
      data: {
        ...(d.name !== undefined && { name: d.name }),
        ...(d.teamId !== undefined && { teamId: d.teamId }),
        ...(d.ownerId !== undefined && { ownerId: d.ownerId }),
        ...(d.contactId !== undefined && { contactId: d.contactId }),
        ...(d.isContingency !== undefined && { isContingency: line.kind === 'COST' && d.isContingency }),
        ...(d.note !== undefined && { note: d.note || null }),
        plannedCents: planned,
        committedCents: committed,
        spentCents: spent,
      },
    })
    if (!ask) return null
    // One open request per line: a new ask replaces the figure and reason of the open one.
    const open = await tx.planSpendRequest.findFirst({ where: { lineId: line.id, status: 'PENDING' }, select: { id: true } })
    if (open) {
      return tx.planSpendRequest.update({
        where: { id: open.id },
        data: { newCommittedCents: wantCommitted, reason, requestedById: g.viewer.userId },
        select: { id: true },
      })
    }
    return tx.planSpendRequest.create({
      data: { lineId: line.id, newCommittedCents: wantCommitted, reason, requestedById: g.viewer.userId },
      select: { id: true },
    })
  })

  await audit(g.viewer.userId, 'PLAN_BUDGET_LINE_UPDATED', 'PlanBudgetLine', line.id, {
    planId: plan.id,
    before: { plannedCents: line.plannedCents, committedCents: line.committedCents, spentCents: line.spentCents },
    after: { plannedCents: planned, committedCents: committed, spentCents: spent },
    ...(result && { spendRequestId: result.id, askedCommittedCents: wantCommitted }),
  })

  let approverName: string | null = null
  if (result) {
    await audit(g.viewer.userId, 'PLAN_SPEND_REQUESTED', 'PlanSpendRequest', result.id, {
      planId: plan.id, lineId: line.id, newCommittedCents: wantCommitted, plannedCents: planned,
    })
    const people = await loadPeople([approverId, g.viewer.userId])
    approverName = displayName(people.get(approverId))
    await notifySpendRequested(g.viewer.userId, approverId, {
      planId: plan.id,
      lineId: line.id,
      lineName: d.name ?? line.name,
      eventName: plan.event.name,
      requesterName: displayName(people.get(g.viewer.userId)),
      overByCents: wantCommitted - planned,
      reason,
    })
  }
  revalidate()
  return { ok: true, data: { requested: Boolean(result), approverName } }
}

const requestSchema = z.object({ lineId: id, newCommittedCents: cents, reason: shortText(1000).min(1, 'Say why the line needs more') })

/** "Ask for more" from a line: the same rule as updateBudgetLine, with a reason. */
export async function requestOverspend(input: unknown): Promise<ActionResult<{ requested: boolean; approverName: string | null }>> {
  const p = parse(requestSchema, input)
  if (!p.ok) return p
  return updateBudgetLine({ lineId: p.data.lineId, committedCents: p.data.newCommittedCents, reason: p.data.reason })
}

const archiveSchema = z.object({ lineId: id })

/** Full editors remove any line; a team lead removes their team's lines while nothing is committed or spent. */
export async function archiveBudgetLine(input: unknown): Promise<ActionResult> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(archiveSchema, input)
  if (!p.ok) return p
  const access = await lineAccess(g.viewer, p.data.lineId)
  if (!access) return fail(LINE_GONE)
  const { plan, role, approverId, line } = access
  const full = canEditAnyLine(role, g.viewer.userId, approverId)
  const team = line.teamId ? plan.teams.find((t) => t.id === line.teamId) ?? null : null
  const leadOwnsIt = team?.leadId === g.viewer.userId
  if (!full) {
    if (!leadOwnsIt) return fail(NO_RIGHTS)
    if (line.committedCents > 0 || line.spentCents > 0) return fail('This line has money committed or spent. Ask the budget approver to remove it.')
  }
  await prisma.$transaction([
    prisma.planBudgetLine.update({ where: { id: line.id }, data: { archivedAt: new Date() } }),
    prisma.planSpendRequest.updateMany({
      where: { lineId: line.id, status: 'PENDING' },
      data: { status: 'DECLINED', decidedById: g.viewer.userId, decidedAt: new Date(), decisionNote: 'The line was removed.' },
    }),
  ])
  await audit(g.viewer.userId, 'PLAN_BUDGET_LINE_REMOVED', 'PlanBudgetLine', line.id, { planId: plan.id, name: line.name })
  revalidate()
  return { ok: true }
}

// ============================================
// Approvals
// ============================================

const decideSchema = z.object({
  requestId: id,
  approve: z.boolean(),
  note: shortText(1000).nullable().optional(),
})

/**
 * The approver (or an admin) approves or declines. Approving sets the line's committed figure and logs a
 * PlanDecision ("Approved +$500 over plan for Venue hire", decided by the approver). Both tell the requester.
 */
export async function decideSpendRequest(input: unknown): Promise<ActionResult> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(decideSchema, input)
  if (!p.ok) return p
  const d = p.data
  const req = await prisma.planSpendRequest.findUnique({ where: { id: d.requestId }, select: { id: true, lineId: true } })
  if (!req) return fail('That request is no longer there. Reload the page.')
  const access = await lineAccess(g.viewer, req.lineId)
  if (!access) return fail(LINE_GONE)
  const { plan, role, approverId, line } = access
  if (!canDecideRequest(role, g.viewer.userId, approverId)) return fail('Only the budget approver or an admin can decide this.')

  const note = d.note?.trim() || null
  const now = new Date()
  const outcome = await prisma.$transaction(async (tx) => {
    // Conditional claim: of two people deciding at once, only one wins.
    const claimed = await tx.planSpendRequest.updateMany({
      where: { id: req.id, status: 'PENDING' },
      data: { status: d.approve ? 'APPROVED' : 'DECLINED', decidedById: g.viewer.userId, decidedAt: now, decisionNote: note },
    })
    if (claimed.count === 0) return null
    const row = await tx.planSpendRequest.findUniqueOrThrow({ where: { id: req.id } })
    let decisionId: string | null = null
    if (d.approve) {
      await tx.planBudgetLine.update({ where: { id: line.id }, data: { committedCents: row.newCommittedCents } })
      const decision = await tx.planDecision.create({
        data: {
          planId: plan.id,
          teamId: line.teamId,
          decision: approvalDecisionText(line.name, line.plannedCents, row.newCommittedCents) + (note ? `. ${note}` : ''),
          decidedById: g.viewer.userId,
          decidedOn: planToday(),
          createdById: g.viewer.userId,
        },
        select: { id: true },
      })
      decisionId = decision.id
    }
    return { row, decisionId }
  })
  if (!outcome) return fail('Someone has already decided this request. Reload the page.')

  await audit(g.viewer.userId, d.approve ? 'PLAN_SPEND_APPROVED' : 'PLAN_SPEND_DECLINED', 'PlanSpendRequest', req.id, {
    planId: plan.id, lineId: line.id, newCommittedCents: outcome.row.newCommittedCents, decisionId: outcome.decisionId,
  })
  const people = await loadPeople([g.viewer.userId])
  await notifySpendDecided(g.viewer.userId, outcome.row.requestedById, {
    planId: plan.id,
    lineId: line.id,
    lineName: line.name,
    eventName: plan.event.name,
    approved: d.approve,
    overByCents: Math.max(0, outcome.row.newCommittedCents - line.plannedCents),
    deciderName: displayName(people.get(g.viewer.userId)),
    note,
  })
  revalidate()
  return { ok: true }
}

const approverSchema = z.object({ planId: id, approverId: id.nullable() })

/** Admin or event lead names who approves spending over a line (an adult on the plan), or clears it. */
export async function setBudgetApprover(input: unknown): Promise<ActionResult> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(approverSchema, input)
  if (!p.ok) return p
  const d = p.data
  const access = await budgetAccess(g.viewer, d.planId)
  if (!access) return fail(NOT_FOUND)
  if (!canSetApprover(access.role)) return fail(NO_RIGHTS)
  if (d.approverId) {
    if (!access.adultIds.has(d.approverId)) return fail('Pick an adult on this plan.')
    // Fresh check: never an under-18, even if their age changed since the page loaded.
    if ((await minorIdsAmong([d.approverId])).has(d.approverId)) return fail('An under-18 can’t approve spending.')
  }
  await prisma.eventPlan.update({ where: { id: access.plan.id }, data: { budgetApproverId: d.approverId } })
  await audit(g.viewer.userId, 'PLAN_BUDGET_APPROVER_SET', 'EventPlan', access.plan.id, {
    from: access.plan.budgetApproverId, to: d.approverId,
  })
  revalidate()
  return { ok: true }
}
