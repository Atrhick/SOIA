'use server'

// Event plans, Phase 3: save a finished plan as a template, rename, archive and restore saved templates
// (SPEC.md P3-9). Admins only, never while viewing as someone else. Each action: the EVENT_PLANNING flag,
// the viewer, Zod, an audit row (entity PlanSavedTemplate, actions TEMPLATE_*), revalidatePath.

import { refuseIfPaused } from '@/lib/coach-path/paused'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { eventPlanningOn, loadPlanAccess, planViewerFromSession } from '@/lib/event-plans/server'
import { loadPlanForTemplate } from '@/lib/event-plans/saved-templates-server'
import { SavedTemplateDataSchema, SavedTemplateReportSchema, buildTemplateFromPlan, canSaveTemplate, sameName, templateNameSchema } from '@/lib/event-plans/saved-templates'
import type { ActionResult, PlanViewer } from '@/lib/event-plans/types'

// ============================================
// Shared (copied from src/lib/actions/event-plans.ts)
// ============================================

const id = z.string().min(1).max(64)

const NOT_FOUND = 'That plan is not available. Reload the page and try again.'
const TEMPLATE_GONE = 'That template is not available. Reload the page and try again.'
const ADMINS_ONLY = 'Only admins can save and change templates.'
const NAME_TAKEN = 'A template with that name already exists. Choose another name.'

function fail(error: string): { ok: false; error: string } {
  return { ok: false, error }
}

function revalidate() {
  revalidatePath('/admin/plans', 'layout')
  revalidatePath('/admin/events', 'layout')
}

type Gate = { ok: true; viewer: PlanViewer } | { ok: false; error: string }

/** Flag on, signed in, not viewing as someone, an adult admin in the admin view. */
async function gate(): Promise<Gate> {
  { const paused = await refuseIfPaused(); if (paused) return fail(paused) } // Pause (Release 3)
  if (!(await eventPlanningOn())) return fail('Event plans are turned off.')
  const viewer = await planViewerFromSession()
  if (!viewer) return fail('Unauthorized')
  if (viewer.isImpersonating) return fail('Not available while viewing as another user')
  if (viewer.isMinor || !viewer.isAdmin) return fail(ADMINS_ONLY)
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

/** Is the name used by another template that isn't archived? (case- and space-insensitive) */
async function nameTaken(name: string, exceptId?: string): Promise<boolean> {
  const rows = await prisma.planSavedTemplate.findMany({ where: { archivedAt: null }, select: { id: true, name: true } })
  return rows.some((r) => r.id !== exceptId && sameName(r.name, name))
}

// ============================================
// Save as template
// ============================================

const saveSchema = z.object({
  planId: id,
  name: templateNameSchema,
  keepAmounts: z.boolean(),
  attachReport: z.boolean(),
})

export async function saveAsTemplate(input: z.input<typeof saveSchema>): Promise<ActionResult<{ templateId: string; name: string }>> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(saveSchema, input)
  if (!p.ok) return p
  const d = p.data
  try {
    const access = await loadPlanAccess(d.planId, g.viewer)
    if (!access) return fail(NOT_FOUND)
    const loaded = await loadPlanForTemplate(d.planId)
    if (!loaded) return fail(NOT_FOUND)
    if (!canSaveTemplate({ isAdmin: true, today: loaded.today, eventDay: loaded.eventDay, archived: loaded.archived })) {
      return fail('A plan can be saved as a template once its event day has passed.')
    }
    if (await nameTaken(d.name)) return fail(NAME_TAKEN)

    const built = buildTemplateFromPlan(loaded.source, { keepAmounts: d.keepAmounts, attachReport: d.attachReport })
    // Belt and braces: what is stored must pass the same check it is read with.
    const data = SavedTemplateDataSchema.parse(built.data)
    const report = built.report ? SavedTemplateReportSchema.parse(built.report) : null
    const row = await prisma.planSavedTemplate.create({
      data: {
        name: d.name,
        kind: data.kind,
        fromPlanId: loaded.planId,
        fromEventName: loaded.eventName,
        fromEventDay: loaded.eventDay,
        data: data as unknown as Prisma.InputJsonValue,
        teamCount: built.counts.teams,
        taskCount: built.counts.tasks,
        milestoneCount: built.counts.milestones,
        report: report ? (report as unknown as Prisma.InputJsonValue) : undefined,
        createdById: g.viewer.userId,
      },
      select: { id: true, name: true },
    })
    await audit(g.viewer.userId, 'TEMPLATE_SAVED', 'PlanSavedTemplate', row.id, {
      planId: loaded.planId,
      name: row.name,
      keepAmounts: d.keepAmounts,
      attachReport: Boolean(report),
      ...built.counts,
    })
    revalidate()
    return { ok: true, data: { templateId: row.id, name: row.name } }
  } catch (error) {
    console.error('saveAsTemplate failed:', error)
    return fail('The template could not be saved. Try again.')
  }
}

