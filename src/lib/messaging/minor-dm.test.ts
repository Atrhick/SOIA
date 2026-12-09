import { describe, expect, it } from 'vitest'
import { directThreadAllowed, minorMayTalkWith, type MinorLink } from './minor-dm'

const mia: MinorLink = { userId: 'mia', coachUserId: 'casey', parentUserId: 'pat' }
const noah: MinorLink = { userId: 'noah', coachUserId: 'other-coach', parentUserId: 'noah-parent' }
const admins = new Set(['admin'])

describe('private conversations with an under-18 ambassador', () => {
  it('allows the minor with their own coach (and the parent the guardian rule adds)', () => {
    expect(directThreadAllowed(['mia', 'casey'], [mia], admins)).toBe(true)
    expect(directThreadAllowed(['mia', 'casey', 'pat'], [mia], admins)).toBe(true)
  })

  it('allows the minor with an active admin', () => {
    expect(directThreadAllowed(['mia', 'admin', 'pat'], [mia], admins)).toBe(true)
    expect(minorMayTalkWith(mia, 'admin', admins)).toBe(true)
  })

  it('refuses an admin who is no longer active (not in the active set)', () => {
    expect(directThreadAllowed(['mia', 'old-admin', 'pat'], [mia], admins)).toBe(false)
  })

  it('refuses another coach', () => {
    expect(directThreadAllowed(['mia', 'other-coach', 'pat'], [mia], admins)).toBe(false)
  })

  it('refuses an adult ambassador', () => {
    expect(directThreadAllowed(['mia', 'avery', 'pat'], [mia], admins)).toBe(false)
  })

  it('refuses another minor, even with both coaches or parents in it', () => {
    expect(directThreadAllowed(['mia', 'noah'], [mia, noah], admins)).toBe(false)
    expect(directThreadAllowed(['mia', 'noah', 'pat', 'noah-parent', 'casey'], [mia, noah], admins)).toBe(false)
  })

  it('refuses the old coach after a coach change (the link is read fresh each time)', () => {
    const moved: MinorLink = { ...mia, coachUserId: 'new-coach' }
    expect(directThreadAllowed(['mia', 'casey', 'pat'], [moved], admins)).toBe(false)
    expect(directThreadAllowed(['mia', 'new-coach', 'pat'], [moved], admins)).toBe(true)
  })

  it('refuses sending into an old conversation once its members break the rule', () => {
    // The same members check runs on every send: an old thread between Mia and Avery stays closed.
    const oldThread = ['mia', 'avery']
    expect(directThreadAllowed(oldThread, [mia], admins)).toBe(false)
  })

  it('a minor with no coach can still talk with admins only', () => {
    const solo: MinorLink = { userId: 'mia', coachUserId: null, parentUserId: null }
    expect(directThreadAllowed(['mia', 'admin'], [solo], admins)).toBe(true)
    expect(directThreadAllowed(['mia', 'casey'], [solo], admins)).toBe(false)
  })

  it('does not affect conversations without a minor in them', () => {
    expect(directThreadAllowed(['avery', 'other-coach'], [mia], admins)).toBe(true)
    expect(directThreadAllowed(['avery', 'other-coach'], [], admins)).toBe(true)
  })
})
