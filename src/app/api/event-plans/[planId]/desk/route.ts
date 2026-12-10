// GET /api/event-plans/[planId]/desk: the Check-in desk's list (DeskSnapshot). SPEC P3-7, P3-7a.
// A route handler, not a server action, so a fixed URL survives deploys. Never cached (no-store; the service
// worker skips /api/*). 401 with no session; 404 otherwise, with { purge: true } when a device that may hold
// this plan's list should wipe it.
import { NextResponse } from 'next/server'
import { buildDeskSnapshot, deskGate } from '@/lib/event-plans/desk-server'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const NO_STORE = { 'Cache-Control': 'no-store, max-age=0' }

export async function GET(_req: Request, { params }: { params: { planId: string } }) {
  const planId = String(params.planId ?? '').slice(0, 64)
  try {
    const gate = await deskGate(planId)
    if (gate.kind === 'unauthorized') return NextResponse.json({ error: 'Sign in again' }, { status: 401, headers: NO_STORE })
    if (gate.kind === 'not-found') return NextResponse.json({ error: 'Not found', purge: gate.purge }, { status: 404, headers: NO_STORE })
    const snapshot = await buildDeskSnapshot(gate.ctx)
    return NextResponse.json(snapshot, { headers: NO_STORE })
  } catch (error) {
    console.error('[DESK] snapshot failed', error)
    return NextResponse.json({ error: 'Something went wrong' }, { status: 500, headers: NO_STORE })
  }
}
