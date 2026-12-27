'use server'

import { checkCoachReadyPass } from '@/lib/coach-path/coach-ready'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { canEditAnswers } from '@/lib/lms/answer-access'
import {
  applyAnswer,
  emptyQuizState,
  firstTryCorrect,
  readQuizContent,
  readQuizState,
  revealAnswer,
  startRetake,
  type LessonQuizContent,
  type QuizState,
} from '@/lib/lms/lesson-quiz'
import { updateContentProgress } from './enrollment'
import { learnerNames } from '@/lib/lms/server'

const idSchema = z.string().min(1).max(64)
const picksSchema = z.array(z.string().min(1).max(40)).min(1).max(8)

type Loaded = { content: LessonQuizContent; state: QuizState; userId: string; blockId: string }

/** The quiz block and this learner's saved progress, after every access check. */
async function load(contentBlockId: string): Promise<{ error: string } | Loaded> {
  const session = await auth()
  if (!session) return { error: 'Please sign in again' }
  if (!idSchema.safeParse(contentBlockId).success) return { error: 'Quiz not found' }
  if (!canEditAnswers({ userId: session.user.id, role: session.user.role, isImpersonating: !!session.user.isImpersonating }, { userId: session.user.id, coachUserId: null })) {
    return { error: 'You are viewing as someone else, so their quiz answers cannot be changed.' }
  }
  const block = await prisma.lMSContentBlock.findUnique({
    where: { id: contentBlockId },
    select: { id: true, type: true, content: true, lesson: { select: { module: { select: { course: { select: { id: true, status: true, allowedRoles: true } } } } } } },
  })
  if (!block || block.type !== 'LESSON_QUIZ') return { error: 'Quiz not found' }
  const course = block.lesson.module.course
  if (course.status !== 'PUBLISHED' || !course.allowedRoles.includes(session.user.role)) return { error: 'This course is not open to you' }
  const enrolled = await prisma.lMSEnrollment.findUnique({
    where: { courseId_userId: { courseId: course.id, userId: session.user.id } },
    select: { id: true },
  })
  if (!enrolled) return { error: 'Join the course to save your answers' }
  const content = readQuizContent(block.content)
  const row = await prisma.lMSQuizProgress.findUnique({
    where: { contentBlockId_userId: { contentBlockId, userId: session.user.id } },
    select: { state: true },
  })
  return { content, state: row ? readQuizState(content, row.state) : emptyQuizState(content), userId: session.user.id, blockId: block.id }
}

/** Saves the state; the first finish completes the block (and maybe the lesson). */
async function store(l: Loaded, next: QuizState, wasFinished: boolean) {
  const data = {
    state: next as unknown as Prisma.InputJsonValue,
    firstTryCorrect: firstTryCorrect(l.content, next),
    questionCount: l.content.questions.length,
    rounds: next.rounds,
    finishedAt: next.finishedAt ? new Date(next.finishedAt) : null,
  }
  await prisma.lMSQuizProgress.upsert({
    where: { contentBlockId_userId: { contentBlockId: l.blockId, userId: l.userId } },
    create: { contentBlockId: l.blockId, userId: l.userId, ...data },
    update: data,
  })
  let lessonComplete = false
  const justFinished = !wasFinished && !!next.finishedAt
  if (justFinished) {
    const r = await updateContentProgress(l.blockId, 100, true)
    lessonComplete = 'lessonComplete' in r ? !!r.lessonComplete : false
  }
  return { success: true as const, state: next, justFinished, lessonComplete }
}

export async function answerQuizQuestion(contentBlockId: string, questionId: string, picked: string[]) {
  const parsed = z.object({ q: z.string().min(1).max(40), picked: picksSchema }).safeParse({ q: questionId, picked })
  if (!parsed.success) return { error: 'Choose an answer first' }
  try {
    const l = await load(contentBlockId)
    if ('error' in l) return l
    const { state, right } = applyAnswer(l.content, l.state, parsed.data.q, parsed.data.picked)
    if (right === null) return { success: true as const, state: l.state, right: null, justFinished: false, lessonComplete: false }
    const saved = await store(l, state, !!l.state.finishedAt)
    // Coach path: a right answer may finish the Coach Ready course (no-op for anyone else or any other course).
    if (right) await checkCoachReadyPass(l.userId).catch((e) => console.error('Coach Ready check failed:', e))
    return { ...saved, right }
  } catch (error) {
    console.error('Error saving quiz answer:', error)
    return { error: 'Could not save. Check your connection and try again.' }
  }
}

