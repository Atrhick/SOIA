import { describe, it, expect } from 'vitest'
import {
  ADMIN_TEAM_LABEL,
  dmDisplayName,
  dmEmail,
  foreignEmails,
  hidesEmails,
  profileName,
} from './display-name'

const admin = { email: 'boss@example.com', role: 'ADMIN' }
const coach = { email: 'casey@example.com', role: 'COACH', coachProfile: { firstName: 'Casey', lastName: 'Coach' } }
const avery = { email: 'avery@example.com', role: 'AMBASSADOR', ambassadorProfile: { firstName: 'Avery', lastName: 'Adult' } }
const minor = { role: 'AMBASSADOR', isMinor: true }
const adultAmb = { role: 'AMBASSADOR', isMinor: false }

describe('direct message names', () => {
  it('uses a profile name, then the discovery-host name', () => {
    expect(profileName(coach)).toBe('Casey Coach')
    expect(profileName({ ...admin, discoveryHost: { displayName: 'Lina' } })).toBe('Lina')
    expect(profileName(admin)).toBe('')
  })

  it('a parent never sees an email: unnamed admins show as "Admin team"', () => {
    expect(dmDisplayName(admin, 'PARENT')).toBe('Admin team')
    expect(dmDisplayName({ email: 's@example.com', role: 'SUB_ADMIN' }, 'PARENT')).toBe('Admin team')
    expect(dmDisplayName({ email: 'x@example.com', role: 'COACH' }, 'PARENT')).toBe('Team member')
    expect(dmDisplayName(coach, 'PARENT')).toBe('Casey Coach')
    expect(dmEmail(admin, 'PARENT', false)).toBe('')
    expect(dmEmail({ email: 'me@example.com' }, 'PARENT', true)).toBe('me@example.com')
  })

  it('an ambassador under 18 never sees an email either', () => {
    expect(hidesEmails(minor)).toBe(true)
    expect(dmDisplayName(admin, minor)).toBe(ADMIN_TEAM_LABEL)
    expect(dmDisplayName(avery, minor)).toBe('Avery Adult')
    expect(dmDisplayName({ email: 'x@example.com', role: 'AMBASSADOR' }, minor)).toBe('Team member')
    expect(dmEmail(avery, minor, false)).toBe('')
    expect(dmEmail(admin, minor, false)).toBe('')
    expect(dmEmail({ email: 'mia@example.com' }, minor, true)).toBe('mia@example.com')
  })

  it('adult ambassadors and coaches see a nameless admin as "Admin team", other emails stay', () => {
    expect(hidesEmails(adultAmb)).toBe(false)
    expect(hidesEmails('AMBASSADOR')).toBe(false)
    expect(dmDisplayName(admin, 'COACH')).toBe(ADMIN_TEAM_LABEL)
    expect(dmDisplayName(admin, adultAmb)).toBe(ADMIN_TEAM_LABEL)
    expect(dmDisplayName({ email: 'x@example.com', role: 'COACH' }, 'COACH')).toBe('x@example.com')
    expect(dmEmail(avery, adultAmb, false)).toBe('avery@example.com')
  })

  it('admins keep the email fallback', () => {
    expect(dmDisplayName(admin, 'ADMIN')).toBe('boss@example.com')
    expect(dmDisplayName(admin, 'SUB_ADMIN')).toBe('boss@example.com')
    expect(dmEmail(admin, 'ADMIN', false)).toBe('boss@example.com')
  })
})

describe('finding emails in text', () => {
  const page = 'Mia Minor mia@nowtransformed.test · Admin team · qa-admin@nowtransformed.test (ADMIN) · Avery <AVERY@Example.org>'

  it('lists every address except the viewer’s own, once, lowercased', () => {
    expect(foreignEmails(page, 'MIA@nowtransformed.test')).toEqual(['qa-admin@nowtransformed.test', 'avery@example.org'])
    expect(foreignEmails(`${page} again qa-admin@nowtransformed.test`, 'mia@nowtransformed.test')).toHaveLength(2)
    expect(foreignEmails('no addresses here, just @mentions and a@b', 'x@y.com')).toEqual([])
  })

  it('skips allowed addresses (e.g. the support inbox)', () => {
    expect(foreignEmails('Write to help@nowtransformed.org or bob@x.com', 'me@x.com', [/@nowtransformed\.org$/])).toEqual(['bob@x.com'])
  })
})

describe("an under-18's email (safeguarding 2026-12-10)", () => {
  const mia = { id: 'mia', email: 'mia@example.com' }
  const minors = new Map<string, string | null>([['mia', 'coach-user']])

  it('goes to admins and her current coach only', () => {
    expect(dmEmail(mia, { id: 'admin-user', role: 'ADMIN' }, false, minors)).toBe('mia@example.com')
    expect(dmEmail(mia, { id: 'coach-user', role: 'COACH' }, false, minors)).toBe('mia@example.com')
  })

  it('never to another adult on a shared channel (another coach, an adult ambassador, a sub-admin)', () => {
    expect(dmEmail(mia, { id: 'avery', role: 'AMBASSADOR', isMinor: false }, false, minors)).toBe('')
    expect(dmEmail(mia, { id: 'other-coach', role: 'COACH' }, false, minors)).toBe('')
    expect(dmEmail(mia, { id: 'sub', role: 'SUB_ADMIN' }, false, minors)).toBe('')
    expect(dmEmail(mia, 'COACH', false, minors)).toBe('')
  })

  it('a minor with no coach: admins only', () => {
    const noCoach = new Map<string, string | null>([['mia', null]])
    expect(dmEmail(mia, { id: 'x', role: 'COACH' }, false, noCoach)).toBe('')
    expect(dmEmail(mia, { id: 'a', role: 'ADMIN' }, false, noCoach)).toBe('mia@example.com')
  })

  it('her own email always reaches her; adults are unaffected', () => {
    expect(dmEmail(mia, { id: 'mia', role: 'AMBASSADOR', isMinor: true }, true, minors)).toBe('mia@example.com')
    expect(dmEmail({ id: 'avery', email: 'avery@example.com' }, { id: 'c', role: 'COACH' }, false, minors)).toBe('avery@example.com')
  })
})

describe('a paused coach gets nobody else\'s email (Release 3)', () => {
  it('hidesEmails, and their own under-18 ambassador\'s email is blank', async () => {
    const { hidesEmails: hides, dmEmail: email } = await import('./display-name')
    const paused = { id: 'coach', role: 'COACH', paused: true }
    expect(hides(paused)).toBe(true)
    expect(email({ id: 'kid', email: 'kid@example.com' }, paused, false, new Map([['kid', 'coach']]))).toBe('')
    expect(email({ id: 'kid', email: 'kid@example.com' }, { id: 'coach', role: 'COACH' }, false, new Map([['kid', 'coach']]))).toBe('kid@example.com')
  })
})

