import { describe, expect, it } from 'vitest'
import { minorTextEdit, minorTextLocked, withMinorLocks } from './minor-edits'

describe('under-18 editing notes / waiting text', () => {
  const stored = 'Call Dana on 702-555-0134 about the vans'
  const shown = 'Call Dana on (contact removed) about the vans'

  describe('stripped (locked)', () => {
    it('is locked', () => expect(minorTextLocked(stored, shown)).toBe(true))
    it('sending back what she was shown, or the stored text, keeps the original', () => {
      expect(minorTextEdit(stored, shown, shown)).toBe('same')
      expect(minorTextEdit(stored, shown, `  ${shown} `)).toBe('same')
      expect(minorTextEdit(stored, shown, stored)).toBe('same')
    })
    it('any other text is refused', () => {
      expect(minorTextEdit(stored, shown, 'Call Dana about the vans')).toBe('refuse')
      expect(minorTextEdit(stored, shown, '')).toBe('refuse')
    })
    it('a waiting text replaced by her lead\'s name is locked too', () => {
      expect(minorTextEdit('Budget team quote', 'Lee Lead', 'my edit')).toBe('refuse')
    })
  })

  describe('nothing stripped (editable)', () => {
    it('her edit is accepted, empty included', () => {
      expect(minorTextLocked('Bring the banner', 'Bring the banner')).toBe(false)
      expect(minorTextEdit('Bring the banner', 'Bring the banner', 'Bring the banner and tape')).toBe('accept')
      expect(minorTextEdit('Bring the banner', 'Bring the banner', '')).toBe('accept')
      expect(minorTextEdit(null, null, 'my own note')).toBe('accept')
    })
  })

  it('withMinorLocks flags each field by comparing the stored row with the view; unknown rows are locked', () => {
    const rows = [{ id: 'a', description: stored, waitingOn: 'Head Office' }]
    const views = [
      { id: 'a', description: shown, waitingOn: 'Head Office' },
      { id: 'b', description: null, waitingOn: null },
    ]
    expect(withMinorLocks(rows, views).map((v) => [v.id, v.notesLocked, v.waitingLocked])).toEqual([
      ['a', true, false],
      ['b', true, true],
    ])
    expect(JSON.stringify(withMinorLocks(rows, views))).not.toContain('702-555')
  })
})
