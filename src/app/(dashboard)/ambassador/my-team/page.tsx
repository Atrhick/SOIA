import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { myTeam } from '@/lib/get-involved/queries'
import { invitePageOff, userDisplayName } from '@/lib/get-involved/server'
import { InvitePageGate } from '@/components/get-involved/invite-page-gate'
import { MyTeamClient } from '@/components/get-involved/my-team-client'
import { viewerHidesEmails } from '@/lib/messaging/email-privacy-server'

export const dynamic = 'force-dynamic'

export default async function AmbassadorMyTeamPage() {
  const session = await auth()
  if (!session || session.user.role !== 'AMBASSADOR') redirect('/login')
  if (await invitePageOff(session.user.id)) return <InvitePageGate>{null}</InvitePageGate>
  const [raw, name, hideEmails] = await Promise.all([
    myTeam(session.user.id, 'AMBASSADOR'),
    userDisplayName(session.user.id),
    viewerHidesEmails(session.user),
  ])
  // Safeguarding: an ambassador under 18 never gets another person's email (display-name.ts).
  const data = hideEmails ? { ...raw, members: raw.members.map((m) => ({ ...m, email: '' })) } : raw
  return <MyTeamClient data={data} rankLabel="ambassadors" firstName={name?.first ?? ''} oneADayPath="/ambassador/one-a-day" />
}
