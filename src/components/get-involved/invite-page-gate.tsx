import { auth } from '@/lib/auth'
import { invitePageOff } from '@/lib/get-involved/server'
import { INVITE_PAGE_OFF } from '@/lib/get-involved/role-approval-core'

/**
 * Release B: wraps the ambassador invite tools (Invite, Follow-ups, Playbook, Invite profile). For a
 * 17-and-under whose parent didn't turn the public invite page on, shows a short note instead.
 */
export async function InvitePageGate({ children }: { children: React.ReactNode }) {
  const session = await auth()
  if (session?.user?.id && (await invitePageOff(session.user.id))) {
    return (
      <div className="max-w-2xl bg-white border border-gray-200 rounded-xl p-6 space-y-2">
        <h1 className="text-xl font-bold text-gray-900">Invites</h1>
        <p className="text-gray-700">{INVITE_PAGE_OFF}</p>
        <p className="text-sm text-gray-600">You can still talk to your coach and join your group. Those don&apos;t need an invite page.</p>
      </div>
    )
  }
  return <>{children}</>
}
