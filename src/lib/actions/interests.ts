'use server'

/**
 * Interest assessments actions (stage 1: drafts, publish, open/close; stage 2: the word editor).
 * Admins only, never while viewing as someone, audited. (Counting is POST /api/interests/event, see
 * src/lib/interests/event.ts: a route, so a count never queues behind anything the visitor does.)
 */
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import type { InterestKindKey } from '@/lib/interests/content'
import { CLOSED_REASON, discardDraft, makeDraft, openingProblems, publishDraft, restartFromNewWording, reuseVersion, saveDraft, updateInterestSettings } from '@/lib/interests/server'
import { INTERESTS_STAGE_2 } from '@/lib/interests-switch'

type Result = { ok: true; message: string } | { ok: false; error: string }
const kindSchema = z.enum(['young', 'coach'])

async function admin(): Promise<{ id: string } | { error: string }> {
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN') return { error: 'Only admins can do this.' }
  if (session.user.isImpersonating) return { error: 'Switch back to your own login first.' }
  return { id: session.user.id }
}

export async function makeInterestDraft(kind: unknown): Promise<Result> {
  const a = await admin()
  if ('error' in a) return { ok: false, error: a.error }
  const k = kindSchema.safeParse(kind)
  if (!k.success) return { ok: false, error: 'Unknown assessment.' }
  const r = await makeDraft(k.data, a.id)
  if (typeof r === 'string') return { ok: false, error: r }
  revalidatePath('/admin/assessments')
  return { ok: true, message: 'Draft made.' }
}

export async function publishInterestDraft(input: unknown): Promise<Result> {
  const a = await admin()
  if ('error' in a) return { ok: false, error: a.error }
  const p = z.object({ kind: kindSchema, id: z.string().min(1).max(60), revision: z.number().int() }).safeParse(input)
  if (!p.success) return { ok: false, error: 'Please reload and try again.' }
  const r = await publishDraft(p.data.kind, p.data.id, p.data.revision, a.id)
  if (typeof r === 'string') return { ok: false, error: r }
  revalidatePath('/admin/assessments')
  return { ok: true, message: `Version ${r.number} is live.` }
}

/** Open or close one assessment. Opening is refused while anything in rule 15 is missing. */
export async function setInterestOpen(input: unknown): Promise<Result> {
  const a = await admin()
  if ('error' in a) return { ok: false, error: a.error }
  const p = z.object({ kind: kindSchema, open: z.boolean() }).safeParse(input)
  if (!p.success) return { ok: false, error: 'Please reload and try again.' }
  const { kind, open } = p.data as { kind: InterestKindKey; open: boolean }
  if (open) {
    // Everything but the open setting itself must already be in place.
    const blocking = (await openingProblems(kind)).filter((x) => x !== CLOSED_REASON)
    if (blocking.length) return { ok: false, error: `It can't be opened yet: ${blocking.join(' ')}` }
  }
  const r = await updateInterestSettings((s) => (kind === 'young' ? { ...s, youngOpen: open } : { ...s, coachOpen: open }))
  if (typeof r === 'string') return { ok: false, error: r }
  await prisma.auditLog.create({ data: { userId: a.id, action: open ? 'INTEREST_OPENED' : 'INTEREST_CLOSED', entityType: 'FeatureConfig', entityId: 'INTERESTS', details: JSON.stringify({ kind }) } })
  revalidatePath('/admin/assessments')
  return { ok: true, message: open ? 'Opened.' : 'Closed.' }
}

export async function saveInterestTeamEmail(email: unknown): Promise<Result> {
  const a = await admin()
  if ('error' in a) return { ok: false, error: a.error }
  const p = z.union([z.literal(''), z.string().trim().toLowerCase().email().max(200)]).safeParse(typeof email === 'string' ? email.trim() : email)
  if (!p.success) return { ok: false, error: 'Please enter a full email address, or leave it empty.' }
  const r = await updateInterestSettings((s) => ({ ...s, teamEmail: p.data }))
  if (typeof r === 'string') return { ok: false, error: r }
  await prisma.auditLog.create({ data: { userId: a.id, action: 'INTEREST_SETTINGS', entityType: 'FeatureConfig', entityId: 'INTERESTS', details: JSON.stringify({ teamEmail: p.data ? 'set' : 'empty' }) } })
  revalidatePath('/admin/assessments')
  return { ok: true, message: 'Saved.' }
}

