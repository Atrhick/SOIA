import { describe, expect, it } from 'vitest'
import { SEEDS, type InterestContent } from './content'
import { editProblems, editRefusal, fieldProblem, fixedTexts, isBlank, setLevel, setText, textFields, unlabelledFields, WORD_MEANING } from './editor'
import { buildResult } from './result'
import { SAMPLE_PEOPLE, sampleAnswers } from './samples'

const KINDS = ['young', 'coach'] as const
const clone = (c: InterestContent) => structuredClone(c)
/**
 * Every string in a seed must be a field, or be on this list, which says why it isn't. A new kind of text that
 * nobody listed fails here (that's how own.label/hint/eyebrow/close were missed once).
 */
const NOT_FIELDS: [match: (path: string, c: InterestContent) => boolean, why: string][] = [
  [(p) => p === 'kind', 'which assessment this is'],
  [(p) => /^strengths\.\d+\.id$/.test(p), 'strength id'],
  [(p) => /^questions\.\d+\.(id|type|strength)$/.test(p), 'question id, type and strength'],
  [(p) => /^questions\.\d+\.answers\.\d+\.(id|strength|drawing)$/.test(p), 'answer id, strength and drawing'],
  [(p, c) => { const m = /^questions\.(\d+)\.answers\.\d+\.text$/.exec(p); return !!m && c.questions[+m[1]].type === 'age' }, 'the age choices are fixed (under-18 rules)'],
  [(p, c) => { const m = /^questions\.(\d+)\.text$/.exec(p); return !!m && c.questions[+m[1]].type === 'theme' }, 'question 1 is the title, written from the title field'],
]

describe('every word is a field', () => {
  for (const kind of KINDS) {
    it(`${kind}: every string is a field or on the NOT_FIELDS list`, () => {
      const c = SEEDS[kind]
      const fields = new Set(textFields(c).map((f) => f.path.join('.')))
      const missing: string[] = []
      const walk = (v: unknown, path: (string | number)[]) => {
        if (typeof v === 'string') {
          const p = path.join('.')
          const listed = NOT_FIELDS.some(([m]) => m(p, c))
          if (fields.has(p) === listed) missing.push(`${p}${listed ? ' (listed AND a field)' : ''}`)
        } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, [...path, i]))
        else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, [...path, k])
      }
      walk(c, [])
      expect(missing).toEqual([])
      expect(fields.size).toBeGreaterThan(150)
      for (const must of ['own.label', 'own.hint', 'own.eyebrow', 'own.close', 'messages.firstFromCoach', 'contact.consent', 'questions.0.answers.0.scene', 'ui.back']) expect(fields.has(must), must).toBe(true)
      expect(new Set(textFields(c).map((f) => f.id)).size).toBe(fields.size)
    })
    it(`${kind}: every field has a plain label`, () => {
      expect(unlabelledFields(SEEDS[kind])).toEqual([])
      for (const f of textFields(SEEDS[kind])) {
        expect(f.label, f.id).not.toMatch(/[a-z][A-Z]|·|\bstage \d/)
        expect(f.section, f.id).not.toMatch(/stage \d/)
      }
    })
    it(`${kind}: the age choices are shown as fixed text`, () => {
      const fixed = fixedTexts(SEEDS[kind])
      const ageQ = SEEDS[kind].questions.findIndex((q) => q.type === 'age')
      expect(fixed.map((x) => x.value)).toEqual(ageQ >= 0 ? SEEDS[kind].questions[ageQ].answers!.map((a) => a.text) : [])
      for (const x of fixed) expect(x.why).toBe('Fixed, because the under-18 rules depend on it.')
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
  it('the age choices can’t change (under-18 rules)', () => {
    const ageQ = c.questions.findIndex((q) => q.type === 'age')
    const x = clone(c); x.questions[ageQ].answers![1].text = '14 to 17'
    expect(editRefusal(c, x)).toMatch(/age choices/)
    expect(setText(c, ['questions', ageQ, 'answers', 1, 'text'], '14 to 17')).toBe(c)
    expect(textFields(c).some((f) => f.path[1] === ageQ && f.path[2] === 'answers')).toBe(false)
  })
  it('question 1 is written from the title, and can’t drift from it', () => {
    const x = setText(c, ['title'], 'What keeps coming back to you?')
    expect(x.questions[0].text).toBe('What keeps coming back to you?')
    expect(editRefusal(c, x)).toBeNull()
    const drift = clone(c); drift.questions[0].text = 'Something else'
    expect(editRefusal(c, drift)).not.toBeNull()
    const onlyTitle = clone(c); onlyTitle.title = 'New title'
    expect(editRefusal(c, onlyTitle)).not.toBeNull()
    expect(setText(c, ['questions', 0, 'text'], 'x')).toBe(c)
  })
  it('the own-words block is editable', () => {
    for (const k of ['label', 'hint', 'eyebrow', 'close']) {
      const x = setText(c, ['own', k], `New ${k}`)
      expect((x.own as unknown as Record<string, string>)[k]).toBe(`New ${k}`)
      expect(editRefusal(c, x)).toBeNull()
    }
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

describe('small rules', () => {
  it('invisible characters alone count as empty', () => {
    for (const v of ['', '   ', '\u200B', '\u200B\u200C\u200D', '\uFEFF', ' \u2060 ', '\u00AD']) expect(isBlank(v), JSON.stringify(v)).toBe(true)
    expect(isBlank('a\u200B')).toBe(false)
    const x = setText(SEEDS.young, ['title'], '\u200B')
    expect(editProblems(x).some((p) => p.id === 'f-title')).toBe(true)
  })
  it('every {word} the content uses has a meaning', () => {
    for (const kind of KINDS) for (const f of textFields(SEEDS[kind])) for (const w of f.words) expect(WORD_MEANING[w], w).toBeTruthy()
  })
})
