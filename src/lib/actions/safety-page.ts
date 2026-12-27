'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { COACH_PATH_FEATURE } from '@/lib/coach-path/coach-ready'
import { updateCoachPathSettings } from '@/lib/coach-path/safety-page-server'
import { publishProblems, readSafetyPage, SAFETY_NAME_MAX, SAFETY_PHONE_MAX, SAFETY_TEXT_MAX } from '@/lib/coach-path/safety-page'

type Result = { ok: true; message: string } | { ok: false; error: string; problems?: string[] }

/** Admins only (not sub-admins), never while viewing as someone. */
async function admin(): Promise<{ id: string } | { error: string }> {
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN') return { error: 'Only admins can change the safety page.' }
  if (session.user.isImpersonating) return { error: 'Switch back to your own login to change the safety page.' }
  return { id: session.user.id }
}

const audit = (userId: string, action: string, details: Record<string, unknown>) =>
  prisma.auditLog.create({ data: { userId, action, entityType: 'FeatureConfig', entityId: COACH_PATH_FEATURE, details: JSON.stringify(details) } })

function refresh() {
  revalidatePath('/admin/coach-path')
  revalidatePath('/admin/coach-path/safety')
  revalidatePath('/safety')
  revalidatePath('/', 'layout') // the sidebar link
}

const FieldsSchema = z.object({
  text: z.string().max(SAFETY_TEXT_MAX, 'The text is too long.'),
  contactName: z.string().trim().max(SAFETY_NAME_MAX),
  contactPhone: z.string().trim().max(SAFETY_PHONE_MAX),
  backupName: z.string().trim().max(SAFETY_NAME_MAX),
  backupPhone: z.string().trim().max(SAFETY_PHONE_MAX),
})

/** Saves the draft. A published page stays published, so it must still pass every publish check. */
export async function saveSafetyPage(input: unknown): Promise<Result> {
  const me = await admin(); if ('error' in me) return { ok: false, error: me.error }
  const p = FieldsSchema.safeParse(input)
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? 'Check the fields.' }
  if (!p.data.text.trim()) return { ok: false, error: 'The text is empty.' }
  let wasPublished = false
  const r = await updateCoachPathSettings((s) => {
    const cur = readSafetyPage(s.safetyPage)
    wasPublished = !!cur.publishedAt
    if (wasPublished && publishProblems(p.data).length) return 'PUBLISHED_PROBLEMS'
    return { ...s, safetyPage: { ...cur, ...p.data, updatedAt: new Date().toISOString() } }
  })
  if (r === 'PUBLISHED_PROBLEMS') {
    return { ok: false, error: 'The page is published, so it must stay complete. Fix these, or unpublish it first:', problems: publishProblems(p.data) }
  }
  await audit(me.id, 'SAFETY_PAGE_SAVED', { published: wasPublished })
  refresh()
  return { ok: true, message: wasPublished ? 'Saved. The published page shows the change now.' : 'Draft saved. Nobody else can see it yet.' }
}

/**
 * Publishes the saved draft. Needs both contacts with phone numbers and no [placeholder] text, and the tick that
 * Pervis has approved the text (the app can't tell who Pervis is; the tick and the audit row record it).
 */
export async function publishSafetyPage(approved: unknown): Promise<Result> {
  const me = await admin(); if ('error' in me) return { ok: false, error: me.error }
  if (approved !== true) return { ok: false, error: 'Tick the box to confirm Pervis has approved this text.' }
  let problems: string[] = []
  const r = await updateCoachPathSettings((s) => {
    const cur = readSafetyPage(s.safetyPage)
    problems = publishProblems(cur)
    if (problems.length) return 'PROBLEMS'
    if (cur.publishedAt) return 'ALREADY'
    return { ...s, safetyPage: { ...cur, publishedAt: new Date().toISOString(), publishedById: me.id } }
  })
  if (r === 'PROBLEMS') return { ok: false, error: "It can't be published yet. Save these first:", problems }
  if (r === 'ALREADY') return { ok: true, message: 'It was already published.' }
  await audit(me.id, 'SAFETY_PAGE_PUBLISHED', { approvedByPervisTicked: true })
  refresh()
  return { ok: true, message: 'Published. Ambassadors, parents and coaches now see it.' }
}

/** Takes the page down again: no link, and /safety is a 404 for everyone but admins. The text is kept. */
export async function unpublishSafetyPage(): Promise<Result> {
  const me = await admin(); if ('error' in me) return { ok: false, error: me.error }
  const r = await updateCoachPathSettings((s) => {
    const cur = readSafetyPage(s.safetyPage)
    if (!cur.publishedAt) return 'NOT_PUBLISHED'
    return { ...s, safetyPage: { ...cur, publishedAt: null, publishedById: null } }
  })
  if (r === 'NOT_PUBLISHED') return { ok: true, message: 'It was not published.' }
  await audit(me.id, 'SAFETY_PAGE_UNPUBLISHED', {})
  refresh()
  return { ok: true, message: 'Unpublished. Only admins can see it now.' }
}
