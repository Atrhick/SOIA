'use server'

// Event plans: speakers, sponsors and vendors (PlanContact). Rules in src/lib/event-plans/contacts.ts (tested).
// Each action: the EVENT_PLANNING flag, the viewer from the session, not viewing as someone else, not under 18,
// plan access (loadPlanAccess), Zod, the permission rule, the adult-owner rule, an audit row, revalidatePath.
// - Add: admin, event lead, team leads. Edit: admin, event lead; a team lead only contacts owned by her or her teams'
//   people; the owner their own. Change owner: admin, event lead; a team lead only between her teams' people.
//   Archive: admin, event lead. (contacts.ts: canEditContact, canChangeContactOwner.)
// - Someone who may edit but may not see the contact details can't change (or wipe) the email and phone.

import { refuseIfPaused } from '@/lib/coach-path/paused'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { minorIdsAmong } from '@/lib/event-plans/safeguarding-server'
import { eventPlanningOn, loadPlanAccess, planViewerFromSession, type PlanAccess } from '@/lib/event-plans/server'
import {
  CHECKLIST_ITEM_MAX, CHECKLIST_MAX_ITEMS, CONTACT_PHONE_RE, canAddContact, canArchiveContact, canChangeContactOwner, canEditContact,
  canSeeContactDetails, checkContactOwner, ledTeamPeople, planPeopleIds, splitChecklist, teamLeadsOf,
} from '@/lib/event-plans/contacts'
import type { ActionResult, PlanViewer } from '@/lib/event-plans/types'

// ============================================
// Shared (own copy of the helpers in event-plans.ts)
// ============================================

const id = z.string().min(1).max(64)
const NOT_FOUND = 'That plan is not available. Reload the page and try again.'
const CONTACT_NOT_FOUND = 'That contact is not available. Reload the page and try again.'
const NO_RIGHTS = 'You can’t change this part of the plan.'
const NO_OWNER_RIGHTS = 'You can only give a contact to someone on a team you lead.'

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

async function audit(userId: string, action: string, entityId: string, details: Record<string, unknown>) {
  await prisma.auditLog.create({ data: { userId, action, entityType: 'PlanContact', entityId, details: JSON.stringify(details) } })
}

function teamsOf(plan: PlanAccess['plan']) {
  return plan.teams.map((t) => ({ leadId: t.leadId, memberIds: Array.from(new Set([t.leadId, ...t.members.map((m) => m.userId)])) }))
}

/** The owner must be an adult on the plan with an active login. Error text or null. */
async function ownerError(plan: PlanAccess['plan'], ownerId: string): Promise<string | null> {
  const people = planPeopleIds({ eventLeadId: plan.eventLeadId, safeguardingLeadId: plan.safeguardingLeadId, teams: teamsOf(plan) })
  const minors = await minorIdsAmong([ownerId])
  const e = checkContactOwner({ ownerId, planPeopleIds: people, minorIds: Array.from(minors) })
  if (e) return e
  const user = await prisma.user.findFirst({ where: { id: ownerId, status: 'ACTIVE' }, select: { id: true } })
  return user ? null : 'Pick an owner with an active account.'
}

