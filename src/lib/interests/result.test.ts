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
  const allProof = scoredQs.map((q, i) => i).filter((i) => (ans[i].proof ?? '').trim())
  // the low answer the advice comes from isn't praised, unless that would leave fewer than two
  const withoutLow = allProof.filter((i) => i !== lowI)
  const withProof = pts[lowI] < 3 && withoutLow.length >= 2 ? withoutLow : allProof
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
          expect(r.quote).toBeNull()
          // no line shown twice on the page
          const shown = [r.headline, r.scene, r.closing, ...r.proofs, r.next, r.step, ...(r.doubt ? [r.doubt.heading, r.doubt.reply] : [])].map((t) => t.trim()).filter(Boolean)
          expect(new Set(shown).size).toBe(shown.length)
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
  // The rules are worked out here by hand; the words are read from the seed by place, so a wording change needs no edit.
  const ans = (c: InterestContent, qid: string, aid: string) => c.questions.find((q) => q.id === qid)!.answers!.find((a) => a.id === aid)!
  it('young: a tie for the lowest strength goes to the first in the list', () => {
    const c = SEEDS.young
    // start 1+3=4, speak 1+3=4, count 2+2=4: all tied, so the first strength (start) is suggested.
    const r = buildResult(c, { picks: { theme: 'make', age: 'adult', want: 'own', s1: 's1-3', s2: 's2-3', p1: 'p1-1', p2: 'p2-1', c1: 'c1-3', c2: 'c2-1', block: 'think' }, own: 'Someone who finishes what they start' })!
    expect(r.levels.map((l) => l.level)).toEqual([1, 1, 1])
    expect(r.picked).toBe('start')
    expect(r.headline).toBe('“Someone who finishes what they start”')
    expect(r.eyebrow).toBe(c.own.eyebrow)
    expect(r.closing).toBe([c.own.close, ans(c, 'block', 'think').line].filter((x) => (x ?? '').trim()).join(' '))
    expect(r.nextHeading).toBe(c.results.ownNextHeading)
    // the lower start answer is s1-3 (1 point): its next line and step
    expect(ans(c, 's1', 's1-3').points).toBe(1)
    expect(r.next).toBe(ans(c, 's1', 's1-3').next)
    expect(r.step).toBe(ans(c, 's1', 's1-3').step)
    expect(r.levels.map((l) => [l.label, l.note])).toEqual([[c.levels[1], c.results.suggestedNote], [c.levels[1], null], [c.levels[1], null]])
    // proofs: s1-3 gives the advice, so it's left out (enough others remain). Points: s2-3 3, p2-1 3, c1-3 2,
    // c2-1 2, p1-1 1. Start's best (s2-3) first, then by points, ties in question order: p2-1, then c1-3.
    expect([ans(c, 's2', 's2-3'), ans(c, 'p2', 'p2-1'), ans(c, 'c1', 'c1-3'), ans(c, 'c2', 'c2-1'), ans(c, 'p1', 'p1-1')].map((a) => a.points)).toEqual([3, 3, 2, 2, 1])
    expect(r.proofs).toEqual([ans(c, 's2', 's2-3').proof, ans(c, 'p2', 'p2-1').proof, ans(c, 'c1', 'c1-3').proof])
    expect(r.proofs).not.toContain(ans(c, 's1', 's1-3').proof || '—')
  })
  it('coach: the lowest strength is suggested, and the "comes to you" line leads', () => {
    const c = SEEDS.coach
    // saw a1-3 3 + a2-1 3 = 6, truth r1-2 1 + r2-2 2 = 3, show u1-3 2 + u2-2 3 = 5: truth is suggested.
    const r = buildResult(c, { picks: { theme: 'people', now: 'work', want: 'own', a1: 'a1-3', a2: 'a2-1', r1: 'r1-2', r2: 'r2-2', u1: 'u1-3', u2: 'u2-2', block: 'none' }, own: 'They believed me' })!
    expect([ans(c, 'a1', 'a1-3'), ans(c, 'a2', 'a2-1'), ans(c, 'r1', 'r1-2'), ans(c, 'r2', 'r2-2'), ans(c, 'u1', 'u1-3'), ans(c, 'u2', 'u2-2')].map((a) => a.points)).toEqual([3, 3, 1, 2, 2, 3])
    expect(r.picked).toBe('truth')
    expect(r.closing).toBe([c.own.close, ans(c, 'block', 'none').line].filter((x) => (x ?? '').trim()).join(' '))
    // the lower truth answer is r1-2 (1 point)
    expect(r.next).toBe(ans(c, 'r1', 'r1-2').next)
    // the "comes to you" line, then truth's best (r2-2), then the highest by question order (a1-3). r1-2 gives the
    // advice and is left out (it has no proof line here anyway).
    expect(r.proofs).toEqual([ans(c, 'now', 'work').started, ans(c, 'r2', 'r2-2').proof, ans(c, 'a1', 'a1-3').proof])
    expect(r.doubt).toBeNull()
  })
})

describe('the answer the advice builds on is not praised too', () => {
  const c = SEEDS.young
  const q = (id: string) => c.questions.find((x) => x.id === id)!
  const at = (id: string, pts: number) => q(id).answers!.find((a) => a.points === pts)!
  const base = { theme: 'make', age: 'adult', want: 'start', block: 'think' }
  const pick = (pts: Record<string, number>) => ({ picks: { ...base, ...Object.fromEntries(Object.entries(pts).map(([id, n]) => [id, at(id, n).id])) } })
  it('a low or medium answer with a proof that gives next/step is left out while two others remain', () => {
    // start: s1 2 pts, s2 3 pts -> the advice comes from s1 (2 pts)
    const r = buildResult(c, pick({ s1: 2, s2: 3, p1: 3, p2: 3, c1: 3, c2: 3 }))!
    expect(r.next).toBe(at('s1', 2).next)
    expect(at('s1', 2).proof?.trim()).toBeTruthy()
    expect(r.proofs).not.toContain(at('s1', 2).proof)
    expect(r.proofs).toEqual([at('s2', 3).proof, at('p1', 3).proof, at('c1', 3).proof])
  })
  it('kept when leaving it out would leave fewer than two proofs', () => {
    // only s1 (2 pts) and one other answer have a proof
    const thin = structuredClone(c)
    for (const x of thin.questions) for (const a of x.answers ?? []) if (x.type === 'scored' && !(x.id === 's1' && a.points === 2) && !(x.id === 'p1' && a.points === 3)) a.proof = ''
    const r = buildResult(thin, pick({ s1: 2, s2: 3, p1: 3, p2: 3, c1: 3, c2: 3 }))!
    expect(r.proofs).toEqual([at('s1', 2).proof, at('p1', 3).proof])
  })
  it('a high answer behind the advice (both 3) changes nothing', () => {
    const r = buildResult(c, pick({ s1: 3, s2: 3, p1: 3, p2: 3, c1: 3, c2: 3 }))!
    expect(r.next).toBe(c.strengths.find((x) => x.id === 'start')!.high.next)
    expect(r.proofs).toEqual([at('s1', 3).proof, at('p1', 3).proof, at('c1', 3).proof])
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
