'use server'

import { Prisma } from '@prisma/client'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { articleScope, canReadArticle, canReadCategory, categoryScope, requestedStatus } from '@/lib/knowledge-base/access'

// ============================================
// CATEGORIES
// ============================================

const categorySchema = z.object({
  name: z.string().min(1, 'Name is required'),
  slug: z.string().min(1, 'Slug is required'),
  description: z.string().optional(),
  parentId: z.string().optional().nullable(),
  sortOrder: z.number().default(0),
  allowedRoles: z.array(z.string()).default(['ADMIN', 'COACH', 'AMBASSADOR']),
})

/**
 * Categories the signed-in person may see (by their current role, from the session). Article counts only
 * count the articles they can read, so drafts never show up in a number.
 */
export async function getKBCategories() {
  const session = await auth()
  if (!session) return { error: 'Unauthorized' }
  const role = session.user.role
  const visible = articleScope(role)
  try {
    const categories = await prisma.kBCategory.findMany({
      where: categoryScope(role),
      include: {
        _count: { select: { articles: { where: visible } } },
        children: {
          where: categoryScope(role),
          include: {
            _count: { select: { articles: { where: visible } } },
          },
        },
      },
      orderBy: { sortOrder: 'asc' },
    })

    return { categories }
  } catch (error) {
    console.error('Error getting KB categories:', error)
    return { error: 'Failed to get categories' }
  }
}

/**
 * One category by slug with the articles (and sub-categories) the signed-in person may read. Same rules as
 * getKBCategories / getKBArticles: role from the session; a category they can't see is "not found".
 */
export async function getKBCategoryBySlug(slug: string) {
  const session = await auth()
  if (!session) return { error: 'Unauthorized' }
  if (typeof slug !== 'string' || !slug || slug.length > 300) return { error: 'Category not found' }
  const role = session.user.role
  try {
    const category = await prisma.kBCategory.findUnique({
      where: { slug },
      include: {
        parent: { select: { name: true, slug: true, allowedRoles: true } },
        children: {
          where: categoryScope(role),
          orderBy: { sortOrder: 'asc' },
          include: { _count: { select: { articles: { where: articleScope(role) } } } },
        },
        articles: {
          where: articleScope(role),
          orderBy: { updatedAt: 'desc' },
          select: { id: true, title: true, slug: true, excerpt: true, viewCount: true, updatedAt: true },
        },
      },
    })
    if (!category || !canReadCategory(role, category)) return { error: 'Category not found' }
    // Don't link to a parent the viewer can't open.
    const parent = category.parent && canReadCategory(role, category.parent) ? { name: category.parent.name, slug: category.parent.slug } : null
    return { category: { ...category, parent } }
  } catch (error) {
    console.error('Error getting KB category:', error)
    return { error: 'Failed to get category' }
  }
}

export async function createKBCategory(formData: FormData) {
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN') {
    return { error: 'Unauthorized' }
  }

  const rawData = {
    name: formData.get('name') as string,
    slug: formData.get('slug') as string,
    description: formData.get('description') as string || undefined,
    parentId: formData.get('parentId') as string || null,
    sortOrder: parseInt(formData.get('sortOrder') as string) || 0,
    allowedRoles: JSON.parse(formData.get('allowedRoles') as string || '["ADMIN", "COACH", "AMBASSADOR"]'),
  }

  const validated = categorySchema.safeParse(rawData)
  if (!validated.success) {
    return { error: validated.error.issues[0]?.message || 'Validation failed' }
  }

  try {
    const category = await prisma.kBCategory.create({
      data: validated.data,
    })

    await prisma.auditLog.create({
      data: {
        userId: session.user.id,
        action: 'CREATE_KB_CATEGORY',
        entityType: 'KBCategory',
        entityId: category.id,
        details: JSON.stringify({ name: category.name }),
      },
    })

    revalidatePath('/admin/knowledge-base')
    revalidatePath('/coach/knowledge-base')
    revalidatePath('/ambassador/knowledge-base')

    return { success: true, categoryId: category.id }
  } catch (error) {
    console.error('Error creating KB category:', error)
    return { error: 'Failed to create category' }
  }
}

export async function updateKBCategory(categoryId: string, formData: FormData) {
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN') {
    return { error: 'Unauthorized' }
  }

  const rawData = {
    name: formData.get('name') as string,
    slug: formData.get('slug') as string,
    description: formData.get('description') as string || undefined,
    parentId: formData.get('parentId') as string || null,
    sortOrder: parseInt(formData.get('sortOrder') as string) || 0,
    allowedRoles: JSON.parse(formData.get('allowedRoles') as string || '["ADMIN", "COACH", "AMBASSADOR"]'),
  }

  const validated = categorySchema.safeParse(rawData)
  if (!validated.success) {
    return { error: validated.error.issues[0]?.message || 'Validation failed' }
  }

  try {
    await prisma.kBCategory.update({
      where: { id: categoryId },
      data: validated.data,
    })

    revalidatePath('/admin/knowledge-base')
    revalidatePath('/coach/knowledge-base')
    revalidatePath('/ambassador/knowledge-base')

    return { success: true }
  } catch (error) {
    console.error('Error updating KB category:', error)
    return { error: 'Failed to update category' }
  }
}

