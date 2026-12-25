import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { loadResults } from '@/components/get-involved/results/results-data'
import { ResultsView } from '@/components/get-involved/results/results-view'
import { InvitePageGate } from '@/components/get-involved/invite-page-gate'
import { invitePageOff } from '@/lib/get-involved/server'

export const dynamic = 'force-dynamic'

/** One-A-Day: "Your results": how it's going and the one next step. */
export default async function MyResultsPage() {
  const session = await auth()
  if (!session || session.user.role !== 'AMBASSADOR') redirect('/login')
  // Release B: checked before loading, so no monthly group place is made for them either.
  if (await invitePageOff(session.user.id)) return <InvitePageGate>{null}</InvitePageGate>
  const data = await loadResults(session.user.id, 'AMBASSADOR')
  return <ResultsView data={data} role="AMBASSADOR" />
}
