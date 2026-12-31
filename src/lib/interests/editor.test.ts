import { describe, expect, it } from 'vitest'
import { SEEDS, type InterestContent } from './content'
import { editProblems, editRefusal, fieldProblem, setLevel, setText, textFields } from './editor'
import { buildResult } from './result'
import { SAMPLE_PEOPLE, sampleAnswers } from './samples'

const KINDS = ['young', 'coach'] as const
const clone = (c: InterestContent) => structuredClone(c)
const FIXED = new Set(['schema', 'kind', 'id', 'type', 'strength', 'drawing', 'own', 'points', 'maxLength', 'optional'])

describe('every word is a field', () => {
  for (const kind of KINDS) {
    it(`${kind}: each text in the content, and nothing fixed`, () => {
      const c = SEEDS[kind]
      const leaves: string[] = []
      const walk = (v: unknown, path: (string | number)[]) => {
        const key = path[path.length - 1]
        if (typeof key === 'string' && FIXED.has(key)) return
        if (typeof v === 'string') leaves.push(path.join('.'))
        else if (Array.isArray(v)) v.forEach((x, i) => walk(x, [...path, i]))
        else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, [...path, k])
      }
      walk(c, [])
      const fields = textFields(c)
      expect(fields.map((f) => f.path.join('.'))).toEqual(leaves)
      expect(fields.length).toBeGreaterThan(150)
      // messages, the contact step and every answer's lines are in there
      for (const must of ['messages.firstFromCoach', 'contact.consent', 'questions.0.answers.0.scene', 'ui.back']) expect(fields.some((f) => f.path.join('.') === must)).toBe(true)
      expect(new Set(fields.map((f) => f.id)).size).toBe(fields.length)
      for (const f of fields) expect(f.label.trim().length).toBeGreaterThan(0)
    })
    it(`${kind}: the starting content has nothing to fix`, () => {
      expect(editProblems(SEEDS[kind])).toEqual([])
    })
  }
})

describe('each block', () => {
  const c = SEEDS.young
  const field = (cc: InterestContent, path: string) => textFields(cc).find((f) => f.path.join('.') === path)!
  it('an empty required text', () => {
    const x = setText(c, ['title'], '   ')
    expect(fieldProblem(field(x, 'title'))).toBe('This can’t be empty.')
    expect(editProblems(x).map((p) => p.id)).toEqual(['f-title'])
  })
  it('an empty optional text (proof, still, started) is fine', () => {
    const i = c.questions.findIndex((q) => q.type === 'scored')
    const j = c.questions[i].answers!.findIndex((a) => a.proof)
    expect(editProblems(setText(c, ['questions', i, 'answers', j, 'proof'], ''))).toEqual([])
  })
  it('text over its limit', () => {
    const f = field(c, 'intro')
    const x = setText(c, ['intro'], 'a'.repeat(f.max + 1))
    expect(fieldProblem(field(x, 'intro'))).toMatch(/^Too long: \d+ of \d+/)
    expect(editProblems(setText(c, ['intro'], '😀'.repeat(f.max)))).toEqual([]) // an emoji counts as one
  })
  it('an unknown {word}', () => {
    const x = setText(c, ['messages', 'checkIn'], 'Hi {first}, it’s {senderName}.')
    expect(fieldProblem(field(x, 'messages.checkIn'))).toMatch(/Unknown \{senderName\}\. You can use .*\{first\}/)
    expect(editProblems(setText(c, ['messages', 'checkIn'], 'Hi {first}, it’s {sender}.'))).toEqual([])
    expect(fieldProblem(field(setText(c, ['title'], 'Hi {name}'), 'title'))).toMatch(/can’t use any/)
    expect(fieldProblem(field(setText(c, ['title'], 'Hi {}'), 'title'))).toMatch(/Unknown \{\}/)
  })
  it('a low or medium answer without a next line and step (after a swap too)', () => {
    const i = c.questions.findIndex((q) => q.type === 'scored')
    const hi = c.questions[i].answers!.findIndex((a) => a.points === 3)
    const swapped = setLevel(c, i, hi, 1)
    const probs = editProblems(swapped)
    expect(probs.length).toBe(2)
    expect(probs.every((p) => p.id?.startsWith(`f-questions-${i}-answers-${hi}-`))).toBe(true)
    // writing them in fixes it
    let fixed = setText(swapped, ['questions', i, 'answers', hi, 'next'], 'Now try telling one person.')
    fixed = setText(fixed, ['questions', i, 'answers', hi, 'step'], 'Tell one person today.')
    expect(editProblems(fixed)).toEqual([])
  })
  it('a scored question without one low, one medium and one high answer', () => {
    const x = clone(c)
    const q = x.questions.find((y) => y.type === 'scored')!
    q.answers!.forEach((a) => { a.points = 3 })
    expect(editProblems(x).some((p) => /one low, one medium and one high/.test(p.text))).toBe(true)
  })
})

