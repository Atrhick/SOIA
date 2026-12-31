import { describe, expect, it } from 'vitest'
import { SEEDS, contentProblems, type InterestAnswers, type InterestContent, type InterestKindKey } from './content'
import { buildResult, levelOf } from './result'
import { SAMPLE_PEOPLE, sampleAnswers } from './samples'

const KINDS: InterestKindKey[] = ['young', 'coach']

describe('the starting content', () => {
  for (const k of KINDS) it(`${k}: passes the shape check`, () => expect(contentProblems(SEEDS[k])).toEqual([]))
})

describe('the sample page’s six people get the sample’s page, line for line', () => {
  for (const k of KINDS) {
    for (const p of SAMPLE_PEOPLE[k]) {
      it(`${k}: ${p.name}`, () => {
        const r = buildResult(SEEDS[k], sampleAnswers(SEEDS[k], p))!
        const l = p.lines as Record<string, unknown>
        expect(r).not.toBeNull()
        expect({
          eyebrow: r.eyebrow, headline: r.headline, when: r.when, scene: r.scene, closing: r.closing, quote: r.quote,
          proofs: r.proofs, nothingYet: r.nothingYet, levels: r.levels.map((v) => ({ name: v.name, label: v.label, picked: v.note !== null })),
          next: r.next, step: r.step, doubt: r.doubt,
        }).toEqual(l)
      })
    }
  }
})

// ---------- every combination, checked against the rules written out a second, plainer way ----------

function combos(n: number): number[][] {
  const out: number[][] = []
  const v = Array(n).fill(1)
  for (;;) {
    out.push([...v])
    let i = n - 1
    while (i >= 0 && v[i] === 3) { v[i] = 1; i-- }
    if (i < 0) return out
    v[i]++
  }
}

function expected(c: InterestContent, pts: number[], wantId: string) {
  const scoredQs = c.questions.filter((q) => q.type === 'scored')
  const ans = scoredQs.map((q, i) => q.answers!.find((a) => a.points === pts[i])!)
  const sum = (s: string) => scoredQs.reduce((n, q, i) => n + (q.strength === s ? pts[i] : 0), 0)
  const want = c.questions.find((q) => q.type === 'want')!.answers!.find((a) => a.id === wantId)!
  let picked = want.strength ?? ''
  if (want.own) {
    // lowest result, first in the list on a tie
    let best = c.strengths[0].id
    for (const s of c.strengths) if (sum(s.id) < sum(best)) best = s.id
    picked = best
  }
  const idx = scoredQs.map((q, i) => i).filter((i) => scoredQs[i].strength === picked)
  const [i1, i2] = idx
  const lowI = pts[i2] < pts[i1] ? i2 : i1
  const strength = c.strengths.find((s) => s.id === picked)!
  const next = pts[lowI] === 3 ? strength.high : { next: ans[lowI].next!, step: ans[lowI].step! }
  // proofs
  const withProof = scoredQs.map((q, i) => i).filter((i) => (ans[i].proof ?? '').trim())
  const byPoints = [...withProof].sort((a, b) => pts[b] - pts[a] || a - b)
  const first = byPoints.find((i) => scoredQs[i].strength === picked)
  const order = first === undefined ? byPoints : [first, ...byPoints.filter((i) => i !== first)]
  return { picked, sums: c.strengths.map((s) => sum(s.id)), next, order: order.map((i) => ans[i].proof!) }
}

