import { describe, expect, it } from 'vitest'
import { APPROVED_SUBJECT, approvedEmail, finalCheckBell } from './approved-emails'
import { coachView, FEE_OPEN_LINE } from './boxes'
import type { CoachPathFacts } from './core'

const url = 'http://localhost:3020/coach/onboarding'
describe("You're approved to coach (QA 2026-12-27)", () => {
  it('with an open fee: the amount after any discount, and the button', () => {
    const m = approvedEmail({ firstName: 'Corin', override: false, feeAmount: '$79', url })
    expect(m.subject).toBe(APPROVED_SUBJECT)
    expect(m.subject).toBe("You're approved to coach")
    expect(m.html).toContain('Hi Corin, you did it. All three steps are done, your background check is clear, and you')
    expect(m.html).toMatch(/you(&#39;|&#x27;|')re approved to coach\./)
    expect(m.html).toContain('One last thing: your coach fee of $79, paid once. After that, you can welcome your first ambassadors.')
    expect(m.html).toContain('Open my coach path')
    expect(m.html).toContain(url)
  })
  it('no fee row or already settled: the second paragraph says they can welcome ambassadors now', () => {
    const m = approvedEmail({ firstName: 'Corin', override: false, feeAmount: null, url })
    expect(m.html).toContain('You can welcome your first ambassadors now.')
    expect(m.html).not.toMatch(/coach fee/)
  })
  it('override: never claims all three steps are done; names are escaped', () => {
    const m = approvedEmail({ firstName: '<b>Jo</b>', override: true, feeAmount: null, url })
    expect(m.html).not.toMatch(/All three steps/)
    expect(m.html).not.toContain('<b>Jo</b>')
  })
  it('admins: the final check bell', () => {
    expect(finalCheckBell('Corin')).toBe('Corin has finished all three steps. Send the background check permission form.')
  })
})

describe('the Ready line while the fee is open', () => {
  const d = new Date()
  const ready: CoachPathFacts = { callKeptAt: d, ref1At: d, ref2At: d, bgStatus: 'CLEAR', coachReadyPassedAt: d, practiceStatus: 'DONE', readyOverrideAt: null }
  it('points to the fee card instead of "welcome new young people now"', () => {
    const open = coachView(ready, { openCourseId: 'c1', started: true, feeOpen: true })
    expect(open.next).toMatchObject({ kind: 'READY', feeOpen: true, line: `You're Ready to coach. ${FEE_OPEN_LINE}` })
    expect(open.next.line).not.toMatch(/welcome new young people/)
    expect(coachView(ready, { openCourseId: 'c1', started: true }).next.line).toBe("You're Ready to coach. You can welcome new young people now.")
  })
})
