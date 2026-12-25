import { describe, expect, it } from 'vitest'
import { isNoneOption, toggleMultiChoice } from './exercise'

const opts = ['Everyone knows their part', 'I know whose permission I need', 'None yet, so I will start with one of these']
const NONE = opts[2]

describe('"None yet" in Choose all that apply', () => {
  it('only the last option starting "None" is exclusive', () => {
    expect(isNoneOption(NONE, opts)).toBe(true)
    expect(isNoneOption(opts[0], opts)).toBe(false)
    expect(isNoneOption('None of it', ['None of it', 'Other'])).toBe(false)
    expect(isNoneOption('Nonetheless', ['A', 'Nonetheless'])).toBe(false)
  })
  it('ticking None clears the others; ticking another clears None', () => {
    expect(toggleMultiChoice([opts[0], opts[1]], NONE, true, opts)).toEqual([NONE])
    expect(toggleMultiChoice([NONE], opts[1], true, opts)).toEqual([opts[1]])
    expect(toggleMultiChoice([opts[0]], opts[1], true, opts)).toEqual([opts[0], opts[1]])
    expect(toggleMultiChoice([opts[0], opts[1]], opts[0], false, opts)).toEqual([opts[1]])
  })
  it('lists without a None option behave as before', () => {
    expect(toggleMultiChoice(['a'], 'b', true, ['a', 'b'])).toEqual(['a', 'b'])
  })
})
