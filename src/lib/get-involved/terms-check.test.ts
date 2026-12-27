import { describe, expect, it } from 'vitest'
import { placeholdersIn, termsNotReady, termsNotReadyLine } from './terms-check'

describe('terms check (Role Settings "Not ready")', () => {
  it('empty or bracketed terms are not ready; written terms are', () => {
    expect(termsNotReady('')).toBe(true)
    expect(termsNotReady('  ')).toBe(true)
    expect(termsNotReady('You agree to [Name of the fee].')).toBe(true)
    expect(termsNotReady('You agree to meet weekly. [a]')).toBe(false) // one character is not a placeholder
    expect(termsNotReady('You agree to meet weekly.')).toBe(false)
  })
  it('lists each placeholder once, in order', () => {
    expect(placeholdersIn('[Fee] then [Refund rule] then [Fee] again')).toEqual(['[Fee]', '[Refund rule]'])
  })
  it('the line names what is missing, with a cap', () => {
    expect(termsNotReadyLine('Pay [Fee] by [Date].', 'Coach')).toBe('Not ready: nobody can join as Coach until these terms are finished. Still to write: [Fee], [Date]. Replace each one with the real text and save.')
    expect(termsNotReadyLine('', 'Coach')).toContain('terms are empty')
    expect(termsNotReadyLine('[a1] [a2] [a3]', 'Coach', 2)).toContain('[a1], [a2], and 1 more')
    expect(termsNotReadyLine('All written.', 'Coach')).toBeNull()
  })
})
