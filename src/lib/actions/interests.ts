'use server'

/**
 * Interest assessments, stage 1 actions.
 * Admins only, never while viewing as someone, audited. (Counting is POST /api/interests/event, see
 * src/lib/interests/event.ts: a route, so a count never queues behind anything the visitor does.)
 */
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import type { InterestKindKey } from '@/lib/interests/content'
import { makeDraft, openingProblems, publishDraft, updateInterestSettings } from '@/lib/interests/server'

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
    const blocking = (await openingProblems(kind)).filter((x) => x !== 'This assessment is closed.')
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