describe('swapping low / medium / high', () => {
  it('swaps with the answer that had the level; the results follow it', () => {
    const c = SEEDS.coach
    const i = c.questions.findIndex((q) => q.type === 'scored')
    const before = c.questions[i].answers!.map((a) => a.points)
    const low = before.indexOf(1), high = before.indexOf(3)
    const x = setLevel(c, i, low, 3)
    expect(x.questions[i].answers![low].points).toBe(3)
    expect(x.questions[i].answers![high].points).toBe(1)
    expect(c.questions[i].answers![low].points).toBe(1) // never changes the original
    // the sample people are matched by points, so the preview "Fill in" follows the swap
    for (const p of SAMPLE_PEOPLE.coach) expect(buildResult(x, sampleAnswers(x, p))).not.toBeNull()
  })
  it('only scored questions, levels 1 to 3', () => {
    const c = SEEDS.young
    const theme = c.questions.findIndex((q) => q.type === 'theme')
    expect(setLevel(c, theme, 0, 1)).toBe(c)
    expect(setLevel(c, c.questions.findIndex((q) => q.type === 'scored'), 0, 4)).toBe(c)
  })
})

describe('the server accepts only word changes and swaps', () => {
  const c = SEEDS.young
  it('word changes and a swap: accepted', () => {
    let x = setText(c, ['title'], 'What keeps coming back to you?')
    x = setLevel(x, x.questions.findIndex((q) => q.type === 'scored'), 0, 3)
    expect(editRefusal(c, x)).toBeNull()
    expect(editRefusal(c, JSON.parse(JSON.stringify(x)))).toBeNull()
  })
  it('anything else: refused', () => {
    const cases: [string, (x: InterestContent) => void][] = [
      ['an id', (x) => { x.questions[0].answers![0].id = 'new' }],
      ['a type', (x) => { x.questions[0].type = 'scored' }],
      ['a drawing', (x) => { const a = x.questions[0].answers![0]; a.drawing = 'coach-people' }],
      ['a question added', (x) => { x.questions.push(clone(c).questions[1]) }],
      ['a question removed', (x) => { x.questions.pop() }],
      ['questions reordered', (x) => { [x.questions[2], x.questions[3]] = [x.questions[3], x.questions[2]] }],
      ['an answer added', (x) => { x.questions[1].answers!.push({ id: 'z', text: 'z' }) }],
      ['an age choice removed', (x) => { x.questions.find((q) => q.type === 'age')!.answers!.pop() }],
      ['a key added', (x) => { (x as unknown as Record<string, unknown>).extra = 'x' }],
      ['a text made a number', (x) => { (x as unknown as Record<string, unknown>).title = 5 }],
      ['a limit', (x) => { x.own.maxLength = 900 }],
      ['two highs', (x) => { x.questions.find((q) => q.type === 'scored')!.answers!.forEach((a) => { a.points = 3 }) }],
      ['points on a non-scored answer', (x) => { x.questions[0].answers![0].points = 2 }],
      ['the own flag', (x) => { x.questions.find((q) => q.type === 'want')!.answers!.forEach((a) => { a.own = true }) }],
    ]
    for (const [name, change] of cases) {
      const x = clone(c)
      change(x)
      expect(editRefusal(c, x), name).not.toBeNull()
    }
    expect(editRefusal(c, null)).not.toBeNull()
    expect(editRefusal(c, setText(c, ['intro'], 'x'.repeat(2001)))).toBe('A text is far too long.')
  })
  it('setText never touches a fixed value', () => {
    expect(setText(c, ['questions', 0, 'answers', 0, 'id'], 'x')).toBe(c)
    expect(setText(c, ['questions', 0, 'type'], 'x')).toBe(c)
    expect(setText(c, ['nope', 'deeper'], 'x')).toBe(c)
  })
})

describe('field order', () => {
  it('is the seed order even when the keys come back in another order (jsonb)', () => {
    const shuffle = (v: unknown): unknown => Array.isArray(v) ? v.map(shuffle) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, shuffle(x)])) : v
    for (const kind of ['young', 'coach'] as const) {
      const seed = SEEDS[kind] as unknown as InterestContent
      const a = textFields(seed).map((f) => f.id)
      expect(textFields(shuffle(seed) as InterestContent).map((f) => f.id)).toEqual(a)
      expect(a[0]).toBe('f-title')
    }
  })
})
