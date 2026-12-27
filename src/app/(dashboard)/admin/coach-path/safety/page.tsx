import Link from 'next/link'
import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { loadSafetyPage } from '@/lib/coach-path/safety-page-server'
import { SafetyEditor } from './safety-editor'

export const dynamic = 'force-dynamic'

export default async function SafetyPageAdmin() {
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN') redirect('/login')
  const page = await loadSafetyPage()
  const by = page.publishedById
    ? await prisma.user.findUnique({ where: { id: page.publishedById }, select: { email: true, coachProfile: { select: { firstName: true, lastName: true } } } })
    : null
  const byName = by ? ([by.coachProfile?.firstName, by.coachProfile?.lastName].filter(Boolean).join(' ') || by.email) : null

  return (
    <div className="space-y-5">
      <div>
        <Link href="/admin/coach-path" className="text-sm font-medium text-primary-700 underline">Back to Coach path</Link>
        <h1 className="mt-2 text-2xl font-bold text-gray-900">Safety page</h1>
        <p className="mt-1 text-sm text-gray-700">
          &ldquo;What a coach may never do, and who to tell&rdquo; for ambassadors, parents and coaches. While it&apos;s unpublished nobody but
          admins can see it, and there&apos;s no link to it.
        </p>
      </div>
      <SafetyEditor
        initial={{ text: page.text, contactName: page.contactName, contactPhone: page.contactPhone, backupName: page.backupName, backupPhone: page.backupPhone }}
        publishedAt={page.publishedAt}
        publishedBy={byName}
        viewingAs={!!session.user.isImpersonating}
      />
    </div>
  )
}