// ---------- stage 2: the word editor (switch INTERESTS_STAGE_2) ----------

const STAGE_2_OFF = 'The word editor isn’t switched on.'

/** Save the draft's words. Refused if someone saved since you opened it ("Changed by {name} at {time}"). */
export async function saveInterestDraft(input: unknown): Promise<{ ok: true; message: string; revision: number } | { ok: false; error: string }> {
  if (!INTERESTS_STAGE_2) return { ok: false, error: STAGE_2_OFF }
  const a = await admin()
  if ('error' in a) return { ok: false, error: a.error }
  const p = z.object({ kind: kindSchema, id: z.string().min(1).max(60), revision: z.number().int(), content: z.unknown() }).safeParse(input)
  if (!p.success) return { ok: false, error: 'Please reload and try again.' }
  if (JSON.stringify(p.data.content ?? null).length > 400_000) return { ok: false, error: 'That’s far too much text.' }
  const r = await saveDraft(p.data.kind, p.data.id, p.data.revision, p.data.content, a.id)
  if (typeof r === 'string') return { ok: false, error: r }
  revalidatePath('/admin/assessments')
  return { ok: true, message: 'Saved.', revision: r.revision }
}

/** "Use this again": an earlier version goes live again. */
export async function reuseInterestVersion(input: unknown): Promise<Result> {
  if (!INTERESTS_STAGE_2) return { ok: false, error: STAGE_2_OFF }
  const a = await admin()
  if ('error' in a) return { ok: false, error: a.error }
  const p = z.object({ kind: kindSchema, id: z.string().min(1).max(60) }).safeParse(input)
  if (!p.success) return { ok: false, error: 'Please reload and try again.' }
  const r = await reuseVersion(p.data.kind, p.data.id, a.id)
  if (typeof r === 'string') return { ok: false, error: r }
  revalidatePath('/admin/assessments')
  return { ok: true, message: `Version ${r.number} is live again.` }
}

/** Throw away the draft. */
export async function discardInterestDraft(input: unknown): Promise<Result> {
  if (!INTERESTS_STAGE_2) return { ok: false, error: STAGE_2_OFF }
  const a = await admin()
  if ('error' in a) return { ok: false, error: a.error }
  const p = z.object({ kind: kindSchema, id: z.string().min(1).max(60), revision: z.number().int() }).safeParse(input)
  if (!p.success) return { ok: false, error: 'Please reload and try again.' }
  const r = await discardDraft(p.data.kind, p.data.id, p.data.revision, a.id)
  if (typeof r === 'string') return { ok: false, error: r }
  revalidatePath('/admin/assessments')
  return { ok: true, message: 'Draft thrown away.' }
}

/** "Start again from the new wording": draft 1 (never published) gets the new starting text; its edits are replaced. */
export async function restartInterestDraft(input: unknown): Promise<Result> {
  if (!INTERESTS_STAGE_2) return { ok: false, error: STAGE_2_OFF }
  const a = await admin()
  if ('error' in a) return { ok: false, error: a.error }
  const p = z.object({ kind: kindSchema, id: z.string().min(1).max(60), revision: z.number().int() }).safeParse(input)
  if (!p.success) return { ok: false, error: 'Please reload and try again.' }
  const r = await restartFromNewWording(p.data.kind, p.data.id, p.data.revision, a.id)
  if (typeof r === 'string') return { ok: false, error: r }
  revalidatePath('/admin/assessments')
  return { ok: true, message: 'Draft 1 now has the new wording.' }
}
