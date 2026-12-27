/**
 * Coach path, Release 2: the Coach Ready course (server only; not 'use server', nothing here is an endpoint).
 *
 * The course is chosen by an admin (FeatureConfig COACH_PATH, settings.courseId), never hard-coded. Until it
 * is chosen AND open to coaches (published, coaches allowed, at least one quiz question) the coach's box says
 * "Coming soon". A pass is written once to CoachPath.coachReadyPassedAt and never undone by later course edits.
 */
import { OPEN_COACH_FEE_WHERE } from './server'
import prisma from '@/lib/prisma'
import { readQuizContent, readQuizState } from '@/lib/lms/lesson-quiz'
import { coachReadyPassed, courseOpenForCoaches, coachView, type CoachView } from './boxes'
import { EMPTY_PATH, type CoachPathFacts } from './core'
import { refreshCoachReady } from './server'

export const COACH_PATH_FEATURE = 'COACH_PATH'

export async function coachReadyCourseId(): Promise<string | null> {
  const row = await prisma.featureConfig.findUnique({ where: { feature: COACH_PATH_FEATURE }, select: { settings: true } })
  const s = row?.settings as { courseId?: unknown } | null | undefined
  return typeof s?.courseId === 'string' && s.courseId ? s.courseId : null
}

export interface CoachReadyCourse {
  id: string
  title: string
  status: string
  open: boolean
  quizQuestions: number
}

async function quizBlocks(courseId: string) {
  const blocks = await prisma.lMSContentBlock.findMany({
    where: { type: 'LESSON_QUIZ', lesson: { module: { courseId } } },
    orderBy: [{ lesson: { module: { sortOrder: 'asc' } } }, { lesson: { sortOrder: 'asc' } }, { sortOrder: 'asc' }],
    select: { id: true, lessonId: true, content: true },
  })
  return blocks.map((b) => ({ id: b.id, lessonId: b.lessonId, content: readQuizContent(b.content) }))
}

export async function loadCoachReadyCourse(): Promise<CoachReadyCourse | null> {
  const id = await coachReadyCourseId()
  if (!id) return null
  const course = await prisma.lMSCourse.findUnique({ where: { id }, select: { id: true, title: true, status: true, allowedRoles: true } })
  if (!course) return null
  const quizQuestions = (await quizBlocks(id)).reduce((n, b) => n + b.content.questions.length, 0)
  return { id, title: course.title, status: course.status, quizQuestions, open: courseOpenForCoaches({ status: course.status, allowedRoles: course.allowedRoles, quizQuestions }) }
}

/**
 * Writes coachReadyPassedAt once the coach has answered every question right (see coachReadyPassed), then
 * recomputes Ready. Safe to call often: it does nothing for non-coaches, a closed course or a pass already written.
 */
export async function checkCoachReadyPass(userId: string): Promise<boolean> {
  const coach = await prisma.coachProfile.findUnique({ where: { userId }, select: { id: true, coachPath: { select: { coachReadyPassedAt: true } } } })
  if (!coach) return false
  if (coach.coachPath?.coachReadyPassedAt) return true
  const course = await loadCoachReadyCourse()
  if (!course?.open) return false
  const blocks = await quizBlocks(course.id)
  const rows = await prisma.lMSQuizProgress.findMany({ where: { userId, contentBlockId: { in: blocks.map((b) => b.id) } }, select: { contentBlockId: true, state: true } })
  const byBlock = new Map(rows.map((r) => [r.contentBlockId, r.state]))
  const quizzes = blocks.map((b) => {
    const st = readQuizState(b.content, byBlock.get(b.id) ?? null)
    return { questionIds: b.content.questions.map((q) => q.id), best: Object.fromEntries(Object.entries(st.questions).map(([k, v]) => [k, v.best])) }
  })
  if (!coachReadyPassed(quizzes)) return false
  await prisma.coachPath.upsert({ where: { coachId: coach.id }, create: { coachId: coach.id, coachReadyPassedAt: new Date() }, update: {} })
  await prisma.coachPath.updateMany({ where: { coachId: coach.id, coachReadyPassedAt: null }, data: { coachReadyPassedAt: new Date() } })
  await prisma.auditLog.create({ data: { userId, action: 'COACH_PATH_COACH_READY_PASSED', entityType: 'CoachProfile', entityId: coach.id, details: `Passed Coach Ready (${course.title})` } })
  await refreshCoachReady(coach.id)
  return true
}

