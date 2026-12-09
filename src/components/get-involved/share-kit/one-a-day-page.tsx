import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { TaskHeader } from '@/components/ui/kit/task-header'
import { WeeklyProgress } from '@/components/get-involved/weekly-progress'
import { InviteClient } from '@/components/get-involved/invite/invite-client'
import { loadInvitePage } from './data'
import { OneADayNav } from './one-a-day-nav'

/** One-A-Day "Invite" for coaches and ambassadors: invite someone today, in under a minute. */
export async function OneADayPage({ role }: { role: 'COACH' | 'AMBASSADOR' }) {
  const session = await auth()
  if (!session || session.user.role !== role) redirect('/login')
  const base = role === 'COACH' ? '/coach' : '/ambassador'
  const data = await loadInvitePage(session.user.id, role)

  return (
    <div className="mx-auto max-w-3xl space-y-5 pb-24">
      <OneADayNav role={role} current="invite" followUpsDue={data.followUpsDue} />
      <TaskHeader
        title="Invite someone today"
        doThis="Email an invite, or copy a message to send yourself."
        aside={<WeeklyProgress w={data.week} variant="compact" />}
      />
      <InviteClient data={data} profileHref={`${base}/invite-profile`} />
    </div>
  )
}
