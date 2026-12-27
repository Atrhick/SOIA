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
  it('new coach, course open: the only button is Coach Ready; times shown', () => {
    const v = coachView(f(), open)
    expect(v.boxes.map((b) => [b.key, b.state, b.time])).toEqual([['MEET_US', 'OURS', '45 minutes'], ['COACH_READY', 'YOURS', 'About 30 minutes'], ['PRACTICE', 'OURS', '90 minutes']])
    expect(v.next).toEqual({ kind: 'BUTTON', label: 'Start Coach Ready', href: '/coach/learning/c1', line: 'Your next step' })
    expect(coachView(f(), { openCourseId: 'c1', started: true }).next).toMatchObject({ label: 'Carry on with Coach Ready' })
  })
  it('Meet us lists only what is left and claims nothing has started', () => {
    expect(coachView(f(), soon).boxes[0].line).toBe("A short, friendly call and two references. We'll contact you to set these up.")
    expect(coachView(f({ callKeptAt: d, ref1At: d }), soon).boxes[0].line).toBe("One more reference. We'll contact you to set this up.")
    // The background check is no longer in Meet us: it comes last.
    expect(coachView(f({ callKeptAt: d, ref1At: d, ref2At: d }), soon).boxes[0].state).toBe('DONE')
    for (const x of [f(), f({ callKeptAt: d })]) expect(coachView(x, soon).boxes[0].line).not.toMatch(/arranging|speaking|finishing|on it/i)
  })
  it('course not open: "Coming soon", never a dead button; our step is a plain line', () => {
    const v = coachView(f(), soon)
    expect(v.boxes[1]).toMatchObject({ state: 'SOON', line: "It will open here when it's ready." })
    expect(v.next).toEqual({ kind: 'OURS', line: "Nothing for you to do right now. We'll contact you about the next step." })
  })
  it('only Coach Ready left and not open yet: still makes sense, promises no email', () => {
    const v = coachView(f({ ...meet, practiceStatus: 'DONE' }), soon)
    expect(v.doneCount).toBe(2)
    expect(v.next).toEqual({ kind: 'OURS', line: "That's everything you can do for now. Coach Ready opens here soon." })
    expect(v.next.line).not.toMatch(/email/i)
  })
  it('practice wording: friendly second try, done says thanks', () => {
    expect(coachView(f({ practiceStatus: 'SECOND_TRY' }), soon).boxes[2].line).toBe("Let's do another one together. We'll set the date with you.")
    expect(coachView(f({ practiceStatus: 'SECOND_TRY' }), soon).boxes[2].line).not.toMatch(BLAME)
    expect(coachView(f({ practiceStatus: 'DONE' }), soon).boxes[2].line).toBe('Done. Thanks for joining in.')
  })
  it('finished every quiz but an answer was shown: nearly there, straight to that round', () => {
    const one = coachView(f(), { openCourseId: 'c1', started: true, retry: { count: 1, lessonId: 'l7' } })
    expect(one.next).toEqual({ kind: 'BUTTON', label: 'Try it again', href: '/coach/learning/c1/l7', line: 'Nearly there. 1 question to try again.' })
    expect(one.boxes[1].line).toBe('Nearly there. 1 question to try again.')
    expect(coachView(f(), { openCourseId: 'c1', started: true, retry: { count: 3, lessonId: 'l2' } }).next).toMatchObject({ line: 'Nearly there. 3 questions to try again.', href: '/coach/learning/c1/l2' })
  })
  it('all three done: Ready with the badge', () => {
    const v = coachView(f({ ...meet, coachReadyPassedAt: d, practiceStatus: 'DONE' }), open)
    expect(v.doneCount).toBe(3)
    expect(v.next).toMatchObject({ kind: 'READY', badge: true, button: null })
  })
  it('Ready by override: boxes as they really are, no badge, keeps the Coach Ready button', () => {
    const v = coachView(f({ bgStatus: 'CLEAR', readyOverrideAt: d }), open)
    expect(v.boxes.map((b) => b.state)).toEqual(['OURS', 'YOURS', 'OURS'])
    expect(v.doneCount).toBe(0)
    expect(v.boxes.map((b) => b.line).join(' ')).not.toMatch(/Every answer right|getting to know us|Thanks for joining/)
    expect(v.next).toMatchObject({ kind: 'READY', badge: false, button: { label: 'Start Coach Ready', href: '/coach/learning/c1' } })
    expect(coachView(f({ bgStatus: 'CLEAR', readyOverrideAt: d }), soon).next).toMatchObject({ kind: 'READY', badge: false, button: null })
    expect(coachView(f({ bgStatus: 'CLEAR', readyOverrideAt: d, coachReadyPassedAt: d }), open).next).toMatchObject({ kind: 'READY', badge: true, button: null })
  })
  it('three done, check not back: the final check is the last thing (no form built; staff send it)', () => {
    const v = coachView(f({ callKeptAt: d, ref1At: d, ref2At: d, coachReadyPassedAt: d, practiceStatus: 'DONE' }), open)
    expect(v.doneCount).toBe(3)
    expect(v.next).toEqual({ kind: 'OURS', line: "Nice work, all three done. Last thing: your background check. We'll email you a permission form." })
    const w = coachView(f({ callKeptAt: d, ref1At: d, ref2At: d, coachReadyPassedAt: d, practiceStatus: 'DONE', bgStatus: 'PENDING' }), open)
    expect(w.next).toEqual({ kind: 'OURS', line: "We're waiting for your background check. Nothing for you to do." })
  })
  it('background check pending: friendly words only', () => {
    const v = coachView(f({ callKeptAt: d, ref1At: d, ref2At: d, bgStatus: 'PENDING' }), soon)
    for (const t of [...v.boxes.map((b) => b.line), v.next.line]) expect(t).not.toMatch(BLAME)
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
