import { describe, it, expect } from 'vitest'
import {
  applyAnswer,
  currentQuestionIndex,
  displayedQuestionIndex,
  emptyQuizState,
  firstTryCorrect,
  headingSlug,
  resolveLookBack,
  isMulti,
  isRightPick,
  optionOrder,
  parseQuizMarkdown,
  readQuizContent,
  readQuizState,
  revealAnswer,
  roundComplete,
  roundSummary,
  startRetake,
  type LessonQuizContent,
} from './lesson-quiz'

const MD = `1. Why did Owen not apply?
- [ ] He wasn't qualified :: It sounds likely, but the post never said so.
- [x] He decided for them :: Right. He said no before they could.
- [ ] He was busy :: Nothing in the story says so.
Why: The first no often comes from us.
Look back: The story you tell yourself

2. Which of these are proof?
- [x] A message you sent :: Yes, it happened.
- [x] A meeting you went to :: Yes.
- [ ] A plan in your head :: Not yet: nobody can see it.
Why: Proof is something you did.
Look back: Proof I'm becoming
`

const quiz = (): LessonQuizContent => parseQuizMarkdown(MD)

describe('parseQuizMarkdown', () => {
  it('reads questions, answers with reasons, why and look back', () => {
    const q = quiz()
    expect(q.questions).toHaveLength(2)
    const [a, b] = q.questions
    expect(a.text).toBe('Why did Owen not apply?')
    expect(a.options.map((o) => o.correct)).toEqual([false, true, false])
    expect(a.options[0].why).toBe('It sounds likely, but the post never said so.')
    expect(a.why).toBe('The first no often comes from us.')
    expect(a.lookBack).toBe('The story you tell yourself')
    expect(isMulti(a)).toBe(false)
    expect(isMulti(b)).toBe(true)
    expect(readQuizContent(q)).toEqual(q) // valid as stored content
  })

  it('warns about missing answers and reasons, and leaves broken questions out', () => {
    const warnings: string[] = []
    const q = parseQuizMarkdown('1. No right one?\n- [ ] a :: x\n- [ ] b :: y\nWhy: z\n\n2. Fine?\n- [x] yes\n- [ ] no :: because\n', warnings, 'w1')
    expect(q.questions.map((x) => x.text)).toEqual(['Fine?'])
    expect(warnings.some((w) => w.includes('no right answer'))).toBe(true)
    expect(warnings.some((w) => w.includes('no "Why:"'))).toBe(true)
    expect(warnings.some((w) => w.includes('"yes" has no reason'))).toBe(true)
  })
})

describe('scoring', () => {
  it('choose one: right only with the right answer', () => {
    const [a] = quiz().questions
    expect(isRightPick(a, [a.options[1].id])).toBe(true)
    expect(isRightPick(a, [a.options[0].id])).toBe(false)
  })
  it('choose all that apply: exactly the right set', () => {
    const [, b] = quiz().questions
    expect(isRightPick(b, [b.options[0].id, b.options[1].id])).toBe(true)
    expect(isRightPick(b, [b.options[0].id])).toBe(false)
    expect(isRightPick(b, b.options.map((o) => o.id))).toBe(false)
  })
})

describe('taking the quiz', () => {
  it('wrong then right: first try kept as wrong, best as right, moves on', () => {
    const c = quiz()
    const [a, b] = c.questions
    let s = emptyQuizState(c)
    expect(currentQuestionIndex(c, s)).toBe(0)
    let r = applyAnswer(c, s, a.id, [a.options[0].id])
    expect(r.right).toBe(false)
    s = r.state
    expect(currentQuestionIndex(c, s)).toBe(0) // try again
    r = applyAnswer(c, s, a.id, [a.options[1].id])
    expect(r.right).toBe(true)
    s = r.state
    expect(s.questions[a.id]).toMatchObject({ firstTry: false, best: true, tries: 2, roundFirst: false, roundDone: true })
    expect(currentQuestionIndex(c, s)).toBe(1)
    s = applyAnswer(c, s, b.id, [b.options[0].id, b.options[1].id], new Date('2026-12-25T10:00:00Z')).state
    expect(roundComplete(c, s)).toBe(true)
    expect(s.finishedAt).toBe('2026-12-25T10:00:00.000Z')
    expect(s.rounds).toBe(1)
    expect(roundSummary(c, s)).toMatchObject({ total: 2, rightFirstTime: 1 })
    expect(roundSummary(c, s).review.map((q) => q.id)).toEqual([a.id])
    expect(firstTryCorrect(c, s)).toBe(1)
  })

  it('ignores tries on a question already done, and empty picks', () => {
    const c = quiz()
    const [a] = c.questions
    const s1 = applyAnswer(c, emptyQuizState(c), a.id, [a.options[1].id]).state
    expect(applyAnswer(c, s1, a.id, [a.options[0].id]).right).toBeNull()
    expect(applyAnswer(c, s1, 'nope', [a.options[0].id]).right).toBeNull()
    expect(applyAnswer(c, emptyQuizState(c), a.id, []).right).toBeNull()
  })

  it('offers the answer only after two wrong tries; it counts as done, not right', () => {
    const c = quiz()
    const [a] = c.questions
    let s = applyAnswer(c, emptyQuizState(c), a.id, [a.options[0].id]).state
    expect(revealAnswer(c, s, a.id)).toBe(s) // not yet
    s = applyAnswer(c, s, a.id, [a.options[2].id]).state
    s = revealAnswer(c, s, a.id)
    expect(s.questions[a.id]).toMatchObject({ roundDone: true, revealed: true, best: false, firstTry: false })
  })

  it('a retake keeps first try and best, and resets the round', () => {
    const c = quiz()
    const [a, b] = c.questions
    let s = applyAnswer(c, emptyQuizState(c), a.id, [a.options[1].id]).state
    s = applyAnswer(c, s, b.id, [b.options[2].id]).state
    s = applyAnswer(c, s, b.id, [b.options[0].id, b.options[1].id]).state
    const finishedAt = s.finishedAt
    s = startRetake(c, s)
    expect(s.round).toBe(2)
    expect(currentQuestionIndex(c, s)).toBe(0)
    expect(s.questions[b.id]).toMatchObject({ firstTry: false, best: true, roundFirst: null, roundDone: false, picked: [] })
    s = applyAnswer(c, s, a.id, [a.options[1].id]).state
    s = applyAnswer(c, s, b.id, [b.options[0].id, b.options[1].id]).state
    expect(s.rounds).toBe(2)
    expect(s.finishedAt).toBe(finishedAt) // the first finish is kept
    expect(roundSummary(c, s).rightFirstTime).toBe(2)
    expect(firstTryCorrect(c, s)).toBe(1) // still the very first try
  })

  it('a retake cannot start before the round is done', () => {
    const c = quiz()
    const s = emptyQuizState(c)
    expect(startRetake(c, s)).toBe(s)
  })

  it('reads saved state safely, fitting it to edited questions', () => {
    const c = quiz()
    const [a] = c.questions
    const saved = applyAnswer(c, emptyQuizState(c), a.id, [a.options[1].id]).state
    const edited: LessonQuizContent = { questions: [a, { ...c.questions[1], id: 'new' }] }
    const back = readQuizState(edited, JSON.parse(JSON.stringify(saved)))
    expect(back.questions[a.id].roundDone).toBe(true)
    expect(back.questions.new).toMatchObject({ tries: 0, roundDone: false })
    expect(readQuizState(c, 'junk')).toEqual(emptyQuizState(c))
  })
})

