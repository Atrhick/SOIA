import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { adminPracticeData } from '@/lib/coach-path/practice-nights-server'
import { PRACTICE_NIGHTS_ON } from '@/lib/package-b-switch'
import { PracticeNightsAdmin } from './practice-nights-client'

export const dynamic = 'force-dynamic'

/** Practice nights (Package B): coaches waiting at the top, then upcoming nights, then the last 30 days. Admins only. */
export default async function PracticeNightsPage() {
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN') redirect('/login')
  if (!PRACTICE_NIGHTS_ON) notFound()
  const data = await adminPracticeData()
  return (
    <div className="space-y-6 max-w-5xl">
      <nav aria-label="Breadcrumb" className="text-sm">
        <ol className="flex flex-wrap items-center gap-1.5 text-gray-600">
          <li><Link href="/admin/coach-path" className="font-semibold text-primary-700 hover:underline">Coach path</Link></li>
          <li aria-hidden>/</li>
          <li aria-current="page" className="font-semibold text-gray-900">Practice nights</li>
        </ol>
      </nav>
      <div className="min-w-0">
        <h1 className="text-2xl font-bold text-gray-900">Practice nights</h1>
        <p className="text-gray-600">Box 3 of the coach path. Pick a time, a host and the coaches. The host marks Done or Second try afterwards.</p>
      </div>
      <PracticeNightsAdmin data={data} me={session.user.id} readOnly={!!session.user.isImpersonating} />
    </div>
  )
}
