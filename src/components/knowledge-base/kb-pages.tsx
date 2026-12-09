import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { ArrowLeft, BookOpen, Eye, FileText, FolderOpen } from 'lucide-react'
import { auth } from '@/lib/auth'
import { isFeatureEnabled } from '@/lib/actions/feature-config'
import { getKBArticleBySlug, getKBCategoryBySlug } from '@/lib/actions/knowledge-base'
import { FeatureDisabled } from '@/components/ui/feature-disabled'
import { LessonMarkdown } from '@/components/learning/course/lesson-markdown'

type KBRole = 'COACH' | 'AMBASSADOR'
const basePathFor = (role: KBRole) => (role === 'COACH' ? '/coach/knowledge-base' : '/ambassador/knowledge-base')

/** Sign-in + role + KNOWLEDGE_BASE gate shared by the article and category pages. Null = show the page. */
async function gate(role: KBRole) {
  const session = await auth()
  if (!session || session.user.role !== role) redirect('/login')
  const on = await isFeatureEnabled('KNOWLEDGE_BASE', role, session.user.id)
  return on ? null : <FeatureDisabled title="Knowledge base" icon={BookOpen} />
}

function BackLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className="inline-flex min-h-[44px] items-center gap-2 text-sm font-medium text-primary-700 hover:text-primary-800 hover:underline">
      <ArrowLeft className="h-4 w-4" aria-hidden="true" />
      {label}
    </Link>
  )
}

/** The friendly "not found" page, shown by each KB route's not-found.tsx (the response is a real 404). */
export function KBNotFound({ what, role }: { what: 'Article' | 'Category'; role: KBRole }) {
  const basePath = basePathFor(role)
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <BackLink href={basePath} label="Back to the Knowledge base" />
      <div className="rounded-lg border border-gray-200 bg-white p-6 text-center">
        <BookOpen className="mx-auto mb-3 h-10 w-10 text-gray-300" aria-hidden="true" />
        <h1 className="text-xl font-semibold text-gray-900">{what} not found</h1>
        <p className="mt-2 text-gray-600">It may have been moved or removed, or it isn&apos;t available to you.</p>
      </div>
    </div>
  )
}

const dateLabel = (d: Date | null) =>
  d ? new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(d) : null

/** /coach|ambassador/knowledge-base/[slug]: one article, if the viewer may read it. */
export async function KBArticlePage({ role, slug }: { role: KBRole; slug: string }) {
  const disabled = await gate(role)
  if (disabled) return disabled
  const basePath = basePathFor(role)
  const r = await getKBArticleBySlug(slug)
  if (!('article' in r) || !r.article) notFound()
  const a = r.article
  const updated = dateLabel(a.publishedAt ?? a.updatedAt)

  return (
    <article className="mx-auto max-w-3xl space-y-4">
      <BackLink
        href={a.category ? `${basePath}/category/${a.category.slug}` : basePath}
        label={a.category ? `Back to ${a.category.name}` : 'Back to the Knowledge base'}
      />
      <header className="space-y-2">
        <h1 className="break-words text-2xl font-bold text-gray-900">{a.title}</h1>
        {a.excerpt && <p className="text-gray-600">{a.excerpt}</p>}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-gray-600">
          {a.category && (
            <Link href={`${basePath}/category/${a.category.slug}`} className="inline-flex items-center gap-1 hover:underline">
              <FolderOpen className="h-4 w-4" aria-hidden="true" />
              {a.category.name}
            </Link>
          )}
          {updated && <span>Updated {updated}</span>}
          <span className="inline-flex items-center gap-1">
            <Eye className="h-4 w-4" aria-hidden="true" />
            {a.viewCount + 1} views
          </span>
        </div>
      </header>
      <div className="min-w-0 rounded-lg border border-gray-200 bg-white p-4 sm:p-6">
        <LessonMarkdown content={a.content} className="break-words" />
      </div>
      {a.tags.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label="Tags">
          {a.tags.map((t) => (
            <li key={t} className="rounded-full bg-gray-100 px-3 py-1 text-sm text-gray-700">{t}</li>
          ))}
        </ul>
      )}
    </article>
  )
}

/** /coach|ambassador/knowledge-base/category/[slug]: a category's readable articles and sub-categories. */
export async function KBCategoryPage({ role, slug }: { role: KBRole; slug: string }) {
  const disabled = await gate(role)
  if (disabled) return disabled
  const basePath = basePathFor(role)
  const r = await getKBCategoryBySlug(slug)
  if (!('category' in r) || !r.category) notFound()
  const c = r.category

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <BackLink
        href={c.parent ? `${basePath}/category/${c.parent.slug}` : basePath}
        label={c.parent ? `Back to ${c.parent.name}` : 'Back to the Knowledge base'}
      />
      <div>
        <h1 className="break-words text-2xl font-bold text-gray-900">{c.name}</h1>
        {c.description && <p className="mt-1 text-gray-600">{c.description}</p>}
      </div>

      {c.children.length > 0 && (
        <section aria-labelledby="kb-subcats" className="space-y-2">
          <h2 id="kb-subcats" className="text-lg font-semibold text-gray-900">Sub-categories</h2>
          <ul className="space-y-2">
            {c.children.map((ch) => (
              <li key={ch.id}>
                <Link href={`${basePath}/category/${ch.slug}`} className="flex min-h-[44px] items-center justify-between gap-3 rounded-lg border border-gray-200 bg-white p-3 hover:bg-gray-50">
                  <span className="flex min-w-0 items-center gap-2 font-medium text-gray-900">
                    <FolderOpen className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className="break-words">{ch.name}</span>
                  </span>
                  <span className="shrink-0 text-sm text-gray-600">{ch._count.articles} {ch._count.articles === 1 ? 'article' : 'articles'}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="kb-cat-articles" className="space-y-2">
        <h2 id="kb-cat-articles" className="text-lg font-semibold text-gray-900">Articles</h2>
        {c.articles.length === 0 ? (
          <p className="rounded-lg border border-gray-200 bg-white p-6 text-center text-gray-600">No articles in this category yet.</p>
        ) : (
          <ul className="space-y-3">
            {c.articles.map((a) => (
              <li key={a.id}>
                <Link href={`${basePath}/${a.slug}`} className="block rounded-lg border border-gray-200 bg-white p-4 hover:bg-gray-50">
                  <span className="flex items-start gap-2">
                    <FileText className="mt-0.5 h-4 w-4 shrink-0 text-gray-500" aria-hidden="true" />
                    <span className="min-w-0">
                      <span className="block break-words font-semibold text-gray-900">{a.title}</span>
                      {a.excerpt && <span className="mt-1 block text-sm text-gray-600 line-clamp-2">{a.excerpt}</span>}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
