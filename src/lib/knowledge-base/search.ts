/** Knowledge base search for coaches and ambassadors (client-side; pure, tested in search.test.ts). */

export type KBSearchArticle = {
  id: string
  title: string
  slug: string
  excerpt: string | null
  /** Article body as plain text (markdown and tags stripped), used only for matching. */
  body: string
  tags: string[]
  categoryName: string | null
  viewCount: number
}

/** Markdown/HTML body -> plain words, so a search for "goal setting" doesn't miss "**goal** setting". */
export function plainText(content: string): string {
  return content
    .replace(/<[^>]*>/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#*_`>~|-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Articles whose title, excerpt, body or tags contain every word of the query (any case). Empty query = all. */
export function filterArticles<T extends KBSearchArticle>(articles: T[], query: string): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return articles
  return articles.filter((a) => {
    const hay = `${a.title} ${a.excerpt ?? ''} ${a.body} ${a.tags.join(' ')}`.toLowerCase()
    return words.every((w) => hay.includes(w))
  })
}

/** "3 articles found" / "1 article found" / "No articles found". */
export function resultCountText(n: number): string {
  if (n === 0) return 'No articles found'
  return `${n} article${n === 1 ? '' : 's'} found`
}