export async function revealQuizAnswer(contentBlockId: string, questionId: string) {
  if (!z.string().min(1).max(40).safeParse(questionId).success) return { error: 'Question not found' }
  try {
    const l = await load(contentBlockId)
    if ('error' in l) return l
    const next = revealAnswer(l.content, l.state, questionId)
    if (next === l.state) return { success: true as const, state: l.state, justFinished: false, lessonComplete: false }
    return store(l, next, !!l.state.finishedAt)
  } catch (error) {
    console.error('Error showing quiz answer:', error)
    return { error: 'Could not save. Check your connection and try again.' }
  }
}

export async function retakeQuiz(contentBlockId: string) {
  try {
    const l = await load(contentBlockId)
    if ('error' in l) return l
    const next = startRetake(l.content, l.state)
    if (next === l.state) return { success: true as const, state: l.state, justFinished: false, lessonComplete: false }
    return store(l, next, true)
  } catch (error) {
    console.error('Error starting the quiz again:', error)
    return { error: 'Could not start again. Check your connection and try again.' }
  }
}

// ============================================
// COACH / ADMIN: which questions the group missed most
// ============================================

export interface QuizInsight {
  blockId: string
  weekTitle: string
  lessonTitle: string
  started: number
  finished: number
  questions: { id: string; text: string; tried: number; missedFirst: number }[]
  learners: { userId: string; name: string; finished: boolean; firstTryCorrect: number; questionCount: number }[]
}

/**
 * For a coach: their own ambassadors only. For an admin: everyone in the course. "Missed" = not right on
 * the very first try, so the coach knows what to talk about. Same access rule as exercise answers.
 */
export async function getQuizInsights(courseId: string) {
  const session = await auth()
  if (!session || (session.user.role !== 'COACH' && session.user.role !== 'ADMIN')) return { error: 'Unauthorized' }
  if (!idSchema.safeParse(courseId).success) return { error: 'Not found' }
  try {
    const course = await prisma.lMSCourse.findUnique({
      where: { id: courseId },
      select: {
        id: true,
        title: true,
        modules: {
          orderBy: { sortOrder: 'asc' },
          select: {
            title: true,
            lessons: {
              orderBy: { sortOrder: 'asc' },
              select: { title: true, contentBlocks: { where: { type: 'LESSON_QUIZ' }, select: { id: true, content: true } } },
            },
          },
        },
      },
    })
    if (!course) return { error: 'Course not found' }

    let userIds: string[]
    if (session.user.role === 'COACH') {
      const coach = await prisma.coachProfile.findUnique({ where: { userId: session.user.id }, select: { id: true } })
      if (!coach) return { error: 'Coach profile not found' }
      const ambassadors = await prisma.ambassador.findMany({ where: { coachId: coach.id, userId: { not: null } }, select: { userId: true } })
      userIds = ambassadors.map((a) => a.userId!).filter(Boolean)
    } else {
      const enrollments = await prisma.lMSEnrollment.findMany({ where: { courseId }, select: { userId: true } })
      userIds = enrollments.map((e) => e.userId)
    }

    const blocks = course.modules.flatMap((m) => m.lessons.flatMap((l) => l.contentBlocks.map((b) => ({ b, m, l }))))
    const rows = blocks.length && userIds.length
      ? await prisma.lMSQuizProgress.findMany({ where: { contentBlockId: { in: blocks.map((x) => x.b.id) }, userId: { in: userIds } } })
      : []
    const names = await learnerNames(Array.from(new Set(rows.map((r) => r.userId))))
    const nameOf = new Map(Object.entries(names))

    const insights: QuizInsight[] = blocks.map(({ b, m, l }) => {
      const content = readQuizContent(b.content)
      const mine = rows.filter((r) => r.contentBlockId === b.id)
      const states = mine.map((r) => ({ r, s: readQuizState(content, r.state) }))
      return {
        blockId: b.id,
        weekTitle: m.title,
        lessonTitle: l.title,
        started: mine.length,
        finished: mine.filter((r) => r.finishedAt).length,
        questions: content.questions
          .map((q) => ({
            id: q.id,
            text: q.text,
            tried: states.filter(({ s }) => s.questions[q.id]?.firstTry !== null && s.questions[q.id]?.firstTry !== undefined).length,
            missedFirst: states.filter(({ s }) => s.questions[q.id]?.firstTry === false).length,
          }))
          .sort((a, z) => z.missedFirst - a.missedFirst),
        learners: states
          .map(({ r, s }) => ({
            userId: r.userId,
            name: nameOf.get(r.userId) || 'Learner',
            finished: !!r.finishedAt,
            firstTryCorrect: firstTryCorrect(content, s),
            questionCount: content.questions.length,
          }))
          .sort((a, z) => a.name.localeCompare(z.name)),
      }
    })
    return { course: { id: course.id, title: course.title }, groupSize: userIds.length, insights }
  } catch (error) {
    console.error('Error loading quiz insights:', error)
    return { error: 'Could not load the quiz results' }
  }
}
