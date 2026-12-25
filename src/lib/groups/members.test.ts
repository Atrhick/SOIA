import { describe, expect, it } from 'vitest'
import { chatUserIds, type AmbLite } from './members'

const now = new Date('2026-12-25T12:00:00Z')
const amb = (o: Partial<AmbLite>): AmbLite => ({
  id: 'a', userId: 'u-a', parentUserId: null, dateOfBirth: null,
  parentFirstName: null, parentLastName: null, parentEmail: null, parentPhone: null, ...o,
})

describe('chatUserIds (who is in a group chat)', () => {
  it('adds the parent of an under-18 with no date of birth when parent details are on file', () => {
    expect(chatUserIds('coach', [amb({ parentUserId: 'parent', parentEmail: 'p@example.com' })], now)).toEqual(['coach', 'u-a', 'parent'])
  })
  it('adds the parent when only the parent login is on file', () => {
    expect(chatUserIds('coach', [amb({ parentUserId: 'parent' })], now)).toContain('parent')
  })
  it('adds the parent of an under-18 by date of birth', () => {
    expect(chatUserIds('coach', [amb({ parentUserId: 'parent', dateOfBirth: new Date('2012-03-01') })], now)).toContain('parent')
  })
  it('does not add the parent of someone 18 or over by date of birth', () => {
    expect(chatUserIds('coach', [amb({ parentUserId: 'parent', parentEmail: 'p@example.com', dateOfBirth: new Date('2000-03-01') })], now)).toEqual(['coach', 'u-a'])
  })
  it('an adult with no parent: coach and ambassador only', () => {
    expect(chatUserIds('coach', [amb({})], now)).toEqual(['coach', 'u-a'])
  })
})
