'use server'

// Event plans: the plan's own Files (SharedDocument rows with category "plan:<planId>").
// - Adults on the plan list, add and open them. The uploader, admins and the event lead can remove one.
// - Under-18s get nothing: every function here refuses them (and their page sends them to "My event").
// - Plan files are stored private (isPublic false, no allowedRoles), and getSharedDocuments() leaves
//   "plan:" categories out of the general Files list for everyone but admins.
// - "Adding a file" works like the general Files area: a link to the file (Drive, Dropbox, ...) plus a title.
// Each action: the EVENT_PLANNING flag, the viewer, plan access, minors refused, no changes while viewing
// as someone else, Zod, an audit row, revalidatePath.

import { refuseIfPaused } from '@/lib/coach-path/paused'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { displayName, loadPeople } from '@/lib/tasks/server'
import { initialsOf } from '@/lib/event-plans/safeguarding'
import { eventPlanningOn, loadPlanAccess, planViewerFromSession, type PlanAccess } from '@/lib/event-plans/server'
import type { ActionResult, PersonRef, PlanViewer } from '@/lib/event-plans/types'

// ============================================
// Shared (own copy of the helpers in event-plans.ts)
// ============================================

const id = z.string().min(1).max(64)

const NOT_FOUND = 'That plan is not available. Reload the page and try again.'
const NO_RIGHTS = 'You can’t change this part of the plan.'

export type PlanFileDTO = {
  id: string
  title: string
  description: string | null
  fileName: string
  fileUrl: string
  addedAt: string // ISO
  addedBy: PersonRef
  canDelete: boolean
}

function fail(error: string): { ok: false; error: string } {
  return { ok: false, error }
}

function planCategory(planId: string): string {
  return `plan:${planId}`
}

function revalidate() {
  revalidatePath('/admin/plans', 'layout')
  revalidatePath('/coach/plans', 'layout')
  revalidatePath('/ambassador/plans', 'layout')
  revalidatePath('/admin/collaboration/files')
}

type Gate = { ok: true; viewer: PlanViewer; access: PlanAccess } | { ok: false; error: string }

/** Flag on, signed in, an adult, on this plan. `write` also refuses anyone viewing as someone else. */
async function gate(planId: string, write: boolean): Promise<Gate> {
  { const paused = await refuseIfPaused(); if (paused) return fail(paused) } // Pause (Release 3)
  if (!(await eventPlanningOn())) return fail('Event plans are turned off.')
  const viewer = await planViewerFromSession()
  if (!viewer) return fail('Unauthorized')
  if (write && viewer.isImpersonating) return fail('Not available while viewing as another user')
  if (viewer.isMinor) return fail(NO_RIGHTS)
  const access = await loadPlanAccess(planId, viewer)
  if (!access) return fail(NOT_FOUND)
  if (access.role === 'MINOR') return fail(NO_RIGHTS)
  return { ok: true, viewer, access }
}

function parse<T extends z.ZodTypeAny>(schema: T, input: unknown): { ok: true; data: z.infer<T> } | { ok: false; error: string } {
  const r = schema.safeParse(input)
  if (!r.success) return fail(r.error.issues[0]?.message ?? 'Invalid input')
  return { ok: true, data: r.data }
}

async function audit(userId: string, action: string, entityId: string, details: Record<string, unknown>) {
  await prisma.auditLog.create({ data: { userId, action, entityType: 'SharedDocument', entityId, details: JSON.stringify(details) } })
}

function canDelete(access: PlanAccess, viewerId: string, uploaderId: string): boolean {
  return access.role === 'ADMIN' || access.role === 'EVENT_LEAD' || uploaderId === viewerId
}

/** A file name for the row: the last part of the link's path, else the title. */
function nameFromUrl(url: string, title: string): string {
  try {
    const last = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() ?? '')
    if (last && last.length <= 200) return last
  } catch {
    // fall through
  }
  return title.slice(0, 200)
}

// ============================================
// List
// ============================================

/** The plan's files, newest first. Adults on the plan only; null for anyone else (the page 404s or redirects). */
export async function getPlanFiles(planId: string): Promise<PlanFileDTO[] | null> {
  const p = parse(id, planId)
  if (!p.ok) return null
  const g = await gate(p.data, false)
  if (!g.ok) return null
  const rows = await prisma.sharedDocument.findMany({
    where: { category: planCategory(g.access.plan.id) },
    orderBy: { createdAt: 'desc' },
    select: { id: true, title: true, description: true, fileName: true, fileUrl: true, uploaderId: true, createdAt: true },
  })
  const people = await loadPeople(rows.map((r) => r.uploaderId))
  return rows.map((r) => {
    const name = displayName(people.get(r.uploaderId))
    return {
      id: r.id,
      title: r.title,
      description: r.description,
      fileName: r.fileName,
      fileUrl: r.fileUrl,
      addedAt: r.createdAt.toISOString(),
      addedBy: { id: r.uploaderId, name, initials: initialsOf(name) },
      canDelete: canDelete(g.access, g.viewer.userId, r.uploaderId),
    }
  })
}

// ============================================
// Add
// ============================================

const addSchema = z.object({
  planId: id,
  title: z.string().trim().min(1, 'Give the file a name').max(200, 'Keep the name under 200 characters'),
  url: z
    .string()
    .trim()
    .min(1, 'Paste the link to the file')
    .max(2000, 'That link is too long')
    .url('Paste the full link, starting with https://')
    .refine((u) => /^https?:\/\//i.test(u), 'Paste the full link, starting with https://'),
  note: z.string().trim().max(500, 'Keep the note under 500 characters').optional(),
})

export async function addPlanFile(input: z.input<typeof addSchema>): Promise<ActionResult<{ id: string }>> {
  const p = parse(addSchema, input)
  if (!p.ok) return p
  const d = p.data
  const g = await gate(d.planId, true)
  if (!g.ok) return g
  const doc = await prisma.sharedDocument.create({
    data: {
      uploaderId: g.viewer.userId,
      title: d.title,
      description: d.note || null,
      fileName: nameFromUrl(d.url, d.title),
      fileUrl: d.url,
      category: planCategory(g.access.plan.id),
      // Private: only this plan's Files tab lists it (and admins' general list).
      isPublic: false,
      allowedRoles: [],
    },
    select: { id: true },
  })
  await audit(g.viewer.userId, 'PLAN_FILE_ADDED', doc.id, { planId: g.access.plan.id, title: d.title })
  revalidate()
  return { ok: true, data: { id: doc.id } }
}

// ============================================
// Remove
// ============================================

const removeSchema = z.object({ planId: id, fileId: id })

export async function deletePlanFile(input: z.input<typeof removeSchema>): Promise<ActionResult> {
  const p = parse(removeSchema, input)
  if (!p.ok) return p
  const d = p.data
  const g = await gate(d.planId, true)
  if (!g.ok) return g
  const doc = await prisma.sharedDocument.findFirst({
    where: { id: d.fileId, category: planCategory(g.access.plan.id) },
    select: { id: true, title: true, uploaderId: true },
  })
  if (!doc) return fail('That file is already gone. Reload the page.')
  if (!canDelete(g.access, g.viewer.userId, doc.uploaderId)) return fail('Only the person who added this file, the event lead or an admin can remove it.')
  // Attachments to channel posts go with it (PostAttachment.document is onDelete: Cascade).
  await prisma.sharedDocument.delete({ where: { id: doc.id } })
  await audit(g.viewer.userId, 'PLAN_FILE_REMOVED', doc.id, { planId: g.access.plan.id, title: doc.title })
  revalidate()
  return { ok: true }
}
