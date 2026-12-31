import { notFound, redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { INTERESTS_STAGE_2 } from '@/lib/interests-switch'
import { kindFromDb, type InterestContent } from '@/lib/interests/content'
import { userDisplayName } from '@/lib/get-involved/server'
import { InterestEditor } from './editor-client'

export const dynamic = 'force-dynamic'

/** Stage 2: edit the words of a draft (admins only, never while viewing as someone). */
export default async function EditInterestDraft({ params }: { params: { id: string } }) {
  if (!INTERESTS_STAGE_2) notFound()
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN' || session.user.isImpersonating) redirect('/login')
  const v = await prisma.interestVersion.findUnique({ where: { id: params.id } })
  if (!v) notFound()
  if (v.status !== 'DRAFT') redirect('/admin/assessments')
  const by = v.updatedById ? await userDisplayName(v.updatedById).catch(() => null) : null
  return (
    <InterestEditor
      kind={kindFromDb(v.kind)}
      id={v.id}
      number={v.number}
      revision={v.revision}
      content={v.content as unknown as InterestContent}
      lastSaved={{ by: by?.full || by?.email || null, at: v.updatedAt.toISOString() }}
    />
  )
}
