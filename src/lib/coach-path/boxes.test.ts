import { describe, expect, it } from 'vitest'
import { EMPTY_PATH, type CoachPathFacts } from './core'
import { HOLD_LINE, blockTexts, coachReadyPassed, coachView, coursePlaceholderProblems, courseOpenForCoaches, keepLine, placeholdersIn } from './boxes'

const d = new Date('2026-12-20T12:00:00Z')
const meet: Partial<CoachPathFacts> = { callKeptAt: d, ref1At: d, ref2At: d, bgStatus: 'CLEAR' }
const f = (x: Partial<CoachPathFacts> = {}): CoachPathFacts => ({ ...EMPTY_PATH, ...x })
const open = { openCourseId: 'c1', started: false }
const soon = { openCourseId: null, started: false }
const BLAME = /fail|warning|not clear|pending|overdue|must|blocked|denied/i

describe('coach view: three boxes and one next step', () => {
  it('new coach, course open: the only button is Coach Ready', () => {
    const v = coachView(f(), open)
    expect(v.boxes.map((b) => [b.key, b.state])).toEqual([['MEET_US', 'OURS'], ['COACH_READY', 'YOURS'], ['PRACTICE', 'OURS']])
    expect(v.next).toEqual({ kind: 'BUTTON', label: 'Start Coach Ready', href: '/coach/learning/c1', line: 'Your next step' })
    expect(coachView(f(), { openCourseId: 'c1', started: true }).next).toMatchObject({ label: 'Carry on with Coach Ready' })
  })
  it('course not open: "Coming soon", never a dead button; our step is a plain line', () => {
    const v = coachView(f(), soon)
    expect(v.boxes[1]).toMatchObject({ state: 'SOON' })
    expect(v.boxes[1].line).toMatch(/Coming soon/)
    expect(v.next.kind).toBe('OURS')
    expect(v.boxes[0].line).toBe("We're arranging a short call with you, speaking with your references and finishing your background check.")
    expect(v.next).toEqual({ kind: 'OURS', line: "We're on it. Nothing for you to do right now." })
  })
  it('only Coach Ready left and not open yet: still makes sense, promises no email', () => {
    const v = coachView(f({ ...meet, practiceStatus: 'DONE' }), soon)
    expect(v.doneCount).toBe(2)
    expect(v.next).toEqual({ kind: 'OURS', line: "That's everything you can do for now. Coach Ready opens here soon." })
    expect(v.next.line).not.toMatch(/email/i)
  })
  it('passed course, practice next: we set the date', () => {
    const v = coachView(f({ ...meet, coachReadyPassedAt: d }), soon)
    expect(v.next).toEqual({ kind: 'OURS', line: "We'll be in touch to set your practice night. Nothing for you to do right now." })
  })
  it('practice second try reads friendly, not as a fail', () => {
    const v = coachView(f({ practiceStatus: 'SECOND_TRY' }), soon)
    expect(v.boxes[2].line).toMatch(/another one together/)
    expect(v.boxes[2].line).not.toMatch(BLAME)
  })
  it('all three done: Ready', () => {
    const v = coachView(f({ ...meet, coachReadyPassedAt: d, practiceStatus: 'DONE' }), open)
    expect(v.doneCount).toBe(3)
    expect(v.next.kind).toBe('READY')
  })
  it('background check pending: friendly words only', () => {
    const v = coachView(f({ callKeptAt: d, ref1At: d, ref2At: d, bgStatus: 'PENDING' }), soon)
    for (const t of [...v.boxes.map((b) => b.line), v.next.line]) expect(t).not.toMatch(BLAME)
    expect(v.boxes[0].line).toBe("We're finishing your background check.")
  })
  it('NOT_CLEAR: no boxes, no detail, only the neutral line', () => {
    const v = coachView(f({ ...meet, bgStatus: 'NOT_CLEAR', coachReadyPassedAt: d, practiceStatus: 'DONE' }), open)
    expect(v.boxes).toEqual([])
    expect(v.next).toEqual({ kind: 'HOLD', line: HOLD_LINE })
    expect(HOLD_LINE).not.toMatch(BLAME)
    expect(HOLD_LINE).not.toMatch(/background|check/i)
  })
})

