import { notFound, redirect } from 'next/navigation'
import { deskGate, deskShell } from '@/lib/event-plans/desk-server'
import { DeskApp } from '@/components/event-desk/desk-app'

export const dynamic = 'force-dynamic'

/**
 * /desk/[planId]: the Check-in desk (SPEC P3-7). Server checks when online: the flag, a session (else sign-in with
 * the desk as the way back), plan access, FULL or DESK guest access, not an under-18, not viewing as someone else;
 * otherwise a 404. The HTML holds only the plan id, the event name and day, the viewer's first name and the
 * safeguarding lead's name: the service worker may keep this page, so it never carries guest data.
 */
export default async function DeskPage({ params }: { params: { planId: string } }) {
  const planId = String(params.planId ?? '').slice(0, 64)
  const gate = await deskGate(planId)
  if (gate.kind === 'unauthorized') redirect(`/login?callbackUrl=${encodeURIComponent(`/desk/${planId}`)}`)
  if (gate.kind !== 'ok') notFound()
  const shell = await deskShell(gate.ctx)
  return <DeskApp shell={shell} />
}
