import { InvitePageGate } from '@/components/get-involved/invite-page-gate'
import { FollowUpsPage } from '@/components/get-involved/share-kit/follow-ups-page'

export const dynamic = 'force-dynamic'

export default function Page() {
  return <InvitePageGate><FollowUpsPage role="AMBASSADOR" /></InvitePageGate>
}
