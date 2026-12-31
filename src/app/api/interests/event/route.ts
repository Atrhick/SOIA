/**
 * POST /api/interests/event: one count for the interest assessments (src/lib/interests/event.ts). Always 204, so
 * nothing about a refusal reaches the browser, and the page never waits on it (sent with keepalive).
 */
import { NextResponse } from 'next/server'
import { clientIp } from '@/lib/get-involved/server'
import { recordInterestEvent } from '@/lib/interests/event'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  try {
    const text = await req.text()
    if (text.length <= 500) await recordInterestEvent(JSON.parse(text), await clientIp())
  } catch {
    /* bad body or a failed count: still 204 */
  }
  return new NextResponse(null, { status: 204, headers: { 'Cache-Control': 'no-store' } })
}
