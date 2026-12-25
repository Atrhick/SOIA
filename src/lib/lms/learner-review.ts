/**
 * The coach/admin review of one learner's course work: short, newest first, empty questions left out.
 * Pure (no DB), unit tested in learner-review.test.ts. Works on the shape `getLearnerCourseWork` returns.
 */
import { isPromptAnswered, type ExerciseAnswers, type ExerciseContent } from './exercise'

export interface ReviewExercise {
  id: string
  title: string | null
  content: ExerciseContent
  answer: { answers: ExerciseAnswers; updatedAt: string; completedAt: string | null } | null
}
export interface ReviewQuiz {
  id: string
  started: boolean
  finishedAt: string | null
}
export interface ReviewLesson {
  id: string
  title: string
  status: string
  completedAt: string | null
  quizzes: ReviewQuiz[]
  exercises: ReviewExercise[]
}
export interface ReviewModule {
  id: string
  title: string
  lessons: ReviewLesson[]
}

/** How many of the exercise's questions have an answer. */
export const answeredCount = (x: ReviewExercise) =>
  x.answer ? x.content.prompts.filter((p) => isPromptAnswered(p, x.answer!.answers)).length : 0

/** Has the learner answered anything in this exercise? */
export const hasAnswer = (x: ReviewExercise) => answeredCount(x) > 0

/** A one-question choice with no writing ("Take a guess"): shown as one line, no comment box. */
export const isQuickChoice = (content: ExerciseContent) =>
  content.prompts.length === 1 && content.prompts[0].kind !== 'text'

export interface GroupSummary {
  lessons: number
  lessonsDone: number
  exercises: number
  exercisesAnswered: number
  quizzes: number
  quizzesFinished: number
}

export function groupSummary(m: ReviewModule): GroupSummary {
  const s: GroupSummary = { lessons: m.lessons.length, lessonsDone: 0, exercises: 0, exercisesAnswered: 0, quizzes: 0, quizzesFinished: 0 }
  for (const l of m.lessons) {
    if (l.status === 'COMPLETED') s.lessonsDone++
    s.exercises += l.exercises.length
    s.exercisesAnswered += l.exercises.filter(hasAnswer).length
    s.quizzes += l.quizzes.length
    s.quizzesFinished += l.quizzes.filter((q) => q.finishedAt).length
  }
  return s
}

/** "5 of 5 lessons · 9 of 11 exercises · 5 of 5 quizzes" (parts with nothing in them left out). */
export function summaryLine(s: GroupSummary): string {
  const parts = [`${s.lessonsDone} of ${s.lessons} ${s.lessons === 1 ? 'lesson' : 'lessons'}`]
  if (s.exercises) parts.push(`${s.exercisesAnswered} of ${s.exercises} ${s.exercises === 1 ? 'exercise' : 'exercises'}`)
  if (s.quizzes) parts.push(`${s.quizzesFinished} of ${s.quizzes} ${s.quizzes === 1 ? 'quiz' : 'quizzes'}`)
  return parts.join(' · ')
}

const latestIn = (m: ReviewModule) => {
  let t = ''
  for (const l of m.lessons) {
    if (l.completedAt && l.completedAt > t) t = l.completedAt
    for (const x of l.exercises) if (x.answer && hasAnswer(x) && x.answer.updatedAt > t) t = x.answer.updatedAt
  }
  return t
}

/**
 * The group the learner is working on now: the one with their latest answer or finished lesson.
 * With no activity yet, the first group not finished; -1 when every group is finished and nothing was done.
 */
export function currentGroupIndex(modules: ReviewModule[]): number {
  let best = -1
  let bestAt = ''
  modules.forEach((m, i) => {
    const t = latestIn(m)
    if (t && t > bestAt) {
      bestAt = t
      best = i
    }
  })
  if (best >= 0) return best
  return modules.findIndex((m) => m.lessons.some((l) => l.status !== 'COMPLETED'))
}

export interface LatestAnswer<M extends ReviewModule = ReviewModule> {
  module: M
  lesson: M['lessons'][number]
  exercise: M['lessons'][number]['exercises'][number]
}

/** Exercises answered or changed in the last `days` days, newest first. */
export function latestAnswers<M extends ReviewModule>(modules: M[], now: Date, days = 7): LatestAnswer<M>[] {
  const since = new Date(now.getTime() - days * 86_400_000).toISOString()
  const out: LatestAnswer<M>[] = []
  for (const m of modules)
    for (const l of m.lessons)
      for (const x of l.exercises) if (x.answer && hasAnswer(x) && x.answer.updatedAt >= since) out.push({ module: m, lesson: l, exercise: x })
  return out.sort((a, z) => z.exercise.answer!.updatedAt.localeCompare(a.exercise.answer!.updatedAt))
}

/** Did they write something (a text question answered), rather than only pick choices? */
export const hasWriting = (x: ReviewExercise) =>
  !!x.answer && x.content.prompts.some((p) => p.kind === 'text' && isPromptAnswered(p, x.answer!.answers))

/**
 * Latest answers in the order a coach gets most from: proof entries and written answers first (newest first),
 * then the choice-only ones (newest first). The page shows the first few and a "Show more" button.
 */
export function rankLatest<T extends { exercise: ReviewExercise }>(items: T[], isProof: (x: ReviewExercise) => boolean): T[] {
  const tier = (x: ReviewExercise) => (isProof(x) || hasWriting(x) ? 0 : 1)
  return [...items].sort(
    (a, z) => tier(a.exercise) - tier(z.exercise) || z.exercise.answer!.updatedAt.localeCompare(a.exercise.answer!.updatedAt)
  )
}

/** How many latest answers show before "Show more". */
export const LATEST_SHOWN = 5

/** Titles of the group's exercises with no answer yet ("Your two views", "Take a guess"). */
export function notAnsweredTitles(m: ReviewModule): string[] {
  const out: string[] = []
  for (const l of m.lessons) for (const x of l.exercises) if (!hasAnswer(x)) out.push(x.title?.trim() || `An exercise in "${l.title}"`)
  return out
}

// ---- Quiz results page ---------------------------------------------------------------------------

export interface WeekInsights<T extends { weekTitle: string; finished: number }> {
  weekTitle: string
  items: T[]
}

/** Quiz results grouped by week in course order, leaving out lessons nobody has finished (and empty weeks). */
export function insightsByWeek<T extends { weekTitle: string; finished: number }>(insights: T[]): WeekInsights<T>[] {
  const weeks: WeekInsights<T>[] = []
  for (const q of insights) {
    if (q.finished <= 0) continue
    const last = weeks[weeks.length - 1]
    if (last && last.weekTitle === q.weekTitle) last.items.push(q)
    else weeks.push({ weekTitle: q.weekTitle, items: [q] })
  }
  return weeks
}
