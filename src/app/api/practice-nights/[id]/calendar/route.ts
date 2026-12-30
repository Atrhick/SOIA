/**
 * GET /api/practice-nights/[id]/calendar: a practice night as an .ics file, for its host, its invited coaches and
 * admins. Same UID every time with SEQUENCE = calendarSequence, so an updated file replaces the old entry.
 */
import { NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { buildIcs } from '@/lib/get-involved/call-tools'
import { adultName } from '@/lib/groups/second-adult-server'
import { isLink } from '@/lib/coach-path/practice-nights'
import { PRACTICE_NIGHTS_ON } from '@/lib/package-b-switch'

export const dynamic = 'force-dynamic'

const nope = () => new NextResponse('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } })

export async function GET(_req: Request, { params }: { params: { id: string } }) {
  if (!PRACTICE_NIGHTS_ON) return nope()
  const session = await auth()
  if (!session) return nope()
  const n = await prisma.practiceNight.findUnique({ where: { id: String(params.id ?? '') }, include: { invites: { select: { coachUserId: true, cantMakeItAt: true } } } })
  if (!n) return nope()
  const me = session.user.id
  const allowed = session.user.role === 'ADMIN' || n.hostUserId === me || n.invites.some((i) => i.coachUserId === me && !i.cantMakeItAt)
  if (!allowed) return nope()
  const host = (await adultName(n.hostUserId)) ?? 'the NowTransformed team'
  const link = isLink(n.place) ? n.place.trim() : null
  const ics = buildIcs({
    uid: `practice-night-${n.id}@nowtransformed`,
    startsAt: n.startsAt,
    endsAt: new Date(n.startsAt.getTime() + n.minutes * 60_000),
    title: n.cancelledAt ? 'Cancelled: NowTransformed practice night' : 'NowTransformed practice night',
    description: [n.cancelledAt ? 'This practice night is cancelled.' : `Practice night with ${host}.`, link ? `Join: ${link}` : `Where: ${n.place}`].join('\n'),
    url: link,
    location: link ? null : n.place,
    sequence: n.calendarSequence,
    prodId: 'Practice night',
  })
  return new NextResponse(ics, { headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'attachment; filename="practice-night.ics"', 'Cache-Control': 'no-store' } })
}
