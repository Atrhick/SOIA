import { describe, expect, it } from 'vitest'
import { publicMinorName } from './public-name'

describe('publicMinorName (an under-18 in public)', () => {
  it('first name and last initial', () => expect(publicMinorName('Robin', 'Consent')).toBe('Robin C.'))
  it('upper-cases the initial and trims', () => expect(publicMinorName(' Robin ', ' van Dijk')).toBe('Robin V.'))
  it('no surname: first name only', () => expect(publicMinorName('Robin', '')).toBe('Robin'))
  it('never the full surname', () => expect(publicMinorName('Robin', 'Consent')).not.toContain('Consent'))
})