// ============================================
// Manage saved templates
// ============================================

const renameSchema = z.object({ templateId: id, name: templateNameSchema })

export async function renameSavedTemplate(input: z.input<typeof renameSchema>): Promise<ActionResult> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(renameSchema, input)
  if (!p.ok) return p
  const d = p.data
  try {
    const row = await prisma.planSavedTemplate.findUnique({ where: { id: d.templateId }, select: { id: true, name: true, archivedAt: true } })
    if (!row) return fail(TEMPLATE_GONE)
    if (row.name === d.name) return { ok: true }
    if (!row.archivedAt && (await nameTaken(d.name, row.id))) return fail(NAME_TAKEN)
    await prisma.planSavedTemplate.update({ where: { id: row.id }, data: { name: d.name } })
    await audit(g.viewer.userId, 'TEMPLATE_RENAMED', 'PlanSavedTemplate', row.id, { from: row.name, to: d.name })
    revalidate()
    return { ok: true }
  } catch (error) {
    console.error('renameSavedTemplate failed:', error)
    return fail('The template could not be renamed. Try again.')
  }
}

const oneSchema = z.object({ templateId: id })

/** Archived templates leave the set-up picker. Plans made from them keep working (they hold copies). */
export async function archiveSavedTemplate(input: z.input<typeof oneSchema>): Promise<ActionResult> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(oneSchema, input)
  if (!p.ok) return p
  try {
    const r = await prisma.planSavedTemplate.updateMany({ where: { id: p.data.templateId, archivedAt: null }, data: { archivedAt: new Date() } })
    if (r.count === 0) return fail(TEMPLATE_GONE)
    await audit(g.viewer.userId, 'TEMPLATE_ARCHIVED', 'PlanSavedTemplate', p.data.templateId, {})
    revalidate()
    return { ok: true }
  } catch (error) {
    console.error('archiveSavedTemplate failed:', error)
    return fail('The template could not be archived. Try again.')
  }
}

export async function restoreSavedTemplate(input: z.input<typeof oneSchema>): Promise<ActionResult> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(oneSchema, input)
  if (!p.ok) return p
  try {
    const row = await prisma.planSavedTemplate.findUnique({ where: { id: p.data.templateId }, select: { id: true, name: true, archivedAt: true } })
    if (!row || !row.archivedAt) return fail(TEMPLATE_GONE)
    if (await nameTaken(row.name, row.id)) return fail('Another template now has this name. Rename this one first, then restore it.')
    await prisma.planSavedTemplate.update({ where: { id: row.id }, data: { archivedAt: null } })
    await audit(g.viewer.userId, 'TEMPLATE_RESTORED', 'PlanSavedTemplate', row.id, {})
    revalidate()
    return { ok: true }
  } catch (error) {
    console.error('restoreSavedTemplate failed:', error)
    return fail('The template could not be restored. Try again.')
  }
}
