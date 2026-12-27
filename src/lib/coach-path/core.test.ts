import { describe, expect, it } from 'vitest'
import { EMPTY_PATH, coachState, meetUsDone, overrideProblem, readyNow, sortForAdmin, stillToDo, threeStepsDone, waitingForFinalCheck, type CoachPathFacts } from './core'

const d = new Date('2026-12-25T12:00:00Z')
const all: CoachPathFacts = { callKeptAt: d, ref1At: d, ref2At: d, bgStatus: 'CLEAR', coachReadyPassedAt: d, practiceStatus: 'DONE', readyOverrideAt: null }

describe('Meet us', () => {
  it('needs the call and both references; the background check is no longer part of it (final check)', () => {
    expect(meetUsDone(all)).toBe(true)
    expect(meetUsDone({ ...all, ref2At: null })).toBe(false)
    expect(meetUsDone({ ...all, callKeptAt: null })).toBe(false)
    expect(meetUsDone({ ...all, bgStatus: 'PENDING' })).toBe(true)
    expect(meetUsDone({ ...all, bgStatus: 'NOT_RECORDED' })).toBe(true)
  })
  it('waiting for the final check: three steps done, check not recorded or pending (never NOT_CLEAR)', () => {
    expect(threeStepsDone({ ...all, bgStatus: 'NOT_RECORDED' })).toBe(true)
    expect(waitingForFinalCheck({ ...all, bgStatus: 'NOT_RECORDED' })).toBe(true)
    expect(waitingForFinalCheck({ ...all, bgStatus: 'PENDING' })).toBe(true)
    expect(waitingForFinalCheck({ ...all, bgStatus: 'NOT_CLEAR' })).toBe(false)
    expect(waitingForFinalCheck(all)).toBe(false)
    expect(waitingForFinalCheck({ ...all, bgStatus: 'PENDING', practiceStatus: 'SECOND_TRY' })).toBe(false)
  })
})

describe('Ready', () => {
  it('all three steps with a CLEAR check', () => expect(readyNow(all)).toBe(true))
  it('PENDING or NOT_CLEAR never Ready, even with everything else or an override', () => {
    for (const bg of ['PENDING', 'NOT_CLEAR', 'NOT_RECORDED'] as const) {
      expect(readyNow({ ...all, bgStatus: bg })).toBe(false)
      expect(readyNow({ ...all, bgStatus: bg, readyOverrideAt: d })).toBe(false)
    }
  })
  it('missing Coach Ready or practice night = not Ready; second try is not done', () => {
    expect(readyNow({ ...all, coachReadyPassedAt: null })).toBe(false)
    expect(readyNow({ ...all, practiceStatus: 'SECOND_TRY' })).toBe(false)
  })
  it('override counts only with CLEAR', () => {
    expect(readyNow({ ...EMPTY_PATH, bgStatus: 'CLEAR', readyOverrideAt: d })).toBe(true)
    expect(overrideProblem({ ...EMPTY_PATH, bgStatus: 'PENDING' }, 'a good long reason')).toMatch(/clear background check/)
    expect(overrideProblem({ ...EMPTY_PATH, bgStatus: 'CLEAR' }, 'short')).toMatch(/Say why/)
    expect(overrideProblem({ ...EMPTY_PATH, bgStatus: 'CLEAR' }, 'Known to us for years, checked')).toBeNull()
  })
  it('nothing recorded = not Ready, with the full list', () => {
    expect(readyNow(EMPTY_PATH)).toBe(false)
    expect(stillToDo(EMPTY_PATH)).toEqual(['Call kept', 'Two references', 'Coach Ready course', 'Practice night', 'Final check (background check)'])
    expect(stillToDo(all)).toEqual([])
  })
})

describe('states', () => {
  it('old ACTIVE_COACH is catching up, never Ready by itself', () => {
    expect(coachState({ ready: false, legacyActive: true, ambassadors: 0, activeGroups: 0 })).toBe('CATCHING_UP')
    expect(coachState({ ready: false, legacyActive: false, ambassadors: 3, activeGroups: 0 })).toBe('CATCHING_UP')
    expect(coachState({ ready: false, legacyActive: false, ambassadors: 0, activeGroups: 0 })).toBe('NEW')
    expect(coachState({ ready: true, legacyActive: false, ambassadors: 0, activeGroups: 0 })).toBe('READY')
  })
  it('admin list: catching up with under-18s first', () => {
    const rows = sortForAdmin([
      { name: 'Ready Rae', state: 'READY' as const, under18: 0 },
      { name: 'New Ned', state: 'NEW' as const, under18: 0 },
      { name: 'Catch Cal', state: 'CATCHING_UP' as const, under18: 0 },
      { name: 'Catch Ann', state: 'CATCHING_UP' as const, under18: 2 },
      { name: 'Catch Bo', state: 'CATCHING_UP' as const, under18: 5 },
    ])
    expect(rows.map((r) => r.name)).toEqual(['Catch Bo', 'Catch Ann', 'Catch Cal', 'New Ned', 'Ready Rae'])
  })
})
