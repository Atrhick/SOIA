import { InvitePageGate } from '@/components/get-involved/invite-page-gate'
import { InviteProfilePage } from '@/components/get-involved/invite-profile/invite-profile-page'

export const dynamic = 'force-dynamic'

export default function Page() {
  return <InvitePageGate><InviteProfilePage role="AMBASSADOR" /></InvitePageGate>
}
