import { notFound, redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { getKBCategories } from '@/lib/actions/knowledge-base'
import { ArticleEditor } from '@/app/(dashboard)/admin/knowledge-base/article-editor'

export const dynamic = 'force-dynamic'

/**
 * Edit one article (any status: draft, published or archived). Saving goes through updateKBArticle and then
 * back to the list, so a changed slug never leaves the admin on a dead /<old-slug>/edit link.
 */
export default async function EditArticlePage({ params }: { params: { slug: string } }) {
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN') {
    redirect('/login')
  }

  const slug = decodeURIComponent(params.slug)
  const [article, categoriesResult] = await Promise.all([
    slug.length <= 300
      ? prisma.kBArticle.findUnique({
          where: { slug },
          select: {
            id: true,
            title: true,
            slug: true,
            content: true,
            excerpt: true,
            status: true,
            categoryId: true,
            tags: true,
            allowedRoles: true,
          },
        })
      : null,
    getKBCategories(),
  ])
  if (!article) notFound()

  const categories =
    categoriesResult.categories?.map((cat) => ({ id: cat.id, name: cat.name, slug: cat.slug })) || []

  return (
    <div className="space-y-6">
      <div className="min-w-0">
        <h1 className="break-words text-2xl font-bold text-gray-900">Edit article</h1>
        <p className="text-gray-600">{article.title}</p>
      </div>

      <ArticleEditor categories={categories} article={article} />
    </div>
  )
}
