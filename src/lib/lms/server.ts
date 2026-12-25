/**
 * Server-only LMS helpers. Not 'use server', so nothing here is a public endpoint.
 */
import { Prisma } from '@prisma/client'
import prisma from '@/lib/prisma'
import type { AnswerLearner } from './answer-access'
import type { ImportedCourse } from './markdown-import'
import { riskyRemovals, type ExistingModule, type SyncPlan } from './course-sync'
import { firstTryCorrect, readQuizState, type LessonQuizContent } from './lesson-quiz'
import { progressPercent } from './course-rules'

/** The learner with their coach's user id (ambassadors only), for the answer rules. */
export async function loadAnswerLearner(userId: string): Promise<AnswerLearner> {
  const amb = await prisma.ambassador.findUnique({
    where: { userId },
    select: { coach: { select: { userId: true } } },
  })
  return { userId, coachUserId: amb?.coach?.userId ?? null }
}

/**
 * How a comment's author is named to anyone: their profile name, or "Admin team" / "Team member" when the
 * login has none. Never an email (learners include under-18s).
 */
export async function commenterNames(userIds: string[]): Promise<Record<string, string>> {
  const { loadPeople, displayName } = await import('@/lib/tasks/server')
  const people = await loadPeople(userIds)
  const out: Record<string, string> = {}
  for (const id of Array.from(new Set(userIds))) out[id] = people.has(id) ? displayName(people.get(id)) : 'Your coach'
  return out
}

