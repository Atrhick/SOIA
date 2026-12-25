import { describe, expect, it } from 'vitest'
import { countOnboarding, learnerVisibleNote, mergeOnboarding, onboardingSummary } from './ambassador-core'

const tasks = [
  { id: 'interview', isRequired: true },
  { id: 'whatsapp', isRequired: true },
  { id: 'idea', isRequired: true },
  { id: 'extra', isRequired: false },
]

describe('ambassador onboarding steps', () => {
  it('lists every config task, Not started where there is no row', () => {
    const merged = mergeOnboarding(tasks, [{ taskId: 'whatsapp', status: 'APPROVED' }])
    expect(merged.map((s) => [s.task.id, s.status])).toEqual([
      ['interview', 'NOT_STARTED'],
      ['whatsapp', 'APPROVED'],
      ['idea', 'NOT_STARTED'],
      ['extra', 'NOT_STARTED'],
    ])
  })

  it('counts required config steps only, whatever rows exist', () => {
    // One row (as old accounts have) still counts against all 3 required steps.
    expect(countOnboarding(tasks, [{ taskId: 'interview', status: 'NOT_STARTED' }])).toEqual({ approved: 0, required: 3, done: false })
    // No rows at all.
    expect(countOnboarding(tasks, [])).toEqual({ approved: 0, required: 3, done: false })
    // Rows for removed tasks and optional ones don't count.
    expect(
      countOnboarding(tasks, [
        { taskId: 'gone', status: 'APPROVED' },
        { taskId: 'extra', status: 'APPROVED' },
        { taskId: 'idea', status: 'APPROVED' },
      ]),
    ).toEqual({ approved: 1, required: 3, done: false })
  })

  it('is done when every required step is approved', () => {
    const rows = ['interview', 'whatsapp', 'idea'].map((taskId) => ({ taskId, status: 'APPROVED' }))
    expect(countOnboarding(tasks, rows).done).toBe(true)
    expect(countOnboarding([], []).done).toBe(true)
  })

  it('words the summary on its own, apart from the account status', () => {
    expect(onboardingSummary({ approved: 0, required: 1 })).toBe('Onboarding 0 of 1 step')
    expect(onboardingSummary({ approved: 2, required: 5 })).toBe('Onboarding 2 of 5 steps')
    expect(onboardingSummary({ approved: 5, required: 5 })).toBe('Onboarding finished')
    expect(onboardingSummary({ approved: 0, required: 0 })).toBe('Onboarding finished')
  })
})

describe('learnerVisibleNote (what the ambassador sees on a step)', () => {
  it('never shows interview notes, including older ones saved in notes', () => {
    expect(learnerVisibleNote('INTERVIEW', 'Seemed nervous, check with parent')).toBeNull()
  })
  it('keeps the WhatsApp group link', () => {
    expect(learnerVisibleNote('WHATSAPP_TEAM', 'Group link: https://chat.whatsapp.com/x')).toBe('Group link: https://chat.whatsapp.com/x')
  })
  it('drops empty notes', () => expect(learnerVisibleNote('CLASS_SELECTION', '  ')).toBeNull())
})