export async function deleteKBCategory(categoryId: string) {
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN') {
    return { error: 'Unauthorized' }
  }

  try {
    // Check for articles in this category
    const articleCount = await prisma.kBArticle.count({
      where: { categoryId },
    })

    if (articleCount > 0) {
      return { error: 'Cannot delete category with articles. Move or delete articles first.' }
    }

    await prisma.kBCategory.delete({
      where: { id: categoryId },
    })

    revalidatePath('/admin/knowledge-base')

    return { success: true }
  } catch (error) {
    console.error('Error deleting KB category:', error)
    return { error: 'Failed to delete category' }
  }
}

// ============================================
// ARTICLES
// ============================================

const articleSchema = z.object({
  title: z.string().min(1, 'Title is required'),
  slug: z.string().min(1, 'Slug is required'),
  content: z.string().min(1, 'Content is required'),
  excerpt: z.string().optional(),
  categoryId: z.string().optional().nullable(),
  status: z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']).default('DRAFT'),
  tags: z.array(z.string()).default([]),
  allowedRoles: z.array(z.string()).default(['ADMIN', 'COACH', 'AMBASSADOR']),
})

const listOptionsSchema = z
  .object({
    categoryId: z.string().max(100).optional(),
    /** Admins only; ignored for everyone else (they only ever get PUBLISHED). */
    status: z.string().max(20).optional(),
    search: z.string().max(200).optional(),
    limit: z.number().int().min(1).max(1000).optional(),
  })
  .strip()

/**
 * Articles the signed-in person may read. The role comes from the session: admins get everything (and may
 * filter by status); anyone else gets PUBLISHED articles whose allowedRoles include their current role.
 */
export async function getKBArticles(options?: z.input<typeof listOptionsSchema>) {
  const session = await auth()
  if (!session) return { error: 'Unauthorized' }
  const role = session.user.role
  const parsed = listOptionsSchema.safeParse(options ?? {})
  if (!parsed.success) return { error: 'Invalid request' }
  const opts = parsed.data

  try {
    const status = requestedStatus(role, opts.status)
    const search = opts.search?.trim()
    const articles = await prisma.kBArticle.findMany({
      where: {
        ...(opts.categoryId ? { categoryId: opts.categoryId } : {}),
        ...(status ? { status } : {}),
        // Last, so a non-admin's PUBLISHED + own-role limit always wins.
        ...articleScope(role),
        ...(search
          ? {
              OR: [
                { title: { contains: search, mode: 'insensitive' as const } },
                { content: { contains: search, mode: 'insensitive' as const } },
                { tags: { has: search } },
              ],
            }
          : {}),
      },
      include: {
        category: {
          select: { id: true, name: true, slug: true },
        },
      },
      orderBy: { updatedAt: 'desc' },
      take: opts.limit,
    })

    return { articles }
  } catch (error) {
    console.error('Error getting KB articles:', error)
    return { error: 'Failed to get articles' }
  }
}

/** One article by slug, if the signed-in person may read it (same rule as getKBArticles). */
export async function getKBArticleBySlug(slug: string) {
  const session = await auth()
  if (!session) return { error: 'Unauthorized' }
  if (typeof slug !== 'string' || !slug || slug.length > 300) return { error: 'Article not found' }
  try {
    const article = await prisma.kBArticle.findUnique({
      where: { slug },
      include: {
        category: {
          select: { id: true, name: true, slug: true },
        },
      },
    })

    // Same answer whether it doesn't exist or can't be read, so drafts and other roles' articles stay hidden.
    if (!article || !canReadArticle(session.user.role, article)) {
      return { error: 'Article not found' }
    }

    // Increment view count
    await prisma.kBArticle.update({
      where: { id: article.id },
      data: { viewCount: { increment: 1 } },
    })

    return { article }
  } catch (error) {
    console.error('Error getting KB article:', error)
    return { error: 'Failed to get article' }
  }
}

