import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/auth', () => ({ auth: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: {}, default: {} }))

import { adultPickerLabel } from './server'

// QA 2026-12-09: a nameless admin showed "qa-admin@… · Admin · qa-admin@…" in the "Decided by" picker.
describe('adultPickerLabel (set-up lead pickers and "Decided by")', () => {
  it('a named person: name · role · email', () => {
    expect(adultPickerLabel({ name: 'Jordan Ellis', role: 'Coach', email: 'jordan@example.org' })).toBe('Jordan Ellis · Coach · jordan@example.org')
  })
  it('a nameless login shows its email once, whether name is empty or already the email', () => {
    expect(adultPickerLabel({ name: '', role: 'Admin', email: 'qa-admin@example.org' })).toBe('qa-admin@example.org · Admin')
    expect(adultPickerLabel({ name: null, role: 'Admin', email: 'qa-admin@example.org' })).toBe('qa-admin@example.org · Admin')
    expect(adultPickerLabel({ name: 'qa-admin@example.org', role: 'Admin', email: 'qa-admin@example.org' })).toBe('qa-admin@example.org · Admin')
  })
  it('no role word: no empty part', () => {
    expect(adultPickerLabel({ name: '', role: '', email: 'x@example.org' })).toBe('x@example.org')
  })
})
