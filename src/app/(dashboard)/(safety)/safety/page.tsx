import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { loadSafetyPage } from '@/lib/coach-path/safety-page-server'
import { SafetyPageView } from '@/components/coach-path/safety-page-view'
import { RosPrintButton } from '@/components/event-plans/ros-print-button'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'What a coach may never do' }

/**
 * "What a coach may never do, and who to tell" (Release 3). Lives in the (safety) route group, outside the role
 * loading.tsx boundaries, so an unpublished page is a real 404. Until an admin publishes it, only admins can open
 * it (as a preview with a banner); everyone else gets a 404 and has no link to it.
 */
export default async function SafetyPage() {
  const session = await auth()
  if (!session) redirect('/login')
  const page = await loadSafetyPage()
  const isAdmin = session.user.role === 'ADMIN'
  if (!page.publishedAt && !isAdmin) notFound()

  return (
    <div className="space-y-4">
      {/* Printing leaves out the app's header, sidebar and banners: one or two sheets of just the page. */}
      <style>{`@media print { header, aside, nav, [data-print-hide] { display: none !important; } main { margin: 0 !important; padding: 0 !important; } body { background: #fff !important; } @page { margin: 14mm; } }`}</style>
      {!page.publishedAt && (
        <p data-print-hide className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          Not published. Only admins can see this preview.{' '}
          <Link href="/admin/coach-path/safety" className="font-semibold underline">Edit or publish it</Link>
        </p>
      )}
      <div className="rounded-2xl border border-gray-200 bg-white p-4 sm:p-8 print:border-0 print:p-0">
        <SafetyPageView page={page} />
      </div>
      <div data-print-hide className="flex flex-wrap gap-3">
        <RosPrintButton />
      </div>
    </div>
  )
}
