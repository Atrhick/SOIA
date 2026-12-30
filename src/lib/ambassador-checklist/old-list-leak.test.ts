import { readFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { CHECKLIST_TYPES, COACH_SETTING_UP_LINE, OLD_STEPS_PROGRESS_WHERE, SETTING_UP_LINE, settingUp } from './core'

/**
 * QA 2026-12-30 (Release C round 1): with the undo, /ambassador listed the three new steps in the old
 * "Onboarding Progress" card. That card's query leaves the Release C rows out whatever the switch says.
 */
describe('the old onboarding list never shows the Release C rows', () => {
  it('the filter leaves out exactly the three checklist types', () => {
    expect([...OLD_STEPS_PROGRESS_WHERE.task.type.notIn].sort()).toEqual([...CHECKLIST_TYPES].sort())
  })
  it('the ambassador home uses it, outside any switch check', () => {
    const src = readFileSync(join(process.cwd(), 'src/app/(dashboard)/ambassador/page.tsx'), 'utf8')
    const q = src.slice(src.indexOf('onboardingProgress: {'), src.indexOf('onboardingProgress: {') + 120)
    expect(q).toContain('where: OLD_STEPS_PROGRESS_WHERE')
    expect(q).not.toContain('RELEASE_C_ON')
  })
})

describe('all three done but still Getting started', () => {
  const all = { COACH_TALK: true, FIRST_MEETING: true, FIRST_LESSON: true }
  it('says the team is finishing their account, with no reason', () => {
    expect(settingUp('PENDING', all)).toBe(true)
    expect(settingUp('APPROVED', all)).toBe(false)
    expect(settingUp('PENDING', { ...all, FIRST_LESSON: false })).toBe(false)
    expect(SETTING_UP_LINE).toBe("We're finishing setting up your account. There's nothing more you need to do right now.")
    expect(COACH_SETTING_UP_LINE).toBe('All three are done. Our team is finishing their account.')
  })
})