describe('catching-up coaches keep their young people', () => {
  it('friendly line with counts; none for a new coach', () => {
    expect(keepLine(3, 1)).toBe('You keep everyone you already have (3 ambassadors and 1 group). Once your three steps are done, you can welcome new young people too.')
    expect(keepLine(1, 0)).toMatch(/\(1 ambassador\)/)
    expect(keepLine(0, 0)).toBeNull()
    expect(keepLine(3, 1)).not.toMatch(BLAME)
  })
})

describe('Coach Ready passed', () => {
  it('every question right by the coach at least once, in every quiz', () => {
    expect(coachReadyPassed([{ questionIds: ['a', 'b'], best: { a: true, b: true } }, { questionIds: ['c'], best: { c: true } }])).toBe(true)
    expect(coachReadyPassed([{ questionIds: ['a', 'b'], best: { a: true, b: false } }])).toBe(false)
    expect(coachReadyPassed([{ questionIds: ['a'], best: { a: true } }, { questionIds: ['c'], best: {} }])).toBe(false)
  })
  it('a course with no questions can never be passed', () => {
    expect(coachReadyPassed([])).toBe(false)
    expect(coachReadyPassed([{ questionIds: [], best: {} }])).toBe(false)
  })
  it('a question added before the pass must be answered right too', () => {
    expect(coachReadyPassed([{ questionIds: ['a', 'new'], best: { a: true } }])).toBe(false)
  })
  it('open only when published, for coaches, with quiz questions', () => {
    expect(courseOpenForCoaches({ status: 'PUBLISHED', allowedRoles: ['COACH'], quizQuestions: 3 })).toBe(true)
    expect(courseOpenForCoaches({ status: 'DRAFT', allowedRoles: ['COACH'], quizQuestions: 3 })).toBe(false)
    expect(courseOpenForCoaches({ status: 'PUBLISHED', allowedRoles: ['AMBASSADOR'], quizQuestions: 3 })).toBe(false)
    expect(courseOpenForCoaches({ status: 'PUBLISHED', allowedRoles: ['COACH'], quizQuestions: 0 })).toBe(false)
  })
})

describe('publish check: [placeholder] text', () => {
  it('finds bracket text, ignores links, pictures and tick boxes', () => {
    expect(placeholdersIn('Call [name and phone] now')).toEqual(['[name and phone]'])
    expect(placeholdersIn('See [the guide](https://x.org) and ![a drawing](/d.webp)')).toEqual([])
    expect(placeholdersIn('- [ ] one\n- [x] two')).toEqual([])
    expect(placeholdersIn(null)).toEqual([])
  })
  it('reads text, exercise and quiz blocks', () => {
    expect(blockTexts('LESSON_QUIZ', { questions: [{ text: 'Who? [contact]', why: '', options: [{ text: 'A', why: '[why]' }] }] }).flatMap(placeholdersIn)).toEqual(['[contact]', '[why]'])
    expect(blockTexts('EXERCISE', { intro: 'x', prompts: [{ label: 'Write to [name]' }] }).flatMap(placeholdersIn)).toEqual(['[name]'])
  })
  it('names the lesson, e.g. Round 7', () => {
    const problems = coursePlaceholderProblems([
      { title: 'Round 7', lessons: [{ title: 'If something feels wrong', blocks: [{ type: 'TEXT', title: null, content: { content: 'Tell [name and phone] straight away.' } }] }] },
      { title: 'Round 8', lessons: [{ title: 'Fine', blocks: [{ type: 'TEXT', title: null, content: { content: 'All [good](https://x.org).' } }] }] },
    ])
    expect(problems).toEqual(['Round 7, If something feels wrong: [name and phone]'])
  })
})
