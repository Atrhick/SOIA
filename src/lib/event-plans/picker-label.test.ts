import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/auth', () => ({ auth: vi.fn() }))
// The loaders here never read guests; mocked so these tests don't depend on the guests module.
vi.mock('./guests', () => ({ guestAccessFor: () => 'COUNTS' }))
vi.mock('./guests-server', () => ({ guestCounts: vi.fn(), guestTeamsOf: () => [] }))
vi.mock('@/lib/prisma', () => ({ prisma: {}, default: {} }))

import { adultPickerLabel } from './server'

// QA round 3 (N5, 2026-12-10): pickers read "Name · Role"; the email is no longer part of the base label.
describe('adultPickerLabel (re-exported from server.ts)', () => {
  it('a named person: name · role, no email', () => {
    expect(adultPickerLabel({ name: 'Jordan Ellis', role: 'Coach' })).toBe('Jordan Ellis · Coach')
  })
  it('a nameless login shows its stand-in, never its email', () => {
    expect(adultPickerLabel({ name: 'Admin team', role: 'Admin' })).toBe('Admin team · Admin')
  })
  it('no role word: no empty part', () => {
    expect(adultPickerLabel({ name: 'Sam Lee', role: '' })).toBe('Sam Lee')
    expect(adultPickerLabel({ name: null, role: 'Admin' })).toBe('Admin')
  })
})
