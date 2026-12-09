import { describe, it, expect, vi, beforeEach } from 'vitest'
import { getKBArticles, getKBArticleBySlug, getKBCategories, getKBCategoryBySlug } from './knowledge-base'

type Cat = { id: string; slug: string; name: string; allowedRoles: string[]; parent?: { name: string; slug: string; allowedRoles: string[] } | null }
type Art = { id: string; slug: string; title: string; content: string; tags: string[]; status: string; allowedRoles: string[]; categoryId: string | null }

const { state, db } = vi.hoisted(() => {
  const state: { session: { user: { id: string; role: string } } | null; articles: Art[]; categories: Cat[] } = { session: null, articles: [], categories: [] }
  // A tiny stand-in for Prisma's where: only the fields these actions use.
  const matches = (a: Art, w: Record<string, unknown>): boolean => {
    if (w.status !== undefined && a.status !== w.status) return false
    if (w.categoryId !== undefined && a.categoryId !== w.categoryId) return false
    const ar = w.allowedRoles as { has?: string } | undefined
    if (ar?.has !== undefined && !a.allowedRoles.includes(ar.has)) return false
    if (Array.isArray(w.OR)) {
      const ok = (w.OR as Record<string, { contains?: string; has?: string }>[]).some((c) =>
        (c.title?.contains && a.title.toLowerCase().includes(c.title.contains.toLowerCase())) ||
        (c.content?.contains && a.content.toLowerCase().includes(c.content.contains.toLowerCase())) ||
        (c.tags?.has && a.tags.includes(c.tags.has)))
      if (!ok) return false
    }
    return true
  }
  const db = {
    kBArticle: {
      findMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) => state.articles.filter((a) => matches(a, where))),
      findUnique: vi.fn(async ({ where }: { where: { slug: string } }) => state.articles.find((a) => a.slug === where.slug) ?? null),
      update: vi.fn(async () => ({})),
    },
    kBCategory: {
      findMany: vi.fn(async (_args: unknown) => [] as unknown[]),
      // Returns the category with its articles filtered by the include's where, like Prisma would.
      findUnique: vi.fn(async ({ where, include }: { where: { slug: string }; include: { articles: { where: Record<string, unknown> } } }) => {
        const c = state.categories.find((x) => x.slug === where.slug)
        if (!c) return null
        return { ...c, children: [], parent: c.parent ?? null, articles: state.articles.filter((a) => a.categoryId === c.id && matches(a, include.articles.where)) }
      }),
    },
  }
  return { state, db }
})
vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => state.session) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ default: db, prisma: db }))

const art = (id: string, status: string, allowedRoles: string[]): Art => ({
  id, slug: id, title: `Article ${id}`, content: 'Body text', tags: [], status, allowedRoles, categoryId: null,
})

beforeEach(() => {
  vi.clearAllMocks()
  state.articles = [
    art('pub-all', 'PUBLISHED', ['ADMIN', 'COACH', 'AMBASSADOR']),
    art('pub-admin', 'PUBLISHED', ['ADMIN']),
    art('pub-amb', 'PUBLISHED', ['AMBASSADOR']),
    art('draft-all', 'DRAFT', ['ADMIN', 'COACH', 'AMBASSADOR']),
    art('archived-coach', 'ARCHIVED', ['COACH']),
  ].map((a) => ({ ...a, categoryId: 'cat-all' }))
  state.categories = [
    { id: 'cat-all', slug: 'cat-all', name: 'Everyone', allowedRoles: ['ADMIN', 'COACH', 'AMBASSADOR'], parent: { name: 'Admins', slug: 'cat-admin', allowedRoles: ['ADMIN'] } },
    { id: 'cat-admin', slug: 'cat-admin', name: 'Admins', allowedRoles: ['ADMIN'] },
  ]
})

const ids = (r: { articles?: { id: string }[] }) => (r.articles ?? []).map((a) => a.id).sort()

