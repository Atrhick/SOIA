import { describe, expect, it } from 'vitest'
import { SEEDS, contentProblems, type InterestContent, type InterestKindKey } from './content'
import { buildResult } from './result'
import { screenForStep, stepOf } from './visit'
import { editProblems, placeKind, textFields, unlabelledFields } from './editor'
import y1 from './seeds/previous/young-1.json'
import c1 from './seeds/previous/coach-1.json'

// 10 questions: no typed last question, so the last tap question ("What usually stops you") finishes.
// Built from any content (the live seeds or a stand-in) the same way the new seeds are made.
const ten = (c: InterestContent): InterestContent => {
  const x = structuredClone(c)
  x.questions = x.questions.filter((q) => q.type !== 'text')
  delete x.ui.seePage; delete x.ui.skip
  return x
}
const eleven = { young: y1 as unknown as InterestContent, coach: c1 as unknown as InterestContent }
const TEN = { young: SEEDS.young.questions.some((q) => q.type === 'text') ? ten(SEEDS.young) : SEEDS.young, coach: SEEDS.coach.questions.some((q) => q.type === 'text') ? ten(SEEDS.coach) : SEEDS.coach }
const KINDS: InterestKindKey[] = ['young', 'coach']

/** Every question answered with its first answer (own words never picked). */
function allFirst(c: InterestContent) {
  const picks: Record<string, string> = {}
  for (const q of c.questions) {
    if (!q.answers) continue
    const a = q.type === 'want' ? q.answers.find((x) => !x.own)! : q.type === 'age' ? q.answers.find((x) => x.id === 'adult') ?? q.answers[0] : q.answers[0]
    picks[q.id] = a.id
  }
  return { picks }
}

describe('the shape: zero or one typed question, and if there is one it is last', () => {
  for (const k of KINDS) {
    it(`${k}: 10 questions without a typed one are fine, 11 with one too`, () => {
      expect(TEN[k].questions).toHaveLength(10)
      expect(contentProblems(TEN[k])).toEqual([])
      expect(contentProblems(eleven[k])).toEqual([])
    })
    it(`${k}: a typed question anywhere but last, or two of them, is refused`, () => {
      const t = eleven[k].questions.find((q) => q.type === 'text')!
      const notLast = structuredClone(TEN[k]); notLast.questions.splice(3, 0, t)
      expect(contentProblems(notLast)).toContain('The typed question must be the last one.')
      const two = structuredClone(eleven[k]); two.questions.push({ ...t, id: 'text2' })
      expect(contentProblems(two)).toContain('There can be at most one typed question.')
    })
  }
  it('a doubt always comes with its reply (and the reply with its doubt)', () => {
    const c = structuredClone(TEN.coach)
    const block = c.questions.find((q) => q.type === 'block')!
    const withDoubt = block.answers!.find((a) => a.doubt)!
    withDoubt.doubt = { quote: 'Time.', reply: '  ' }
    expect(contentProblems(c).some((p) => /needs both the doubt and our reply/.test(p))).toBe(true)
    withDoubt.doubt = { quote: '', reply: 'We will help.' }
    expect(contentProblems(c).some((p) => /needs both the doubt and our reply/.test(p))).toBe(true)
    // In the editor it's said at the empty field, with a link (not twice).
    const ep = editProblems(c)
    expect(ep.some((p) => p.id && /can’t be empty/.test(p.text))).toBe(true)
    expect(ep.some((p) => /needs both the doubt/.test(p.text))).toBe(false)
  })
})

describe('the results without a typed question', () => {
  for (const k of KINDS) {
    it(`${k}: complete after the last tap question; a typed text left in saved answers never shows`, () => {
      const a = allFirst(TEN[k])
      const r = buildResult(TEN[k], { ...a, text: 'Left over from an older visit' })!
      expect(r).not.toBeNull()
      expect(r.quote).toBeNull()
      const block = TEN[k].questions.find((q) => q.type === 'block')!
      expect(buildResult(TEN[k], { picks: { ...a.picks, [block.id]: '' } })).toBeNull()
    })
  }
  it('a doubt on a young adults answer is shown with its reply, as for coaches', () => {
    const c = structuredClone(TEN.young)
    const block = c.questions.find((q) => q.type === 'block')!
    block.answers![1].doubt = { quote: 'I don’t know where to start.', reply: 'Most people don’t. That’s what the group is for.' }
    const a = allFirst(c); a.picks[block.id] = block.answers![1].id
    const r = buildResult(c, a)!
    expect(r.doubt).toEqual({ heading: c.ui.doubtHeading.replace('{quote}', 'I don’t know where to start.'), reply: 'Most people don’t. That’s what the group is for.' })
  })
})

describe('Back and Forward with 10 questions', () => {
  for (const k of KINDS) {
    it(`${k}: the results are step 10; Back reaches question 10 with its answer kept`, () => {
      const c = TEN[k]
      const a = allFirst(c)
      expect(stepOf({ at: 'result', i: 9 }, c.questions.length)).toBe(10)
      expect(screenForStep(c, a, 10)).toEqual({ at: 'result', i: 9 })
      expect(screenForStep(c, a, 9)).toEqual({ at: 'quiz', i: 9 })
      // Forward to the results with the last answer missing stops at question 10.
      const block = c.questions[9]
      expect(block.type).toBe('block')
      const { [block.id]: _gone, ...rest } = a.picks
      expect(screenForStep(c, { picks: rest }, 10)).toEqual({ at: 'quiz', i: 9 })
    })
  }
})

describe('the editor', () => {
  for (const k of KINDS) {
    it(`${k}: no typed question, so no "See my results" or "Skip" fields; with one, they are there`, () => {
      const ids = (c: InterestContent) => textFields(c).map((f) => f.path.join('.'))
      expect(ids(TEN[k]).filter((p) => p === 'ui.seePage' || p === 'ui.skip')).toEqual([])
      expect(ids(eleven[k])).toEqual(expect.arrayContaining(['ui.seePage', 'ui.skip']))
      // Even if the keys were still there, they're hidden without a typed question.
      const kept = structuredClone(TEN[k]); kept.ui.seePage = 'See'; kept.ui.skip = 'Skip'
      expect(placeKind(kept, ['ui', 'seePage'])).toBe('code')
      expect(ids(kept).filter((p) => p === 'ui.seePage' || p === 'ui.skip')).toEqual([])
      expect(unlabelledFields(TEN[k])).toEqual([])
    })
  }
  it('young adults doubts are listed and labelled like the coaches ones', () => {
    const c = structuredClone(TEN.young)
    const bi = c.questions.findIndex((q) => q.type === 'block')
    c.questions[bi].answers!.forEach((a) => { a.doubt = { quote: 'q', reply: 'r' } })
    const f = textFields(c).filter((x) => x.path[0] === 'questions' && x.path[1] === bi && x.path[4] === 'doubt')
    expect(f).toHaveLength(c.questions[bi].answers!.length * 2)
    expect(f.every((x) => x.required)).toBe(true)
    expect(f.filter((x) => x.path[5] === 'quote').every((x) => /the doubt in their own words/.test(x.label))).toBe(true)
    expect(f.filter((x) => x.path[5] === 'reply').every((x) => /our reply to that doubt/.test(x.label))).toBe(true)
    expect(unlabelledFields(c)).toEqual([])
  })
})
