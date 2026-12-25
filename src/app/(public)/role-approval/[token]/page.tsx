import type { Metadata } from 'next'
import { loadApprovalPage } from '@/lib/get-involved/role-approval'
import { RoleApprovalClient } from './role-approval-client'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Your okay for the role | NowTransformed', robots: { index: false } }

/** Release B: the parent reads the role and terms and says yes or no. Opening the page changes nothing. */
export default async function RoleApprovalPage({ params }: { params: { token: string } }) {
  const page = await loadApprovalPage(params.token)
  if (page.kind === 'OPEN') return <RoleApprovalClient token={params.token} page={page} />
  const msg = page.kind === 'APPROVED'
    ? { title: 'Thank you. You already said yes.', body: `${page.childFirst} can carry on and finish joining. We've emailed them.` }
    : page.kind === 'DECLINED'
      ? { title: 'You said no', body: `Thank you for letting us know. ${page.childFirst} won't get a login for this role. Nothing has been deleted.` }
      : page.kind === 'EXPIRED'
        ? { title: 'This link has expired', body: `${page.childFirst} or the person who ran the call can send you a new one.` }
        : { title: 'This link is no longer valid', body: 'It may have been replaced by a newer link, or the role has changed. Please use the latest email we sent you.' }
  const host = page.host ?? null
  return (
    <div className="max-w-lg mx-auto bg-white border border-gray-200 rounded-2xl p-8 text-center" role="status">
      <h1 className="text-2xl font-bold text-gray-900">{msg.title}</h1>
      <p className="mt-3 text-gray-600">{msg.body}</p>
      {page.kind === 'APPROVED' && page.coachWait && <p className="mt-3 text-gray-600">{page.coachWait}</p>}
      {host && (
        <p className="mt-3 text-gray-600 break-words">
          {page.kind === 'APPROVED' ? 'Changed your mind, or have a question? ' : 'Questions? '}Contact {host.name} at{' '}
          <a href={`mailto:${host.email}`} className="font-semibold text-primary-700 underline break-all">{host.email}</a>.
        </p>
      )}
    </div>
  )
}