/** Display names for learners: ambassador or coach profile name, else the email. */
export async function learnerNames(userIds: string[]): Promise<Record<string, string>> {
  const ids = Array.from(new Set(userIds)).filter(Boolean)
  if (!ids.length) return {}
  const users = await prisma.user.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      email: true,
      coachProfile: { select: { firstName: true, lastName: true } },
      ambassadorProfile: { select: { firstName: true, lastName: true } },
    },
  })
  const out: Record<string, string> = {}
  for (const u of users) {
    const p = u.ambassadorProfile ?? u.coachProfile
    const name = p ? `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim() : ''
    out[u.id] = name || u.email
  }
  return out
}

/**
 * Ticks the ambassador onboarding task "Enroll in a Class" (type CLASS_SELECTION).
 * Used by the old classes enrolment and by LMS course enrolment. Never throws.
 */
export async function markClassSelectionDone(ambassadorId: string): Promise<void> {
  try {
    const task = await prisma.ambassadorOnboardingTask.findFirst({
      where: { type: 'CLASS_SELECTION', isActive: true },
      select: { id: true },
    })
    if (!task) return
    await prisma.ambassadorOnboardingProgress.upsert({
      where: { ambassadorId_taskId: { ambassadorId, taskId: task.id } },
      update: { status: 'APPROVED', completedAt: new Date() },
      create: { ambassadorId, taskId: task.id, status: 'APPROVED', completedAt: new Date() },
    })
  } catch (error) {
    console.error('Could not tick the class selection onboarding task:', error)
  }
}

type Db = Prisma.TransactionClient | typeof prisma

/** Writes a parsed markdown course as a new DRAFT course. Returns the new course id. */
export async function createCourseFromImport(
  db: Db,
  parsed: ImportedCourse,
  createdBy: string,
  overrides: { title?: string } = {}
): Promise<string> {
  const max = await db.lMSCourse.aggregate({ _max: { sortOrder: true } })
  const course = await db.lMSCourse.create({
    data: {
      title: overrides.title?.trim() || parsed.title,
      description: parsed.description,
      status: 'DRAFT',
      allowedRoles: parsed.allowedRoles,
      prerequisiteIds: [],
      estimatedDuration: parsed.estimatedDuration || null,
      category: parsed.category,
      tags: parsed.tags,
      outcomes: parsed.outcomes,
      audience: parsed.audience,
      dripDays: parsed.dripDays,
      cast: parsed.cast.length ? (parsed.cast as unknown as Prisma.InputJsonValue) : undefined,
      sayAs: parsed.sayAs.length ? (parsed.sayAs as unknown as Prisma.InputJsonValue) : undefined,
      sortOrder: (max._max.sortOrder ?? 0) + 1,
      createdBy,
      modules: {
        create: parsed.modules.map((m, mi) => ({
          title: m.title,
          description: m.description,
          dimensions: m.dimensions,
          sortOrder: mi + 1,
          lessons: {
            create: m.lessons.map((l, li) => ({
              title: l.title,
              estimatedDuration: l.estimatedDuration,
              sortOrder: li + 1,
              contentBlocks: {
                create: l.blocks.map((b, bi) => ({
                  title: b.title,
                  type: b.type,
                  content: b.content as unknown as Prisma.InputJsonValue,
                  sortOrder: bi + 1,
                })),
              },
            })),
          },
        })),
      },
    },
    select: { id: true },
  })
  return course.id
}

/** The course as it is now, with how many learners have something on each lesson and block. */
export async function loadCourseForSync(db: Db, courseId: string): Promise<ExistingModule[]> {
  const modules = await db.lMSModule.findMany({
    where: { courseId },
    orderBy: { sortOrder: 'asc' },
    select: {
      id: true,
      title: true,
      lessons: {
        orderBy: { sortOrder: 'asc' },
        select: {
          id: true,
          title: true,
          _count: { select: { progress: true } },
          contentBlocks: {
            orderBy: { sortOrder: 'asc' },
            select: {
              id: true,
              type: true,
              title: true,
              content: true,
              _count: { select: { exerciseAnswers: true, quizProgress: true, progress: true } },
            },
          },
        },
      },
    },
  })
  return modules.map((m) => ({
    id: m.id,
    title: m.title,
    lessons: m.lessons.map((l) => ({
      id: l.id,
      title: l.title,
      learnerData: l._count.progress,
      blocks: l.contentBlocks.map((b) => ({
        id: b.id,
        type: b.type,
        title: b.title,
        content: b.content,
        learnerData: Math.max(b._count.exerciseAnswers, b._count.quizProgress, b._count.progress),
      })),
    })),
  }))
}

/**
 * Applies a sync plan (see course-sync.ts) to an existing course. Learners' answers, quiz progress
 * and completion stay attached because matched rows are updated in place. Refuses to remove
 * anything a learner did unless allowRemovals. Never changes the course's status.
 */
export async function syncCourseFromImport(
  db: Db,
  courseId: string,
  parsed: ImportedCourse,
  plan: SyncPlan,
  opts: { allowRemovals?: boolean; title?: string } = {}
): Promise<void> {
  const risky = riskyRemovals(plan)
  if (risky.length && !opts.allowRemovals) {
    throw new Error(`These have learners' work and would be removed: ${risky.map((r) => r.where).join('; ')}`)
  }
  await db.lMSCourse.update({
    where: { id: courseId },
    data: {
      title: opts.title?.trim() || parsed.title,
      description: parsed.description,
      allowedRoles: parsed.allowedRoles,
      estimatedDuration: parsed.estimatedDuration || null,
      category: parsed.category,
      tags: parsed.tags,
      outcomes: parsed.outcomes,
      audience: parsed.audience,
      dripDays: parsed.dripDays,
      cast: parsed.cast.length ? (parsed.cast as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
      sayAs: parsed.sayAs.length ? (parsed.sayAs as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
    },
  })
  // Removals first (lessons and blocks cascade their learner rows).
  for (const r of plan.removals) {
    if (r.kind === 'week') await db.lMSModule.delete({ where: { id: r.id } })
    else if (r.kind === 'lesson') {
      await db.lMSLesson.delete({ where: { id: r.id } })
      await db.lessonListen.deleteMany({ where: { lessonId: r.id } })
    } else await db.lMSContentBlock.delete({ where: { id: r.id } })
  }
  const quizzes: { id: string; content: LessonQuizContent }[] = []
  for (const m of plan.modules) {
    const moduleData = { title: m.title, description: m.description, dimensions: m.dimensions, sortOrder: m.sortOrder }
    const moduleId = m.id
      ? (await db.lMSModule.update({ where: { id: m.id }, data: moduleData, select: { id: true } })).id
      : (await db.lMSModule.create({ data: { ...moduleData, courseId }, select: { id: true } })).id
    for (const l of m.lessons) {
      const lessonData = { title: l.title, estimatedDuration: l.estimatedDuration, sortOrder: l.sortOrder, moduleId }
      const lessonId = l.id
        ? (await db.lMSLesson.update({ where: { id: l.id }, data: lessonData, select: { id: true } })).id
        : (await db.lMSLesson.create({ data: lessonData, select: { id: true } })).id
      for (const b of l.blocks) {
        const data = { title: b.title, type: b.type, content: b.content as Prisma.InputJsonValue, sortOrder: b.sortOrder }
        if (b.id) {
          await db.lMSContentBlock.update({ where: { id: b.id }, data: { ...data, lessonId } })
          if (b.type === 'LESSON_QUIZ' && b.changed) quizzes.push({ id: b.id, content: b.content as LessonQuizContent })
        } else await db.lMSContentBlock.create({ data: { ...data, lessonId } })
      }
    }
  }
  // Edited quizzes: fit each learner's saved state to the new questions and refresh the counts.
  for (const q of quizzes) {
    const rows = await db.lMSQuizProgress.findMany({ where: { contentBlockId: q.id }, select: { id: true, state: true } })
    for (const row of rows) {
      const state = readQuizState(q.content, row.state)
      await db.lMSQuizProgress.update({
        where: { id: row.id },
        data: { state: state as unknown as Prisma.InputJsonValue, firstTryCorrect: firstTryCorrect(q.content, state), questionCount: q.content.questions.length },
      })
    }
  }
  // Course progress: completed lessons that still exist, out of the new total.
  const total = await db.lMSLesson.count({ where: { module: { courseId } } })
  const enrollments = await db.lMSEnrollment.findMany({
    where: { courseId },
    select: { id: true, _count: { select: { lessonProgress: { where: { status: 'COMPLETED' } } } } },
  })
  for (const e of enrollments) {
    await db.lMSEnrollment.update({ where: { id: e.id }, data: { progressPercentage: progressPercent(e._count.lessonProgress, total) } })
  }
}
