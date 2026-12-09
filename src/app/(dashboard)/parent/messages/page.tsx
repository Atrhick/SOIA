import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { getDirectMessages, getUsersForDM } from '@/lib/actions/collaboration'
import { MessagesAmbassadorClient } from '../../ambassador/collaboration/messages/messages-ambassador-client'

/**
 * A parent's conversations: only the ones they were added to (an adult talking privately with their under-18
 * child adds them automatically). getDirectMessages lists by membership. New conversations: only their own
 * child's coach and the admin team (getUsersForDM, enforced again in getOrCreateDirectMessage).
 */
export default async function ParentMessagesPage() {
  const session = await auth()

  if (!session || session.user.role !== 'PARENT') {
    redirect('/login')
  }

  const [dmResult, usersResult] = await Promise.all([getDirectMessages(), getUsersForDM()])
  const directMessages = (dmResult.directMessages || []).map(dm => ({
    ...dm,
    participants: dm.participants.filter((p): p is NonNullable<typeof p> => p !== null),
  }))

  return (
    <MessagesAmbassadorClient
      directMessages={directMessages}
      availableUsers={usersResult.users || []}
      userId={session.user.id}
      title="Messages"
      intro="These are the conversations you have been added to as a parent. You can read everything here and reply at any time. You can also start a conversation with your child's coach or the admin team."
    />
  )
}