const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Keep it under ${max} characters`)
    .nullable()
    .optional()
    .transform((v) => (v ? v : null))

const fields = {
  kind: z.enum(['SPEAKER', 'SPONSOR', 'VENDOR']),
  name: z.string().trim().min(1, 'Add a name').max(200, 'Keep the name under 200 characters'),
  organization: optText(200),
  role: optText(120),
  email: z
    .string()
    .trim()
    .max(200)
    .nullable()
    .optional()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || z.string().email().safeParse(v).success, 'Check the email address'),
  phone: optText(40).refine((v) => v === null || CONTACT_PHONE_RE.test(v), 'Check the phone number'),
  ownerId: id,
  teamId: id.nullable().optional().transform((v) => v ?? null),
  stage: z.enum(['INVITED', 'CONFIRMED', 'CONTRACT_SENT', 'PAID', 'DECLINED']),
  nextStep: optText(200),
  nextStepDue: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date')
    .nullable()
    .optional()
    .or(z.literal(''))
    .transform((v) => (v ? v : null)),
  notes: optText(2000),
  checklist: z
    .array(z.object({ label: z.string().max(CHECKLIST_ITEM_MAX, `Keep each item under ${CHECKLIST_ITEM_MAX} characters`), have: z.boolean() }))
    .max(CHECKLIST_MAX_ITEMS, `Keep the checklist to ${CHECKLIST_MAX_ITEMS} items`),
}

const addSchema = z.object({ planId: id, ...fields })
const updateSchema = z.object({ contactId: id, ...fields })

function teamError(plan: PlanAccess['plan'], teamId: string | null): string | null {
  if (!teamId) return null
  return plan.teams.some((t) => t.id === teamId) ? null : 'Pick a team on this plan.'
}

async function contactAccess(viewer: PlanViewer, contactId: string) {
  const contact = await prisma.planContact.findUnique({ where: { id: contactId } })
  if (!contact || contact.archivedAt) return null
  const access = await loadPlanAccess(contact.planId, viewer)
  if (!access || access.role === 'MINOR') return null
  return { ...access, contact }
}

// ============================================
// Actions
// ============================================

export async function addContact(input: unknown): Promise<ActionResult<{ contactId: string }>> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(addSchema, input)
  if (!p.ok) return p
  const d = p.data
  const access = await loadPlanAccess(d.planId, g.viewer)
  if (!access || access.role === 'MINOR') return fail(NOT_FOUND)
  const { plan, role } = access
  const leadsATeam = plan.teams.some((t) => t.leadId === g.viewer.userId)
  if (!canAddContact({ role, leadsATeam })) return fail(NO_RIGHTS)
  const ledTeamPeopleIds = ledTeamPeople(g.viewer.userId, teamsOf(plan))
  if (!canChangeContactOwner({ role, fromId: null, toId: d.ownerId, ledTeamPeopleIds })) return fail(NO_OWNER_RIGHTS)
  const te = teamError(plan, d.teamId)
  if (te) return fail(te)
  const oe = await ownerError(plan, d.ownerId)
  if (oe) return fail(oe)

  const { missing, have } = splitChecklist(d.checklist)
  const contact = await prisma.planContact.create({
    data: {
      planId: plan.id,
      kind: d.kind,
      name: d.name,
      organization: d.organization,
      role: d.role,
      email: d.email,
      phone: d.phone,
      ownerId: d.ownerId,
      teamId: d.teamId,
      stage: d.stage,
      missing,
      have,
      nextStep: d.nextStep,
      nextStepDue: d.nextStepDue,
      notes: d.notes,
    },
    select: { id: true },
  })
  await audit(g.viewer.userId, 'PLAN_CONTACT_ADDED', contact.id, { planId: plan.id, kind: d.kind, ownerId: d.ownerId })
  revalidate()
  return { ok: true, data: { contactId: contact.id } }
}

export async function updateContact(input: unknown): Promise<ActionResult> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(updateSchema, input)
  if (!p.ok) return p
  const d = p.data
  const access = await contactAccess(g.viewer, d.contactId)
  if (!access) return fail(CONTACT_NOT_FOUND)
  const { plan, role, contact } = access
  const ledTeamPeopleIds = ledTeamPeople(g.viewer.userId, teamsOf(plan))
  if (!canEditContact({ role, viewerId: g.viewer.userId, ownerId: contact.ownerId, ledTeamPeopleIds })) return fail(NO_RIGHTS)
  const te = teamError(plan, d.teamId)
  if (te) return fail(te)
  if (d.ownerId !== contact.ownerId) {
    if (!canChangeContactOwner({ role, fromId: contact.ownerId, toId: d.ownerId, ledTeamPeopleIds })) return fail(NO_OWNER_RIGHTS)
    const oe = await ownerError(plan, d.ownerId)
    if (oe) return fail(oe)
  }
  // Details are only written by someone who may see them (checked against the current owner).
  const mayTouchDetails = canSeeContactDetails({
    role,
    viewerId: g.viewer.userId,
    ownerId: contact.ownerId,
    ownerTeamLeadIds: teamLeadsOf(contact.ownerId, teamsOf(plan)),
  })

  const { missing, have } = splitChecklist(d.checklist)
  const before = contact
  await prisma.planContact.update({
    where: { id: contact.id },
    data: {
      kind: d.kind,
      name: d.name,
      organization: d.organization,
      role: d.role,
      email: mayTouchDetails ? d.email : undefined,
      phone: mayTouchDetails ? d.phone : undefined,
      ownerId: d.ownerId,
      teamId: d.teamId,
      stage: d.stage,
      missing,
      have,
      nextStep: d.nextStep,
      nextStepDue: d.nextStepDue,
      // Notes reach a viewer without detail rights with contact text removed; keep the stored notes in that case.
      notes: mayTouchDetails ? d.notes : undefined,
    },
  })
  const changed: string[] = (['kind', 'name', 'organization', 'role', 'ownerId', 'teamId', 'stage', 'nextStep', 'nextStepDue'] as const).filter(
    (k) => (before[k] ?? null) !== (d[k] ?? null)
  )
  if (mayTouchDetails && (before.email ?? null) !== d.email) changed.push('email')
  if (mayTouchDetails && (before.phone ?? null) !== d.phone) changed.push('phone')
  await audit(g.viewer.userId, 'PLAN_CONTACT_UPDATED', contact.id, { planId: plan.id, fields: changed })
  revalidate()
  return { ok: true }
}

export async function archiveContact(input: unknown): Promise<ActionResult> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(z.object({ contactId: id }), input)
  if (!p.ok) return p
  const access = await contactAccess(g.viewer, p.data.contactId)
  if (!access) return fail(CONTACT_NOT_FOUND)
  if (!canArchiveContact(access.role)) return fail(NO_RIGHTS)
  await prisma.planContact.update({ where: { id: access.contact.id }, data: { archivedAt: new Date() } })
  await audit(g.viewer.userId, 'PLAN_CONTACT_ARCHIVED', access.contact.id, { planId: access.plan.id })
  revalidate()
  return { ok: true }
}
