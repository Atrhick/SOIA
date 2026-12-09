import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { getKBCategories, getKBArticles } from '@/lib/actions/knowledge-base'
import { isFeatureEnabled } from '@/lib/actions/feature-config'
import { BookOpen } from 'lucide-react'
import { KnowledgeBaseBrowser } from '@/components/knowledge-base/kb-browser'
import { plainText } from '@/lib/knowledge-base/search'

export default async function AmbassadorKnowledgeBasePage() {
  const session = await auth()

  if (!session || session.user.role !== 'AMBASSADOR') {
    redirect('/login')
  }

  // Check if feature is enabled
  const featureEnabled = await isFeatureEnabled('KNOWLEDGE_BASE', 'AMBASSADOR', session.user.id)
  if (!featureEnabled) {
    return (
      <div className="flex items-center justify-center h-[60vh]">
        <div className="text-center">
          <BookOpen className="h-12 w-12 text-gray-300 mx-auto mb-4" />
          <h1 className="text-xl font-semibold text-gray-900">Knowledge base</h1>
          <p className="text-gray-600 mt-2">This feature is not currently enabled.</p>
        </div>
      </div>
    )
  }

  // Every article this person may read (newest first; the actions take the role from the session), so the
  // search covers them all, not just the recent ten.
  const [categoriesResult, articlesResult] = await Promise.all([
    getKBCategories(),
    getKBArticles(),
  ])

  const categories = (categoriesResult.categories || []).map((c) => ({
    id: c.id,
    name: c.name,
    slug: c.slug,
    count: c._count.articles,
  }))
  const articles = (articlesResult.articles || []).map((a) => ({
    id: a.id,
    title: a.title,
    slug: a.slug,
    excerpt: a.excerpt,
    body: plainText(a.content),
    tags: a.tags,
    categoryName: a.category?.name ?? null,
    viewCount: a.viewCount,
  }))

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Knowledge base</h1>
        <p className="text-gray-600">
          Browse articles and resources to help you grow
        </p>
      </div>

      <KnowledgeBaseBrowser basePath="/ambassador/knowledge-base" categories={categories} articles={articles} />
    </div>
  )
}