describe('every combination of scored answers and every picked strength, both sets, own words included', () => {
  for (const k of KINDS) {
    it(`${k}: levels, next line, step and proof order follow the rules; nothing blank`, () => {
      const c = SEEDS[k]
      const qs = (t: string) => c.questions.find((q) => q.type === t)!
      const scoredQs = c.questions.filter((q) => q.type === 'scored')
      const wants = qs('want').answers!.map((a) => a.id)
      const themes = qs('theme').answers!
      const blocks = qs('block').answers!
      const abouts = c.questions.find((q) => q.type === 'about')?.answers ?? []
      let n = 0
      for (const pts of combos(scoredQs.length)) {
        for (const w of wants) {
          n++
          const picks: Record<string, string> = { [qs('theme').id]: themes[n % themes.length].id, [qs('block').id]: blocks[n % blocks.length].id, [qs('want').id]: w }
          if (k === 'young') picks.age = 'adult'
          const about = abouts.length ? abouts[n % abouts.length] : null
          if (about) picks[c.questions.find((q) => q.type === 'about')!.id] = about.id
          scoredQs.forEach((q, i) => { picks[q.id] = q.answers!.find((a) => a.points === pts[i])!.id })
          const a: InterestAnswers = { picks, own: w === 'own' ? 'My own sentence 😀 <b>here</b>' : undefined, text: n % 2 ? 'Something typed' : '' }
          const r = buildResult(c, a)!
          const e = expected(c, pts, w)
          expect(r.picked).toBe(e.picked)
          expect(r.levels.map((l) => l.level)).toEqual(e.sums.map(levelOf))
          expect(r.levels.map((l) => l.label)).toEqual(e.sums.map((s) => c.levels[s >= 5 ? 2 : s === 4 ? 1 : 0]))
          expect(r.levels.filter((l) => l.note).map((l) => l.id)).toEqual([e.picked])
          expect(r.next).toBe(e.next.next)
          expect(r.step).toBe(e.next.step)
          const opening = (about?.started ?? '').trim()
          expect(r.proofs).toEqual(opening ? [opening, ...e.order.slice(0, 2)] : e.order.slice(0, 3))
          expect(r.nothingYet).toBe(r.proofs.length ? null : c.results.nothingYet)
          if (w === 'own') {
            expect(r.headline).toBe('“My own sentence 😀 <b>here</b>”')
            expect(r.eyebrow).toBe(c.own.eyebrow)
            expect(r.nextHeading).toBe(c.results.ownNextHeading)
            expect(r.closing.startsWith(c.own.close)).toBe(true)
            expect(r.levels.find((l) => l.note)!.note).toBe(c.results.suggestedNote)
          } else {
            expect(r.headline).toBe(c.strengths.find((s) => s.id === w)!.headline)
            expect(r.nextHeading).toBe(c.results.nextHeading)
          }
          for (const t of [r.eyebrow, r.headline, r.when, r.scene, r.closing, r.next, r.step, r.startedHeading, r.levelsHeading, r.nextHeading, r.stepHeading, ...r.proofs]) {
            expect(t.trim()).not.toBe('')
            expect(t).not.toMatch(/undefined|\{\w+\}/)
          }
        }
      }
      expect(n).toBe(729 * wants.length)
    })
  }
})

describe('own words, worked out by hand (the part the sample page can’t show)', () => {
  it('young: a tie for the lowest strength goes to the first in the list', () => {
    const c = SEEDS.young
    // start 1+3=4, speak 1+3=4, count 2+2=4: all tied, so the first strength (start) is suggested.
    const r = buildResult(c, { picks: { theme: 'make', age: 'adult', want: 'own', s1: 's1-3', s2: 's2-3', p1: 'p1-1', p2: 'p2-1', c1: 'c1-3', c2: 'c2-1', block: 'think' }, own: 'Someone who finishes what they start' })!
    expect(r.picked).toBe('start')
    expect(r.headline).toBe('“Someone who finishes what they start”')
    expect(r.eyebrow).toBe('What you want people to say about you')
    expect(r.closing).toBe('A year ago, you wrote down what you wanted people to say about you. Now they’re saying it. You still care what people think sometimes. You just don’t let it stop you anymore.')
    expect(r.nextHeading).toBe('What to work on next')
    // the lower start answer is s1-3 ("It’s still in my head", 1 point)
    expect(r.next).toBe('You have an idea you like, but you haven’t done anything with it yet. You don’t have to do it all at once. Just start small.')
    expect(r.step).toBe('Ask yourself, “What could I get done on my idea in an hour?” Then do that this week.')
    expect(r.levels.map((l) => [l.label, l.note])).toEqual([['Getting there', 'This would be a good place to start.'], ['Getting there', null], ['Getting there', null]])
    // proofs: start's best (s2-3, 3 pts), then by points: s2-3 already used, p2-1 (3)... in question order
    expect(r.proofs).toEqual([
      'You keep going, even when people can see you’re still learning.',
      'When people ask what’s next for you, you give them a real answer.',
      'Someone counted on you for something important in the past few months.',
    ])
  })
  it('coach: the lowest strength is suggested, and the "comes to you" line leads', () => {
    const c = SEEDS.coach
    // saw 3+3=6, truth 1+2=3, show 2+3=5: truth is suggested.
    const r = buildResult(c, { picks: { theme: 'people', now: 'work', want: 'own', a1: 'a1-3', a2: 'a2-1', r1: 'r1-2', r2: 'r2-2', u1: 'u1-3', u2: 'u2-2', block: 'none' }, own: 'They believed me' })!
    expect(r.picked).toBe('truth')
    expect(r.closing).toBe('What they say about you is a lot like what you wrote today.')
    expect(r.next).toBe('It’s not easy to talk about your mistakes. But hearing about a real mistake may help a young person more than advice would.')
    expect(r.proofs).toEqual([
      'People at work come to you when something goes wrong.',
      'You can admit when someone younger knows more about something than you do.',
      'If you saw a problem with a young person’s plan, you’d ask a question before you pointed it out.',
    ])
    expect(r.doubt).toBeNull()
  })
})

describe('incomplete answers', () => {
  it('give no result, and own words need a sentence', () => {
    const c = SEEDS.young
    const p = sampleAnswers(c, SAMPLE_PEOPLE.young[0])
    expect(buildResult(c, { ...p, picks: { ...p.picks, block: '' } })).toBeNull()
    expect(buildResult(c, { ...p, picks: { ...p.picks, want: 'own' }, own: '  ' })).toBeNull()
    expect(buildResult(c, { ...p, text: '' })!.quote).toBeNull()
  })
})