/**
 * Every quiz finished but the course not passed (an answer was shown after two misses, or a question was added):
 * how many questions are left to answer right, and the lesson of the first one. Null otherwise.
 */
export async function coachReadyRetry(userId: string, courseId: string): Promise<{ count: number; lessonId: string } | null> {
  const blocks = await quizBlocks(courseId)
  if (!blocks.length) return null
  const rows = await prisma.lMSQuizProgress.findMany({ where: { userId, contentBlockId: { in: blocks.map((b) => b.id) } }, select: { contentBlockId: true, state: true, finishedAt: true } })
  const byBlock = new Map(rows.map((r) => [r.contentBlockId, r]))
  if (!blocks.every((b) => byBlock.get(b.id)?.finishedAt)) return null
  let count = 0
  let lessonId: string | null = null
  for (const b of blocks) {
    const st = readQuizState(b.content, byBlock.get(b.id)!.state)
    const missing = b.content.questions.filter((q) => st.questions[q.id]?.best !== true).length
    if (missing && !lessonId) lessonId = b.lessonId
    count += missing
  }
  return count && lessonId ? { count, lessonId } : null
}

/**
 * Whether the coach still needs the "Coach path" link: not Ready yet, or Ready (by an override) while Coach Ready
 * is open and they haven't passed it, so they can still find the course.
 */
export async function coachPathLinkWanted(coachId: string): Promise<boolean> {
  const row = await prisma.coachPath.findUnique({ where: { coachId }, select: { readyAt: true, bgStatus: true, coachReadyPassedAt: true } })
  if (!row?.readyAt || row.bgStatus !== 'CLEAR') return true
  if (row.coachReadyPassedAt) return false
  return !!(await loadCoachReadyCourse())?.open
}

export interface CoachPathPage {
  firstName: string
  view: CoachView
  ambassadors: number
  groups: number
  profile: { hasPhoto: boolean; hasBio: boolean }
}

/** Everything the coach's own Coach path page needs. Runs the pass check first so a finished course shows as done. */
export async function loadCoachPathPage(userId: string): Promise<CoachPathPage | null> {
  await checkCoachReadyPass(userId).catch((e) => console.error('Coach Ready check failed:', e))
  const coach = await prisma.coachProfile.findUnique({
    where: { userId },
    select: {
      id: true, firstName: true, photoUrl: true, bio: true,
      coachPath: { select: { callKeptAt: true, ref1At: true, ref2At: true, bgStatus: true, coachReadyPassedAt: true, practiceStatus: true, readyOverrideAt: true } },
      _count: { select: { ambassadors: true } },
    },
  })
  if (!coach) return null
  const [course, groups] = await Promise.all([loadCoachReadyCourse(), prisma.ambassadorGroup.count({ where: { coachId: coach.id, isActive: true } })])
  const started = course?.open ? !!(await prisma.lMSEnrollment.findUnique({ where: { courseId_userId: { courseId: course.id, userId } }, select: { id: true } })) : false
  const facts: CoachPathFacts = (coach.coachPath as CoachPathFacts | null) ?? EMPTY_PATH
  const retry = course?.open && started && !facts.coachReadyPassedAt ? await coachReadyRetry(userId, course.id) : null
  // Display only: the Ready badge points to the fee card while a coach fee is open (Ready never reads the fee).
  const feeOpen = (await prisma.prospectPayment.count({ where: { ...OPEN_COACH_FEE_WHERE, prospect: { userId } } })) > 0
  return {
    firstName: coach.firstName?.trim() || '',
    view: coachView(facts, { openCourseId: course?.open ? course.id : null, started, retry, feeOpen }),
    ambassadors: coach._count.ambassadors,
    groups,
    profile: { hasPhoto: !!coach.photoUrl, hasBio: !!coach.bio?.trim() },
  }
}
