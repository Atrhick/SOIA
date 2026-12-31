import { describe, expect, it } from 'vitest'
import { SEEDS, type InterestAnswers } from './content'
import { ageLockKey, applyAnswer, flowPos, inviteAge, nextLock, readAgeLock, screenForStep, showNotThisPerson, stepOf, visitorContent, writeAgeLock } from './visit'

const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m } }

describe('QA 1: the under-18 lock survives Start over and a new version (rule 4)', () => {
  it('16-17 or under 16 once seen: a later 18 to 24 never opens the adult choices', () => {
    expect(inviteAge('', 'adult')).toBe('adult')
    expect(inviteAge('teen', 'adult')).toBe('teen')
    expect(inviteAge('teen', 'older')).toBe('teen')
    expect(inviteAge('u16', 'adult')).toBe('u16')
    expect(inviteAge('u16', 'teen')).toBe('u16')
    expect(inviteAge('teen', 'u16')).toBe('u16')
  })
  it('the lock only ever tightens', () => {
    expect(nextLock('', 'adult')).toBe('')
    expect(nextLock('', 'teen')).toBe('teen')
    expect(nextLock('teen', 'adult')).toBe('teen')
    expect(nextLock('teen', 'u16')).toBe('u16')
    expect(nextLock('u16', 'teen')).toBe('u16')
  })
  it('stored apart from the answers: clearing the answers (Start over) or a new version keeps it', () => {
    const store = memory()
    const lockKey = ageLockKey('young', false)
    const answersKey = 'nt-interest-young'
    store.setItem(answersKey, JSON.stringify({ versionId: 'v1', answers: { picks: { age: 'teen' } } }))
    writeAgeLock(store, lockKey, 'teen')
    store.removeItem(answersKey) // Start over, or a publish: the saved answers go
    expect(readAgeLock(store, lockKey)).toBe('teen')
    expect(lockKey).not.toContain('v1')
    expect(ageLockKey('young', true)).not.toBe(lockKey) // preview never touches a visitor's lock
  })
  it('a broken or missing store gives no lock and never throws', () => {
    expect(readAgeLock(null, 'x')).toBe('')
    expect(readAgeLock({ getItem: () => { throw new Error('off') }, setItem: () => undefined }, 'x')).toBe('')
    expect(readAgeLock({ getItem: () => 'adult', setItem: () => undefined }, 'x')).toBe('')
    expect(() => writeAgeLock({ getItem: () => null, setItem: () => { throw new Error('full') } }, 'x', 'teen')).not.toThrow()
  })
})

describe('QA 2: who replies, as the visitor is told (rules 3 and 7)', () => {
  it('16-17 (and under 16) always hear the team replies, even with a Ready coach', () => {
    expect(showNotThisPerson({ kind: 'young', age: 'teen', replyBy: 'COACH' })).toBe(true)
    expect(showNotThisPerson({ kind: 'young', age: 'u16', replyBy: 'COACH' })).toBe(true)
  })
  it('adults with a coach who replies: no line; the team replies: the line', () => {
    expect(showNotThisPerson({ kind: 'young', age: 'adult', replyBy: 'COACH' })).toBe(false)
    expect(showNotThisPerson({ kind: 'coach', age: null, replyBy: 'COACH' })).toBe(false)
    expect(showNotThisPerson({ kind: 'young', age: 'adult', replyBy: 'TEAM' })).toBe(true)
    expect(showNotThisPerson({ kind: 'coach', age: null, replyBy: 'TEAM' })).toBe(true)
  })
})

describe('QA 8: own words are dropped when a different answer is chosen (section 4)', () => {
  for (const kind of ['young', 'coach'] as const) {
    const c = SEEDS[kind]
    const want = c.questions.find((q) => q.type === 'want')!
    const own = want.answers!.find((a) => a.own)!
    const other = want.answers!.find((a) => !a.own)!
    it(kind, () => {
      let a: InterestAnswers = { picks: {} }
      a = applyAnswer(c, a, want.id, own.id)
      a = { ...a, own: 'Someone who listens' }
      expect(applyAnswer(c, a, want.id, own.id).own).toBe('Someone who listens') // same answer again keeps it
      const changed = applyAnswer(c, a, want.id, other.id)
      expect(changed.own).toBeUndefined()
      expect(JSON.stringify(changed)).not.toContain('Someone who listens')
      expect(changed.picks[want.id]).toBe(other.id)
      // other questions never touch it
      const q = c.questions.find((x) => x.type === 'scored')!
      expect(applyAnswer(c, a, q.id, q.answers![0].id).own).toBe('Someone who listens')
    })
  }
})

