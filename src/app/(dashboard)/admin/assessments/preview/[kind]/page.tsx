import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { interestReplier, inviterIdBySlug, previewDefault, versionById } from '@/lib/interests/server'
import { SAMPLE_PEOPLE } from '@/lib/interests/samples'
import { InterestFlow } from '@/components/interests/interest-flow'

export const dynamic = 'force-dynamic'

/** Admin preview of any version (drafts too), exactly as a visitor sees it, as anyone's link. Admins only, never while viewing as someone. */
export default async function InterestPreview({ params, searchParams }: { params: { kind: string }; searchParams: { v?: string; slug?: string } }) {
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN' || session.user.isImpersonating) redirect('/login')
  const kind = params.kind === 'young' || params.kind === 'coach' ? params.kind : null
  if (!kind) notFound()
  const v = typeof searchParams.v === 'string' && searchParams.v ? await versionById(kind, searchParams.v) : await previewDefault(kind)
  if (!v) notFound()
  const slug = typeof searchParams.slug === 'string' && searchParams.slug.trim() ? searchParams.slug.trim().slice(0, 120) : null
  const who = await interestReplier(kind, await inviterIdBySlug(slug))
  // The links to the other assessment (coaches, under 18) open the other preview (same link), never the public page.
  const q = slug ? `?slug=${encodeURIComponent(slug)}` : ''
  const links = { young: `/admin/assessments/preview/young${q}`, coach: `/admin/assessments/preview/coach${q}` }
  return (
    <div className="-mx-4 space-y-3 sm:-mx-6">
      <div className="flex flex-wrap items-center gap-3 px-4 sm:px-6">
        <Link href="/admin/assessments" className="text-sm font-medium text-primary-700 underline">Back to Assessments</Link>
        <span className="text-sm text-gray-700">
          {slug ? (who.person ? `As ${who.person.first}'s link (${who.replyBy === 'COACH' ? 'they would reply' : 'the team would reply'}).` : `"${slug}" shows the team version.`) : 'Team version (no link).'}
        </span>
      </div>
      <div className="bg-white text-[#101a2b]">
        <InterestFlow kind={kind} content={v.content} versionId={v.id} versionNumber={v.number} slug={who.person ? slug : null} via={null} person={who.person} replyBy={who.replyBy} preview={{ samples: SAMPLE_PEOPLE[kind], links }} />
      </div>
    </div>
  )
}
