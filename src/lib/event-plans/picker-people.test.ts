import { describe, expect, it } from 'vitest'
import { adultPickerLabel, pickerPeople, pickerShowsEmails, stripPickerEmail } from './picker-people'

type P = { id: string; name: string; role: string; email?: string | null; isMinor?: boolean }
const labels = (people: P[], showEmails: boolean) => pickerPeople(people, { showEmails }).map((p) => p.label)

// QA round 3 (N5, 2026-12-10): every plan picker reads "Name · Role"; more only when two share name AND role.
describe('adultPickerLabel', () => {
  it('reads "Name · Role", never an email', () => {
    expect(adultPickerLabel({ name: 'Jordan Ellis', role: 'Coach' })).toBe('Jordan Ellis · Coach')
    expect(adultPickerLabel({ name: 'Admin team', role: 'Admin' })).toBe('Admin team · Admin')
  })
  it('no role word: just the name', () => {
    expect(adultPickerLabel({ name: 'Sam Lee', role: '' })).toBe('Sam Lee')
  })
})

describe('pickerPeople (every plan picker)', () => {
  it('labels everyone "Name · Role" and shows no email when names differ, even to admins', () => {
    const out = labels(
      [
        { id: 'a', name: 'Jordan Ellis', role: 'Coach', email: 'jordan@example.org' },
        { id: 'b', name: 'Sam Lee', role: 'Admin', email: 'sam@example.org' },
      ],
      true
    )
    expect(out).toEqual(['Jordan Ellis · Coach', 'Sam Lee · Admin'])
  })
  it('same name, different role: the role already tells them apart', () => {
    const out = labels(
      [
        { id: 'a', name: 'Jordan Ellis', role: 'Coach', email: 'a@example.org' },
        { id: 'b', name: 'Jordan Ellis', role: 'Ambassador', email: 'b@example.org' },
      ],
      true
    )
    expect(out).toEqual(['Jordan Ellis · Coach', 'Jordan Ellis · Ambassador'])
  })
  it('same name and role, viewer may see emails (admin / FULL): adds the email', () => {
    const out = labels(
      [
        { id: 'a', name: 'Jordan Ellis', role: 'Coach', email: 'a@example.org' },
        { id: 'b', name: 'jordan  ellis', role: 'Coach', email: 'b@example.org' },
      ],
      true
    )
    expect(out).toEqual(['Jordan Ellis · Coach · a@example.org', 'jordan  ellis · Coach · b@example.org'])
  })
  it('same name and role, COUNTS (or any non-email) viewer: numbers, never an email', () => {
    const out = labels(
      [
        { id: 'a', name: 'Jordan Ellis', role: 'Coach', email: 'a@example.org' },
        { id: 'b', name: 'Jordan Ellis', role: 'Coach', email: 'b@example.org' },
        { id: 'c', name: 'Jordan Ellis', role: 'Coach', email: 'c@example.org' },
      ],
      false
    )
    expect(out).toEqual(['Jordan Ellis · Coach · 1', 'Jordan Ellis · Coach · 2', 'Jordan Ellis · Coach · 3'])
    expect(out.join(' ')).not.toContain('@')
  })
  it("never shows an under-18's email, even to an admin; one person left without an email needs no number", () => {
    const out = labels(
      [
        { id: 'a', name: 'Mia Lopez', role: 'Ambassador', email: 'adult@example.org' },
        { id: 'b', name: 'Mia Lopez', role: 'Ambassador', email: 'mia@example.org', isMinor: true },
      ],
      true
    )
    expect(out).toEqual(['Mia Lopez · Ambassador · adult@example.org', 'Mia Lopez · Ambassador'])
    expect(out.join(' ')).not.toContain('mia@')
  })
  it('two under-18s with the same name and role are numbered, even for an admin', () => {
    const out = labels(
      [
        { id: 'a', name: 'Mia Lopez', role: 'Ambassador', email: 'm1@example.org', isMinor: true },
        { id: 'b', name: 'Mia Lopez', role: 'Ambassador', email: 'm2@example.org', isMinor: true },
      ],
      true
    )
    expect(out).toEqual(['Mia Lopez · Ambassador · 1', 'Mia Lopez · Ambassador · 2'])
  })
  it('nameless logins read as their stand-in and are told apart like anyone else', () => {
    const people: P[] = [
      { id: 'a', name: 'Admin team', role: 'Admin', email: 'qa-admin@example.org' },
      { id: 'b', name: 'Admin team', role: 'Admin', email: 'ops@example.org' },
    ]
    expect(labels(people, false)).toEqual(['Admin team · Admin · 1', 'Admin team · Admin · 2'])
    expect(labels(people, true)).toEqual(['Admin team · Admin · qa-admin@example.org', 'Admin team · Admin · ops@example.org'])
  })
  it('lists each user id once and keeps the order', () => {
    const out = pickerPeople(
      [
        { id: 'a', name: 'Jordan Ellis', role: 'Coach' },
        { id: 'a', name: 'Jordan Ellis', role: 'Coach' },
        { id: 'b', name: 'Sam Lee', role: 'Coach' },
      ],
      { showEmails: false }
    )
    expect(out.map((p) => [p.id, p.label])).toEqual([
      ['a', 'Jordan Ellis · Coach'],
      ['b', 'Sam Lee · Coach'],
    ])
  })
  it('every label in a list is different', () => {
    const out = labels(
      [
        { id: 'a', name: 'Pat Kim', role: 'Coach' },
        { id: 'b', name: 'Pat Kim', role: 'Coach' },
        { id: 'c', name: 'Pat Kim', role: 'Admin' },
        { id: 'd', name: 'Pat Kim', role: 'Coach', email: 'pk@example.org' },
      ],
      true
    )
    expect(new Set(out).size).toBe(out.length)
    expect(out).toEqual(['Pat Kim · Coach · 1', 'Pat Kim · Coach · 2', 'Pat Kim · Admin', 'Pat Kim · Coach · pk@example.org'])
  })
})

describe('stripPickerEmail / pickerShowsEmails', () => {
  it('removes the email field from a row sent to the browser', () => {
    const row = stripPickerEmail({ id: 'a', name: 'Jordan', role: 'Coach', email: 'a@example.org', label: 'Jordan · Coach' })
    expect(row).toEqual({ id: 'a', name: 'Jordan', role: 'Coach', label: 'Jordan · Coach' })
    expect('email' in row).toBe(false)
  })
  it('only admins and FULL viewers may see emails; never an under-18', () => {
    expect(pickerShowsEmails({ isAdmin: true }, 'COUNTS')).toBe(true)
    expect(pickerShowsEmails({ isAdmin: false }, 'FULL')).toBe(true)
    expect(pickerShowsEmails({ isAdmin: false }, 'COUNTS')).toBe(false)
    expect(pickerShowsEmails({ isAdmin: false }, 'DESK')).toBe(false)
    expect(pickerShowsEmails({ isAdmin: false }, null)).toBe(false)
    expect(pickerShowsEmails({ isAdmin: false, isMinor: true }, 'FULL')).toBe(false)
  })
})
