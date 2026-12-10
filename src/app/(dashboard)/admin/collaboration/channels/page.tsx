import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { getChannels } from '@/lib/actions/collaboration'
import { ChannelsAdminClient } from './channels-admin-client'

export default async function AdminChannelsPage({
  searchParams,
}: {
  searchParams?: { channel?: string | string[] }
}) {
  const session = await auth()

  if (!session || session.user.role !== 'ADMIN') {
    redirect('/login')
  }

  const channelsResult = await getChannels()
  const channels = channelsResult.channels || []

  return (
    <ChannelsAdminClient
      channels={channels}
      userId={session.user.id}
      initialChannelId={typeof searchParams?.channel === 'string' ? searchParams.channel : null}
    />
  )
}
