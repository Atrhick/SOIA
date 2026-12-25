import { describe, expect, it } from 'vitest'
import { inviterNewLeadEmail } from './emails'

const base = { inviterFirst: 'Casey', ageLabel: '17 or under', city: null, week: { count: 1, target: 7 }, dashUrl: 'https://example.com/d' }

describe('email to the inviter about a new sign-up', () => {
  it('under 18: asks them to wait for the parent, no personal-message line', () => {
    const m = inviterNewLeadEmail({ ...base, prospectName: 'Robin', minor: true })
    expect(m.html).toContain("Please wait until their parent has said yes. We'll tell you when they do.")
    expect(m.html).not.toContain('personal message')
    expect(m.subject).toBe('Robin just filled out your Get Involved form')
  })
  it('adults: unchanged', () => {
    const m = inviterNewLeadEmail({ ...base, prospectName: 'Sam Smith', minor: false })
    expect(m.html).toContain('A quick personal message from you helps a lot.')
  })
})

import { parentConsentEmail } from './emails'
describe('parent consent email with an under-18 inviter', () => {
  const base = { parentName: 'Pat', childFirst: 'Teen', consentUrl: 'https://example.com/c', program: null, prospectId: null }
  it('"Robin C." ends the sentence without a second full stop', () => {
    const html = parentConsentEmail({ ...base, inviterName: 'Robin C.' }).html
    expect(html).toContain('<strong>Robin C.</strong> Our youth')
    expect(html).not.toContain('</strong>. Our youth')
  })
  it('an adult name still gets its full stop', () => {
    expect(parentConsentEmail({ ...base, inviterName: 'Sam Smith' }).html).toContain('<strong>Sam Smith</strong>. Our youth')
  })
})
