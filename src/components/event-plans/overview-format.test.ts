import { describe, expect, it } from 'vitest'
import { longestWaitWords, waitedFor } from './overview-format'

describe('waiting words never say "0 days"', () => {
  it('says "since today" on the first day', () => {
    expect(waitedFor(0)).toBe('since today')
    expect(waitedFor(1)).toBe('for 1 day')
    expect(waitedFor(9)).toBe('for 9 days')
  })
  it('the longest wait reads the same way', () => {
    expect(longestWaitWords(0)).toBe('Longest: started today')
    expect(longestWaitWords(4)).toBe('Longest: 4 days')
  })
})
