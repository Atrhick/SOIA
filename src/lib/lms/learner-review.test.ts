import { describe, expect, it } from 'vitest'
import {
  currentGroupIndex,
  groupSummary,
  hasAnswer,
  insightsByWeek,
  isQuickChoice,
  latestAnswers,
  rankLatest,
  notAnsweredTitles,
  summaryLine,
  type ReviewExercise,
  type ReviewModule,
} from './learner-review'

const text = (id: string) => ({ id, kind: 'text' as const, label: `Q ${id}` })
const ex = (id: string, title: string, answers: Record<string, string | string[]> | null, updatedAt = '2026-12-20T10:00:00.000Z'): ReviewExercise => ({
  id,
  title,
  content: { prompts: [text('a'), text('b')] },
  answer: answers ? { answers, updatedAt, completedAt: null } : null,
})
const mod = (id: string, lessons: ReviewModule['lessons']): ReviewModule => ({ id, title: id, lessons })

const week1 = mod('Week 1', [
  { id: 'l1', title: 'One', status: 'COMPLETED', completedAt: '2026-12-18T09:00:00.000Z', quizzes: [{ id: 'q1', started: true, finishedAt: '2026-12-18T09:00:00.000Z' }], exercises: [ex('e1', 'Your two views', { a: 'yes' }, '2026-12-19T09:00:00.000Z'), ex('e2', 'Take a guess', null)] },
  { id: 'l2', title: 'Two', status: 'NOT_STARTED', completedAt: null, quizzes: [{ id: 'q2', started: false, finishedAt: null }], exercises: [ex('e3', 'Empty answer', { a: '  ' })] },
])
const week2 = mod('Week 2', [
  { id: 'l3', title: 'Three', status: 'NOT_STARTED', completedAt: null, quizzes: [], exercises: [ex('e4', 'Latest', { b: 'now' }, '2026-12-24T09:00:00.000Z')] },
])
const week3 = mod('Week 3', [{ id: 'l4', title: 'Four', status: 'NOT_STARTED', completedAt: null, quizzes: [], exercises: [ex('e5', 'Later', null)] }])

describe('learner review for coaches', () => {
  it('counts lessons done, exercises answered (blank answers do not count) and quizzes finished', () => {
    const s = groupSummary(week1)
    expect(s).toEqual({ lessons: 2, lessonsDone: 1, exercises: 3, exercisesAnswered: 1, quizzes: 2, quizzesFinished: 1 })
    expect(summaryLine(s)).toBe('1 of 2 lessons · 1 of 3 exercises · 1 of 2 quizzes')
    expect(summaryLine(groupSummary(week3))).toBe('0 of 1 lesson · 0 of 1 exercise')
    expect(hasAnswer(week1.lessons[1].exercises[0])).toBe(false)
  })

  it('opens the group with the latest activity, else the first unfinished one', () => {
    expect(currentGroupIndex([week1, week2, week3])).toBe(1)
    expect(currentGroupIndex([week1, week3])).toBe(0)
    const fresh = [mod('A', [{ ...week3.lessons[0], status: 'COMPLETED' }]), week3]
    expect(currentGroupIndex(fresh.map((m) => ({ ...m, lessons: m.lessons.map((l) => ({ ...l, completedAt: null })) })))).toBe(1)
    expect(currentGroupIndex([])).toBe(-1)
  })

  it('latest answers: last 7 days, newest first, only real answers', () => {
    const now = new Date('2026-12-25T12:00:00.000Z')
    expect(latestAnswers([week1, week2, week3], now).map((x) => x.exercise.id)).toEqual(['e4', 'e1'])
    expect(latestAnswers([week1, week2, week3], now, 3).map((x) => x.exercise.id)).toEqual(['e4'])
    expect(latestAnswers([week3], now)).toEqual([])
  })

  it('sums up what is not answered yet by exercise title', () => {
    expect(notAnsweredTitles(week1)).toEqual(['Take a guess', 'Empty answer'])
  })

  it('a one-question choice is a quick one-liner; writing or several questions is not', () => {
    expect(isQuickChoice({ prompts: [{ id: 'a', kind: 'single', label: 'Guess?', options: ['x', 'y'] }] })).toBe(true)
    expect(isQuickChoice({ prompts: [text('a')] })).toBe(false)
    expect(isQuickChoice({ prompts: [{ id: 'a', kind: 'single', label: 'Guess?', options: ['x'] }, text('b')] })).toBe(false)
  })

  it('quiz results: by week in course order, lessons nobody finished left out', () => {
    const r = insightsByWeek([
      { weekTitle: 'Week 1', finished: 2, id: 1 },
      { weekTitle: 'Week 1', finished: 0, id: 2 },
      { weekTitle: 'Week 2', finished: 0, id: 3 },
      { weekTitle: 'Week 3', finished: 1, id: 4 },
    ])
    expect(r.map((w) => [w.weekTitle, w.items.map((x) => x.id)])).toEqual([
      ['Week 1', [1]],
      ['Week 3', [4]],
    ])
  })
  it('latest answers: proof and written answers first, newest first, then choice-only ones', () => {
    const choice = (id: string, at: string): ReviewExercise => ({ id, title: id, content: { prompts: [{ id: 'c', kind: 'single', label: 'Pick', options: ['x', 'y'] }] }, answer: { answers: { c: 'x' }, updatedAt: at, completedAt: at } })
    const items = [
      { exercise: choice('choice-new', '2026-12-24T12:00:00.000Z') },
      { exercise: ex('written-old', 'Written', { a: 'words' }, '2026-12-20T10:00:00.000Z') },
      { exercise: { ...choice('proof-choice', '2026-12-21T10:00:00.000Z'), title: 'Proof: one thing' } },
      { exercise: ex('written-new', 'Written', { b: 'more words' }, '2026-12-23T10:00:00.000Z') },
      { exercise: choice('choice-old', '2026-12-19T12:00:00.000Z') },
    ]
    expect(rankLatest(items, (x) => /^proof/i.test(x.title ?? '')).map((i) => i.exercise.id)).toEqual(['written-new', 'proof-choice', 'written-old', 'choice-new', 'choice-old'])
  })
})