describe('knowledge base read actions', () => {
  it('refuses anyone signed out', async () => {
    state.session = null
    expect(await getKBArticles()).toEqual({ error: 'Unauthorized' })
    expect(await getKBCategories()).toEqual({ error: 'Unauthorized' })
    expect(await getKBArticleBySlug('pub-all')).toEqual({ error: 'Unauthorized' })
    expect(db.kBArticle.findMany).not.toHaveBeenCalled()
    expect(db.kBArticle.findUnique).not.toHaveBeenCalled()
  })

  it('a coach only gets published articles for coaches, whatever they ask for', async () => {
    state.session = { user: { id: 'c1', role: 'COACH' } }
    expect(ids(await getKBArticles())).toEqual(['pub-all'])
    expect(ids(await getKBArticles({ status: 'DRAFT' }))).toEqual(['pub-all'])
    expect(ids(await getKBArticles({ status: 'ARCHIVED' }))).toEqual(['pub-all'])
    // An old caller (or a tampered request) sending role: 'ADMIN' is ignored.
    expect(ids(await getKBArticles({ role: 'ADMIN', status: 'DRAFT' } as never))).toEqual(['pub-all'])
    expect(ids(await getKBArticles({ search: 'Article' }))).toEqual(['pub-all'])
  })

  it('a coach cannot open drafts, archived, admin-only or ambassador-only articles by slug', async () => {
    state.session = { user: { id: 'c1', role: 'COACH' } }
    for (const slug of ['draft-all', 'archived-coach', 'pub-admin', 'pub-amb', 'missing']) {
      expect(await getKBArticleBySlug(slug)).toEqual({ error: 'Article not found' })
    }
    expect((await getKBArticleBySlug('pub-all')).article?.id).toBe('pub-all')
    expect(db.kBArticle.update).toHaveBeenCalledTimes(1)
  })

  it('an ambassador gets the ambassador articles', async () => {
    state.session = { user: { id: 'a1', role: 'AMBASSADOR' } }
    expect(ids(await getKBArticles())).toEqual(['pub-all', 'pub-amb'])
  })

  it('an admin gets everything, and may filter by status', async () => {
    state.session = { user: { id: 'ad', role: 'ADMIN' } }
    expect(ids(await getKBArticles())).toEqual(['archived-coach', 'draft-all', 'pub-admin', 'pub-all', 'pub-amb'])
    expect(ids(await getKBArticles({ status: 'DRAFT' }))).toEqual(['draft-all'])
    expect((await getKBArticleBySlug('draft-all')).article?.id).toBe('draft-all')
  })

  it('categories are limited by the session role and count only readable articles', async () => {
    state.session = { user: { id: 'c1', role: 'COACH' } }
    await getKBCategories()
    const arg = db.kBCategory.findMany.mock.calls[0][0] as { where: unknown; include: { _count: { select: { articles: { where: unknown } } } } }
    expect(arg.where).toEqual({ allowedRoles: { has: 'COACH' } })
    expect(arg.include._count.select.articles.where).toEqual({ status: 'PUBLISHED', allowedRoles: { has: 'COACH' } })
  })

  it('category pages: signed out refused; a coach sees only readable articles and never an admin-only category or parent', async () => {
    state.session = null
    expect(await getKBCategoryBySlug('cat-all')).toEqual({ error: 'Unauthorized' })

    state.session = { user: { id: 'c1', role: 'COACH' } }
    const r = await getKBCategoryBySlug('cat-all')
    expect('category' in r && r.category?.articles.map((a) => a.id)).toEqual(['pub-all'])
    expect('category' in r && r.category?.parent).toBeNull()
    expect(await getKBCategoryBySlug('cat-admin')).toEqual({ error: 'Category not found' })
    expect(await getKBCategoryBySlug('missing')).toEqual({ error: 'Category not found' })
  })

  it('category pages: an admin sees every article and the parent', async () => {
    state.session = { user: { id: 'ad', role: 'ADMIN' } }
    const r = await getKBCategoryBySlug('cat-all')
    expect('category' in r && r.category?.articles.map((a) => a.id).sort()).toEqual(['archived-coach', 'draft-all', 'pub-admin', 'pub-all', 'pub-amb'])
    expect('category' in r && r.category?.parent).toEqual({ name: 'Admins', slug: 'cat-admin' })
    expect('category' in (await getKBCategoryBySlug('cat-admin'))).toBe(true)
  })
})
