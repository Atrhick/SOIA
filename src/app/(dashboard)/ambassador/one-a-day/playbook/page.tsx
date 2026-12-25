import { InvitePageGate } from '@/components/get-involved/invite-page-gate'
import { PlaybookPage } from '@/components/get-involved/playbook/playbook-page'

export const dynamic = 'force-dynamic'

export default function Page({ searchParams }: { searchParams: { program?: string } }) {
  return <InvitePageGate><PlaybookPage role="AMBASSADOR" programParam={typeof searchParams.program === 'string' ? searchParams.program : undefined} /></InvitePageGate>
}