describe('QA 10: visitors get only what the page uses', () => {
  for (const kind of ['young', 'coach'] as const) {
    it(kind, () => {
      const c = SEEDS[kind]
      const v = visitorContent(c)
      const text = JSON.stringify(v)
      expect(v.messages).toEqual({})
      for (const draft of Object.values(c.messages)) expect(text).not.toContain(draft)
      // stage 3 form words aren't sent either
      expect(Object.keys(v.contact).sort()).toEqual(['notThisPerson', ...(c.contact.adultTick ? ['adultTick'] : []), ...(c.contact.teen ? ['teen'] : []), ...(c.contact.underAge ? ['underAge'] : [])].sort())
      if (c.contact.teen) expect(Object.keys(v.contact.teen!).sort()).toEqual(['button', 'intro'])
      for (const k of ['nameLabel', 'consentText', 'sent', 'bookEmails', 'failed']) expect(k in v.contact).toBe(false)
      // everything the page shows is still there
      for (const k of ['title', 'intro', 'fine', 'questions', 'strengths', 'levels', 'own', 'results', 'invite', 'ui'] as const) expect(v[k]).toEqual(c[k])
    })
  }
})

describe('QA 3: the browser Back button walks the screens', () => {
  const c = SEEDS.young
  const total = c.questions.length
  const all: InterestAnswers = { picks: Object.fromEntries(c.questions.filter((q) => q.answers).map((q) => [q.id, q.answers!.find((a) => !a.own)!.id])) }
  it('steps: first screen 0, each later question, then the results', () => {
    expect(stepOf({ at: 'start', i: 0 }, total)).toBe(0)
    expect(stepOf({ at: 'quiz', i: 3 }, total)).toBe(3)
    expect(stepOf({ at: 'result', i: total - 1 }, total)).toBe(total)
  })
  it('going back shows the previous question, then the first screen', () => {
    expect(screenForStep(c, all, 3)).toEqual({ at: 'quiz', i: 3 })
    expect(screenForStep(c, all, 1)).toEqual({ at: 'quiz', i: 1 })
    expect(screenForStep(c, all, 0)).toEqual({ at: 'start', i: 0 })
    expect(screenForStep(c, all, total).at).toBe('result')
  })
  it('never further than the answers allow (after Start over, or own words with no sentence)', () => {
    expect(screenForStep(c, { picks: {} }, total)).toEqual({ at: 'start', i: 0 })
    const want = c.questions.findIndex((q) => q.type === 'want')
    const own = c.questions[want].answers!.find((a) => a.own)!
    const a = { picks: { ...all.picks, [c.questions[want].id]: own.id } }
    expect(screenForStep(c, a, total)).toEqual({ at: 'quiz', i: want })
    expect(screenForStep(c, { ...a, own: 'Kind' }, total).at).toBe('result')
  })
})

describe('QA round 2: Start over goes back to the first entry (one more Back leaves)', () => {
  it('reads this page\'s position, nothing else', () => {
    expect(flowPos({ ntFlow: 'k', ntStep: 10, ntPos: 10 }, 'k')).toBe(10)
    expect(flowPos({ ntFlow: 'k', ntStep: 10, ntPos: 1 }, 'k')).toBe(1) // preview "Fill in": one entry, not one per question
    expect(flowPos({ ntFlow: 'other', ntPos: 4 }, 'k')).toBe(0)
    expect(flowPos({ ntFlow: 'k', ntStep: 3 }, 'k')).toBe(0) // an entry from before this change
    expect(flowPos(null, 'k')).toBe(0)
    expect(flowPos({ ntFlow: 'k', ntPos: -2 }, 'k')).toBe(0)
    expect(flowPos({ ntFlow: 'k', ntPos: 1.5 }, 'k')).toBe(0)
  })
})