describe('answer order', () => {
  it('as written the first time; shuffled, and the same everywhere, on a retake', () => {
    const [a] = quiz().questions
    expect(optionOrder(a, 1)).toEqual(a.options)
    const r2 = optionOrder(a, 2)
    expect(r2.map((o) => o.id).sort()).toEqual(a.options.map((o) => o.id).sort())
    expect(r2.map((o) => o.id)).not.toEqual(a.options.map((o) => o.id))
    expect(optionOrder(a, 2)).toEqual(r2)
  })
})

describe('headingSlug', () => {
  it('makes stable anchors', () => {
    expect(headingSlug("Proof I'm **becoming**")).toBe('h-proof-im-becoming')
    expect(headingSlug('The story you tell yourself')).toBe('h-the-story-you-tell-yourself')
  })
})

describe('question on screen', () => {
  it('after "Show me the answer" keeps the revealed question, not the next one', () => {
    const c = quiz()
    const [a, b] = c.questions
    let s = emptyQuizState(c)
    s = applyAnswer(c, s, a.id, [a.options[0].id]).state
    s = applyAnswer(c, s, a.id, [a.options[2].id]).state
    s = revealAnswer(c, s, a.id)
    expect(currentQuestionIndex(c, s)).toBe(1) // state has moved on
    expect(displayedQuestionIndex(c, s, { revealedId: a.id })).toBe(0) // screen has not
    expect(displayedQuestionIndex(c, s)).toBe(1)
    // On the last question the round is over, but the revealed question still shows.
    s = applyAnswer(c, s, b.id, [b.options[2].id]).state
    s = applyAnswer(c, s, b.id, [b.options[2].id]).state
    s = revealAnswer(c, s, b.id)
    expect(currentQuestionIndex(c, s)).toBe(-1)
    expect(displayedQuestionIndex(c, s, { revealedId: b.id })).toBe(1)
  })

  it('after a right answer keeps the answered question until Next', () => {
    const c = quiz()
    const [a] = c.questions
    const s = applyAnswer(c, emptyQuizState(c), a.id, [a.options[1].id]).state
    expect(displayedQuestionIndex(c, s, { feedbackId: a.id })).toBe(0)
  })
})

describe('resolveLookBack', () => {
  const lessons = [
    { id: 'a', title: 'What other people see', group: 'Week 1: Self-Awareness' },
    { id: 'b', title: 'What other people see', group: 'Week 10: Project' },
    { id: 'c', title: 'Welcome', group: 'Getting started' },
  ]
  it('finds the lesson in the named group ("Week 1" never means week 10)', () => {
    expect(resolveLookBack('Week 1, What other people see', lessons).lesson?.id).toBe('a')
    expect(resolveLookBack('Week 10, what other people see', lessons).lesson?.id).toBe('b')
    expect(resolveLookBack('Getting started, Welcome', lessons).lesson?.id).toBe('c')
  })
  it('a group with no such lesson is unmatched; plain text is a heading on the page', () => {
    expect(resolveLookBack('Week 1, Nope', lessons)).toEqual({ lesson: null, unmatched: true })
    expect(resolveLookBack('The no you said first', lessons)).toEqual({ lesson: null, unmatched: false })
    expect(resolveLookBack('Yes, and no', lessons)).toEqual({ lesson: null, unmatched: false })
  })
})
