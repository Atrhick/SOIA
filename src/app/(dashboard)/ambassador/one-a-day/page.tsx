import { InvitePageGate } from '@/components/get-involved/invite-page-gate'
import { OneADayPage } from '@/components/get-involved/share-kit/one-a-day-page'

export const dynamic = 'force-dynamic'

export default function Page() {
  return <InvitePageGate><OneADayPage role="AMBASSADOR" /></InvitePageGate>
}
