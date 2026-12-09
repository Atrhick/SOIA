'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { BookOpen, FolderOpen, Search, ArrowRight, Eye } from 'lucide-react'
import { filterArticles, resultCountText, type KBSearchArticle } from '@/lib/knowledge-base/search'

type KBCategoryLink = { id: string; name: string; slug: string; count: number }

/** How many articles the page shows before anyone searches. */
const RECENT_COUNT = 10

/**
 * Knowledge base home for coaches and ambassadors: search (title, excerpt, body, tags), categories and articles.
 * Articles arrive newest first; with no search only the most recent ones show.
 */
export function KnowledgeBaseBrowser({
  basePath,
  categories,
  articles,
}: {
  /** "/coach/knowledge-base" or "/ambassador/knowledge-base". */
  basePath: string
  categories: KBCategoryLink[]
  articles: KBSearchArticle[]
}) {
  const [query, setQuery] = useState('')
  const searching = query.trim().length > 0
  const matches = useMemo(() => filterArticles(articles, query), [articles, query])
  const shown = searching ? matches : articles.slice(0, RECENT_COUNT)

  return (
    <>
      <Card>
        <CardContent className="pt-6">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-500" aria-hidden="true" />
            <label htmlFor="kb-search" className="sr-only">Search articles</label>
            <Input
              id="kb-search"
              type="search"
              placeholder="Search articles..."
              className="pl-10 h-12"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-describedby="kb-search-status"
            />
          </div>
          <p id="kb-search-status" role="status" aria-live="polite" className={searching ? 'mt-3 text-sm text-gray-700' : 'sr-only'}>
            {searching ? resultCountText(matches.length) : ''}
          </p>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="lg:col-span-1">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg flex items-center gap-2">
                <FolderOpen className="h-5 w-5" aria-hidden="true" />
                Categories
              </CardTitle>
            </CardHeader>
            <CardContent>
              {categories.length === 0 ? (
                <p className="text-sm text-gray-600 text-center py-4">No categories available</p>
              ) : (
                <div className="space-y-2">
                  {categories.map((category) => (
                    <Link
                      key={category.id}
                      href={`${basePath}/category/${category.slug}`}
                      className="flex items-center justify-between p-3 rounded-lg hover:bg-gray-50 transition-colors"
                    >
                      <span className="font-medium">{category.name}</span>
                      <Badge variant="secondary">{category.count}</Badge>
                    </Link>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg flex items-center gap-2">
                <BookOpen className="h-5 w-5" aria-hidden="true" />
                {searching ? 'Search results' : 'Recent Articles'}
              </CardTitle>
              <CardDescription>
                {searching ? `Articles matching "${query.trim()}"` : 'Latest published articles'}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {shown.length === 0 ? (
                <div className="text-center py-12">
                  <BookOpen className="h-12 w-12 text-gray-300 mx-auto mb-4" aria-hidden="true" />
                  {searching ? (
                    <>
                      <p className="font-medium text-gray-900">No articles match your search</p>
                      <p className="mt-1 text-sm text-gray-600">Try a different word, or browse the categories.</p>
                      <button
                        type="button"
                        onClick={() => setQuery('')}
                        className="mt-4 text-sm font-medium text-primary-700 underline hover:text-primary-800"
                      >
                        Clear search
                      </button>
                    </>
                  ) : (
                    <p className="text-gray-600">No articles available yet</p>
                  )}
                </div>
              ) : (
                <ul className="space-y-4">
                  {shown.map((article) => (
                    <li key={article.id}>
                      <Link
                        href={`${basePath}/${article.slug}`}
                        className="block p-4 rounded-lg border hover:border-primary hover:bg-gray-50 transition-colors"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <h3 className="font-semibold text-gray-900 mb-1 break-words">{article.title}</h3>
                            {article.excerpt && <p className="text-sm text-gray-600 line-clamp-2">{article.excerpt}</p>}
                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-2 text-xs text-gray-600">
                              {article.categoryName && (
                                <span className="flex items-center gap-1">
                                  <FolderOpen className="h-3 w-3" aria-hidden="true" />
                                  {article.categoryName}
                                </span>
                              )}
                              <span className="flex items-center gap-1">
                                <Eye className="h-3 w-3" aria-hidden="true" />
                                {article.viewCount} views
                              </span>
                            </div>
                          </div>
                          <ArrowRight className="h-5 w-5 shrink-0 text-gray-400" aria-hidden="true" />
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  )
}