export async function createKBArticle(formData: FormData) {
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN') {
    return { error: 'Unauthorized' }
  }

  const rawData = {
    title: formData.get('title') as string,
    slug: formData.get('slug') as string,
    content: formData.get('content') as string,
    excerpt: formData.get('excerpt') as string || undefined,
    categoryId: formData.get('categoryId') as string || null,
    status: (formData.get('status') as string) || 'DRAFT',
    tags: JSON.parse(formData.get('tags') as string || '[]'),
    allowedRoles: JSON.parse(formData.get('allowedRoles') as string || '["ADMIN", "COACH", "AMBASSADOR"]'),
  }

  const validated = articleSchema.safeParse(rawData)
  if (!validated.success) {
    return { error: validated.error.issues[0]?.message || 'Validation failed' }
  }

  try {
    const article = await prisma.kBArticle.create({
      data: {
        ...validated.data,
        authorId: session.user.id,
        publishedAt: validated.data.status === 'PUBLISHED' ? new Date() : null,
      },
    })

    await prisma.auditLog.create({
      data: {
        userId: session.user.id,
        action: 'CREATE_KB_ARTICLE',
        entityType: 'KBArticle',
        entityId: article.id,
        details: JSON.stringify({ title: article.title }),
      },
    })

    revalidatePath('/admin/knowledge-base')
    revalidatePath('/coach/knowledge-base')
    revalidatePath('/ambassador/knowledge-base')

    return { success: true, articleId: article.id, slug: article.slug }
  } catch (error) {
    console.error('Error creating KB article:', error)
    return { error: 'Failed to create article' }
  }
}

export async function updateKBArticle(articleId: string, formData: FormData) {
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN') {
    return { error: 'Unauthorized' }
  }

  const rawData = {
    title: formData.get('title') as string,
    slug: formData.get('slug') as string,
    content: formData.get('content') as string,
    excerpt: formData.get('excerpt') as string || undefined,
    categoryId: formData.get('categoryId') as string || null,
    status: (formData.get('status') as string) || 'DRAFT',
    tags: JSON.parse(formData.get('tags') as string || '[]'),
    allowedRoles: JSON.parse(formData.get('allowedRoles') as string || '["ADMIN", "COACH", "AMBASSADOR"]'),
  }

  const validated = articleSchema.safeParse(rawData)
  if (!validated.success) {
    return { error: validated.error.issues[0]?.message || 'Validation failed' }
  }

  try {
    const existing = await prisma.kBArticle.findUnique({
      where: { id: articleId },
    })
    if (!existing) return { error: 'Article not found' }

    const publishedAt =
      validated.data.status === 'PUBLISHED' && existing?.status !== 'PUBLISHED'
        ? new Date()
        : existing?.publishedAt

    await prisma.kBArticle.update({
      where: { id: articleId },
      data: {
        ...validated.data,
        // An emptied excerpt box clears the excerpt (undefined would leave the old one).
        excerpt: validated.data.excerpt ?? null,
        publishedAt,
      },
    })

    revalidatePath('/admin/knowledge-base')
    revalidatePath('/coach/knowledge-base')
    revalidatePath('/ambassador/knowledge-base')

    return { success: true, slug: validated.data.slug }
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return { error: 'Another article already uses this slug. Choose a different one.' }
    }
    console.error('Error updating KB article:', error)
    return { error: 'Failed to update article' }
  }
}

export async function deleteKBArticle(articleId: string) {
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN') {
    return { error: 'Unauthorized' }
  }

  try {
    await prisma.kBArticle.delete({
      where: { id: articleId },
    })

    await prisma.auditLog.create({
      data: {
        userId: session.user.id,
        action: 'DELETE_KB_ARTICLE',
        entityType: 'KBArticle',
        entityId: articleId,
      },
    })

    revalidatePath('/admin/knowledge-base')

    return { success: true }
  } catch (error) {
    console.error('Error deleting KB article:', error)
    return { error: 'Failed to delete article' }
  }
}

export async function publishKBArticle(articleId: string) {
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN') {
    return { error: 'Unauthorized' }
  }

  try {
    await prisma.kBArticle.update({
      where: { id: articleId },
      data: {
        status: 'PUBLISHED',
        publishedAt: new Date(),
      },
    })

    revalidatePath('/admin/knowledge-base')
    revalidatePath('/coach/knowledge-base')
    revalidatePath('/ambassador/knowledge-base')

    return { success: true }
  } catch (error) {
    console.error('Error publishing KB article:', error)
    return { error: 'Failed to publish article' }
  }
}

export async function archiveKBArticle(articleId: string) {
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN') {
    return { error: 'Unauthorized' }
  }

  try {
    await prisma.kBArticle.update({
      where: { id: articleId },
      data: { status: 'ARCHIVED' },
    })

    revalidatePath('/admin/knowledge-base')
    revalidatePath('/coach/knowledge-base')
    revalidatePath('/ambassador/knowledge-base')

    return { success: true }
  } catch (error) {
    console.error('Error archiving KB article:', error)
    return { error: 'Failed to archive article' }
  }
}
