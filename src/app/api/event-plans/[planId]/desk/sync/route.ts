// POST /api/event-plans/[planId]/desk/sync: a desk device sends its queued ops and gets the changes since its
// cursor (DeskSyncRequest -> DeskSyncResponse). SPEC P3-7, P3-7a. At most 200 ops, 64 KB, 120 calls a minute per
// person. Ops are applied in the order received; when the list is past its time the ops are still acknowledged
// (accepted only up to the purge moment) and the answer is { purge: true } with no guest data.
import { NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { rateLimited } from '@/lib/get-involved/server'
import { DESK_MAX_BODY, DESK_MAX_OPS } from '@/lib/event-plans/desk'
import { applyDeskOps, deskGate } from '@/lib/event-plans/desk-server'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const NO_STORE = { 'Cache-Control': 'no-store, max-age=0' }

const id = z.string().trim().min(1).max(64)
const name = z.string().trim().min(1, 'Add a first and last name').max(60)
const optEmail = z
  .string()
  .trim()
  .max(254)
  .refine((v) => v === '' || z.string().email().safeParse(v).success, 'Check the email address')
  .nullish()

const walkUp = z.object({
  firstName: name,
  lastName: name,
  isMinor: z.boolean(),
  email: optEmail,
  parentName: z.string().trim().max(120).nullish(),
  parentEmail: optEmail,
  parentPhone: z.string().trim().max(40).nullish(),
})

const opSchema = z
  .object({
    opId: id,
    kind: z.enum(['CHECK_IN', 'UNDO_CHECK_IN', 'CHECK_OUT', 'WALK_UP']),
    guestId: id,
    at: z.string().max(40),
    undoOfOpId: id.optional(),
    walkUp: walkUp.optional(),
  })
  .refine((o) => o.kind !== 'WALK_UP' || (!!o.walkUp && z.string().uuid().safeParse(o.guestId).success), 'A walk-up needs its details and a uuid')
  .refine((o) => o.kind !== 'UNDO_CHECK_IN' || !!o.undoOfOpId, 'An undo needs the check-in it undoes')

const bodySchema = z.object({
  deviceId: id,
  cursor: z.number().int().min(0).nullable(),
  ops: z.array(opSchema).max(DESK_MAX_OPS),
})

export async function POST(req: Request, { params }: { params: { planId: string } }) {
  const planId = String(params.planId ?? '').slice(0, 64)
  try {
    const raw = await req.text()
    if (new TextEncoder().encode(raw).length > DESK_MAX_BODY) {
      return NextResponse.json({ error: 'Too much at once' }, { status: 413, headers: NO_STORE })
    }

    const gate = await deskGate(planId)
    if (gate.kind === 'unauthorized') return NextResponse.json({ error: 'Sign in again' }, { status: 401, headers: NO_STORE })
    if (gate.kind === 'not-found') return NextResponse.json({ error: 'Not found', purge: gate.purge }, { status: 404, headers: NO_STORE })

    if (rateLimited(`desk:${gate.ctx.viewer.userId}`, 120, 60_000)) {
      return NextResponse.json({ error: 'Too many requests. Wait a moment.' }, { status: 429, headers: NO_STORE })
    }

    let json: unknown
    try {
      json = JSON.parse(raw)
    } catch {
      return NextResponse.json({ error: 'Bad request' }, { status: 400, headers: NO_STORE })
    }
    const parsed = bodySchema.safeParse(json)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Bad request' }, { status: 400, headers: NO_STORE })
    }

    const res = await applyDeskOps(gate.ctx, parsed.data)
    if (res.results.some((r) => r.outcome === 'APPLIED')) {
      for (const base of ['/admin/plans', '/coach/plans', '/ambassador/plans']) revalidatePath(base, 'layout')
    }
    return NextResponse.json(res, { headers: NO_STORE })
  } catch (error) {
    console.error('[DESK] sync failed', error)
    return NextResponse.json({ error: 'Something went wrong' }, { status: 500, headers: NO_STORE })
  }
}
