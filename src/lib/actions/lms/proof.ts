'use server'

import { commenterNames } from '@/lib/lms/server'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { isPromptAnswered, readExerciseContent, type ExerciseAnswers } from '@/lib/lms/exercise'
import { isProofTitle } from '@/lib/lms/proof'

export interface ProofEntry {
  blockId: string
  title: string
  weekTitle: string
  dimensions: string[]
  lessonId: string
  lessonTitle: string
  answers: { label: string; answer: string }[]
  updatedAt: string | null
  /** Comments from their coach or the team (named, never an email). */
  comments: { id: string; authorName: string; body: string; createdAt: string }[]
}

/**
 * "Proof I'm becoming": every proof exercise in the course with this learner's own answers, in course order
 * first, plus the ones still to do. Only the learner's own answers (coaches use the review pages).
 */
export async function getMyProof(courseId: string) {
  const session = await auth()
  if (!session) return { error: 'Please sign in again' }
  try {
    const course = await prisma.lMSCourse.findFirst({
      where: { id: courseId, status: 'PUBLISHED', allowedRoles: { has: session.user.role } },
      select: {
        id: true,
        title: true,
        modules: {
          orderBy: { sortOrder: 'asc' },
          select: {
            title: true,
            dimensions: true,
            lessons: {
              orderBy: { sortOrder: 'asc' },
              select: {
                id: true,
                title: true,
                contentBlocks: { where: { type: 'EXERCISE' }, orderBy: { sortOrder: 'asc' }, select: { id: true, title: true, content: true } },
              },
            },
          },
        },
      },
    })
    if (!course) return { error: 'Course not found' }
    const blocks = course.modules.flatMap((m) =>
      m.lessons.flatMap((l) =>
        l.contentBlocks.filter((b) => isProofTitle(b.title)).map((b) => ({ b, m, l }))
      )
    )
    const rows = blocks.length
      ? await prisma.lMSExerciseAnswer.findMany({
          where: { userId: session.user.id, contentBlockId: { in: blocks.map((x) => x.b.id) } },
          select: { contentBlockId: true, answers: true, updatedAt: true, comments: { orderBy: { createdAt: 'asc' }, select: { id: true, authorId: true, body: true, createdAt: true } } },
        })
      : []
    const byBlock = new Map(rows.map((r) => [r.contentBlockId, r]))
    const authors = await commenterNames(rows.flatMap((r) => r.comments.map((c) => c.authorId)))
    const done: ProofEntry[] = []
    const todo: ProofEntry[] = []
    for (const { b, m, l } of blocks) {
      const content = readExerciseContent(b.content)
      const row = byBlock.get(b.id)
      const answers = (row?.answers as ExerciseAnswers) || {}
      const filled = content.prompts
        .filter((p) => isPromptAnswered(p, answers))
        .map((p) => {
          const v = answers[p.id]
          return { label: p.label, answer: Array.isArray(v) ? v.join(', ') : String(v) }
        })
      const entry: ProofEntry = {
        blockId: b.id,
        title: b.title || 'Proof',
        weekTitle: m.title,
        dimensions: m.dimensions,
        lessonId: l.id,
        lessonTitle: l.title,
        answers: filled,
        updatedAt: row?.updatedAt.toISOString() ?? null,
        comments: (row?.comments ?? []).map((c) => ({ id: c.id, authorName: authors[c.authorId] || 'Your coach', body: c.body, createdAt: c.createdAt.toISOString() })),
      }
      if (filled.length) done.push(entry)
      else todo.push(entry)
    }
    // Course order (week 1 first): the last lesson asks people to read their proof from the start.
    return { course: { id: course.id, title: course.title }, done, todo }
  } catch (error) {
    console.error('Error loading proof log:', error)
    return { error: 'Could not load your proof' }
  }
}
