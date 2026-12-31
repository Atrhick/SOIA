'use server'

import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { revalidatePath } from 'next/cache'

import { DEFAULT_PAGES } from '@/lib/site-pages-defaults'

/**
 * Get a single site page by slug (public - no auth required)
 * Seeds default content if the page doesn't exist yet
 */
export async function getSitePage(slug: string) {
  try {
    let page = await prisma.sitePage.findUnique({
      where: { slug },
    })

    // Auto-seed default content if page doesn't exist
    if (!page && DEFAULT_PAGES[slug]) {
      page = await prisma.sitePage.create({
        data: {
          slug,
          title: DEFAULT_PAGES[slug].title,
          content: DEFAULT_PAGES[slug].content,
        },
      })
    }

    if (!page) {
      return { error: 'Page not found' }
    }

    return {
      page: {
        id: page.id,
        slug: page.slug,
        title: page.title,
        content: page.content,
        updatedAt: page.updatedAt.toISOString(),
      },
    }
  } catch (error) {
    console.error('Error fetching site page:', error)
    return { error: 'Failed to fetch page' }
  }
}

/**
 * Get all site pages (admin only)
 * Seeds any missing default pages
 */
export async function getSitePages() {
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN') {
    return { error: 'Unauthorized' }
  }

  try {
    // Ensure all default pages exist
    for (const [slug, defaults] of Object.entries(DEFAULT_PAGES)) {
      const exists = await prisma.sitePage.findUnique({ where: { slug } })
      if (!exists) {
        await prisma.sitePage.create({
          data: {
            slug,
            title: defaults.title,
            content: defaults.content,
          },
        })
      }
    }

    const pages = await prisma.sitePage.findMany({
      orderBy: { slug: 'asc' },
    })

    return {
      pages: pages.map((p) => ({
        id: p.id,
        slug: p.slug,
        title: p.title,
        content: p.content,
        updatedBy: p.updatedBy,
        updatedAt: p.updatedAt.toISOString(),
        createdAt: p.createdAt.toISOString(),
      })),
    }
  } catch (error) {
    console.error('Error fetching site pages:', error)
    return { error: 'Failed to fetch pages' }
  }
}

/**
 * Update a site page (admin only)
 */
export async function updateSitePage(
  slug: string,
  data: { title: string; content: string }
) {
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN') {
    return { error: 'Unauthorized' }
  }

  if (!data.title.trim()) {
    return { error: 'Title is required' }
  }

  try {
    const page = await prisma.sitePage.upsert({
      where: { slug },
      update: {
        title: data.title.trim(),
        content: data.content,
        updatedBy: session.user.id,
      },
      create: {
        slug,
        title: data.title.trim(),
        content: data.content,
        updatedBy: session.user.id,
      },
    })

    revalidatePath('/admin/settings')
    revalidatePath(`/${slug}`)
    if (slug === 'acceptance-letter' || slug === 'refund-policy') {
      revalidatePath('/acceptance')
    }

    return {
      page: {
        id: page.id,
        slug: page.slug,
        title: page.title,
        content: page.content,
        updatedAt: page.updatedAt.toISOString(),
      },
    }
  } catch (error) {
    console.error('Error updating site page:', error)
    return { error: 'Failed to update page' }
  }
}
