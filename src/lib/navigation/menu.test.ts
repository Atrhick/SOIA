import { describe, expect, it } from 'vitest'
import { OLD_MENUS } from './menu-before-r8.fixture'
import {
  activeGroupId,
  activeHref,
  allLinks,
  closedGroupsKey,
  defaultClosedGroups,
  menuFor,
  openActiveGroup,
  parseClosedGroups,
  readClosedGroups,
  RUNNING_COSTS_GROUP,
  toggleClosed,
  visibleMenu,
  writeClosedGroups,
} from './menu'

const ROLES = ['ADMIN', 'COACH', 'AMBASSADOR'] as const
const HOME = { ADMIN: '/admin', COACH: '/coach', AMBASSADOR: '/ambassador' } as const
// Links added after round 8 (2026-12-09). Everything else must be in the old menus.
const ADDED_AFTER_R8 = {
  ADMIN: ['/admin/coach-path', '/admin/assessments', '/admin/plans', '/admin/discount-codes'],
  COACH: ['/coach/plans', '/safety'],
  AMBASSADOR: ['/ambassador/plans', '/safety'],
} as const

describe('round 8 menus keep every old link', () => {
  for (const role of ROLES) {
    const links = allLinks(menuFor(role))

    it(`${role}: no href from the old menu is lost, and each keeps its feature flag`, () => {
      const byHref = new Map(links.map((l) => [l.href, l]))
      for (const old of OLD_MENUS[role]) {
        const now = byHref.get(old.href)
        expect(now, `${role} lost ${old.href}`).toBeDefined()
        expect(now?.feature, `${role} ${old.href} feature`).toBe(old.feature)
      }
    })

    it(`${role}: no new routes except the ones added since, and no duplicate links`, () => {
      const oldHrefs = new Set(OLD_MENUS[role].map((l) => l.href))
      expect(links.filter((l) => !oldHrefs.has(l.href)).map((l) => l.href)).toEqual([...ADDED_AFTER_R8[role]])
      expect(new Set(links.map((l) => l.href)).size).toBe(links.length)
    })

    it(`${role}: Home is the first link`, () => {
      expect(links[0]).toMatchObject({ href: HOME[role], label: 'Home' })
      expect(links.some((l) => l.label === 'Dashboard')).toBe(false)
    })
  }

  it('link counts: the old 38 / 29 / 22 plus Event plans, Who to tell (and admin Coach path, Discount codes, Assessments)', () => {
    expect(allLinks(menuFor('ADMIN'))).toHaveLength(42)
    expect(allLinks(menuFor('COACH'))).toHaveLength(31)
    expect(allLinks(menuFor('AMBASSADOR'))).toHaveLength(24)
    expect(OLD_MENUS.ADMIN).toHaveLength(38)
    expect(OLD_MENUS.COACH).toHaveLength(29)
    expect(OLD_MENUS.AMBASSADOR).toHaveLength(22)
  })
})

describe('labels and groups as approved', () => {
  const shape = (role: (typeof ROLES)[number]) => {
    const m = menuFor(role)
    return {
      top: m.top.map((l) => l.label),
      groups: m.groups.map((g) => [g.title, g.items.map((l) => l.label)]),
      footer: m.footer.map((l) => l.label),
    }
  }

  it('admin', () => {
    expect(shape('ADMIN')).toEqual({
      top: ['Home', 'My tasks'],
      groups: [
        ['People', ['Users', 'Coaches', 'Coach path', 'Ambassadors', 'Associates', 'Ambassador onboarding']],
        ['Invites', ['Prospects', 'Discovery calls', 'One-A-Day leaderboard', 'Assessments']],
        ['Messages', ['Support inbox', 'Direct messages', 'Channels', 'Files', 'Send a notification']],
        ['Programs', ['Programs', 'Program page reviews']],
        ['Learning', ['Courses', 'Knowledge base', 'Surveys & quizzes']],
        ['Business', ['Business progress', 'Business ideas', 'Resource Centers']],
        ['Events', ['Events', 'Event plans', 'Calendars']],
        ['Finance', ['Get Involved payments', 'Discount codes', 'Sponsorship requests', 'Running costs']],
        ['Reports', ['Reports', 'All tasks', 'Timesheets']],
        ['Settings', ['System settings', 'Features', 'Role settings', 'Onboarding steps', 'Outreach settings', 'Message templates', 'Audit log']],
      ],
      footer: [],
    })
  })

  it('coach', () => {
    expect(shape('COACH')).toEqual({
      top: ['Home', 'Coach path', 'My tasks', 'Timesheet', 'Events', 'Event plans'],
      groups: [
        ['Coaching', ['Ambassadors', 'Weekly groups', 'Portfolio reviews', 'Course progress']],
        ['Invites', ['Invite someone', 'Follow-ups', 'Results', 'Discovery calls', 'Referrals', 'Invite profile', 'Playbook']],
        ['Business', ['Contacts', 'Business progress', 'Income & goals', 'Sponsorship requests', 'Program pages', 'Resource Center application']],
        ['Learning', ['Courses', 'Knowledge base', 'Surveys & quizzes']],
        ['Messages', ['Direct messages', 'Channels', 'Files']],
      ],
      footer: ['Get help', 'Who to tell'],
    })
  })

  it('ambassador', () => {
    expect(shape('AMBASSADOR')).toEqual({
      top: ['Home', 'This week', 'Onboarding', 'My tasks', 'Timesheet', 'Schedule', 'Event plans'],
      groups: [
        ['Invites', ['Invite someone', 'Follow-ups', 'Results', 'Referrals', 'Invite profile', 'Playbook']],
        ['Learning', ['Courses', 'Portfolio', 'Knowledge base', 'Surveys & quizzes']],
        ['Business', ['Business idea', 'Program pages']],
        ['Messages', ['Direct messages', 'Channels']],
      ],
      footer: ['Profile', 'Get help', 'Who to tell'],
    })
  })

  it('one name per feature: a page coaches and ambassadors share has the same label for both', () => {
    const tail = (href: string) => href.replace(/^\/(coach|ambassador)/, '')
    const coach = new Map(allLinks(menuFor('COACH')).map((l) => [tail(l.href), l.label]))
    // Portfolio differs on purpose: coaches review their ambassadors' work, ambassadors keep their own.
    // Onboarding too: coaches have the three-step "Coach path" (2026-12-26), ambassadors keep their checklist.
    const shared = allLinks(menuFor('AMBASSADOR')).filter((l) => coach.has(tail(l.href)) && !['/portfolio', '/onboarding'].includes(tail(l.href)))
    expect(shared.length).toBeGreaterThan(10)
    for (const l of shared) expect(l.label, l.href).toBe(coach.get(tail(l.href)))
  })

  it('associates: Home plus the unchanged Account group', () => {
    const m = menuFor('ASSOCIATE')
    expect(allLinks(m).map((l) => [l.href, l.label])).toEqual([
      ['/associate', 'Home'],
      ['/associate/profile', 'My Profile'],
      ['/associate/support', 'Get help'],
    ])
  })

  it('only admin Settings starts closed', () => {
    expect(defaultClosedGroups(menuFor('ADMIN'))).toEqual(['settings'])
    expect(defaultClosedGroups(menuFor('COACH'))).toEqual([])
    expect(defaultClosedGroups(menuFor('AMBASSADOR'))).toEqual([])
  })
})

describe('visibleMenu', () => {
  it('hides links whose feature is off and drops a group left empty', () => {
    const m = visibleMenu(menuFor('AMBASSADOR'), { enabledFeatures: [], showOnboarding: true })
    const hrefs = allLinks(m).map((l) => l.href)
    expect(hrefs).not.toContain('/ambassador/tasks')
    expect(hrefs).not.toContain('/ambassador/knowledge-base')
    expect(hrefs).not.toContain('/ambassador/programs')
    expect(m.groups.map((g) => g.id)).not.toContain('messages')
    expect(m.groups.map((g) => g.id)).toContain('business')
  })

  it('shows every link when the feature list is left out', () => {
    const m = visibleMenu(menuFor('COACH'), { showOnboarding: true })
    expect(allLinks(m)).toHaveLength(29)
  })

  it('hides Onboarding once it is done (coach and ambassador)', () => {
    for (const role of ['COACH', 'AMBASSADOR'] as const) {
      const open = allLinks(visibleMenu(menuFor(role), { showOnboarding: true })).map((l) => l.href)
      const done = allLinks(visibleMenu(menuFor(role), { showOnboarding: false })).map((l) => l.href)
      expect(open).toContain(`/${role.toLowerCase()}/onboarding`)
      expect(done).not.toContain(`/${role.toLowerCase()}/onboarding`)
    }
  })

  it('hides Event plans unless the layout turns it on (flag on, and on a plan for coaches/ambassadors)', () => {
    for (const role of ROLES) {
      const href = `/${role.toLowerCase()}/plans`
      const off = allLinks(visibleMenu(menuFor(role), { showOnboarding: true })).map((l) => l.href)
      const offExplicit = allLinks(visibleMenu(menuFor(role), { showOnboarding: true, showEventPlans: false })).map((l) => l.href)
      const on = visibleMenu(menuFor(role), { showOnboarding: true, showEventPlans: true })
      expect(off).not.toContain(href)
      expect(offExplicit).not.toContain(href)
      expect(allLinks(on).find((l) => l.href === href)?.label).toBe('Event plans')
    }
    const admin = visibleMenu(menuFor('ADMIN'), { showOnboarding: true, showEventPlans: true })
    expect(admin.groups.find((g) => g.id === 'events')?.items.map((l) => l.href)).toEqual(['/admin/events', '/admin/plans', '/admin/calendars'])
  })

  it('a plan page highlights Event plans, and the set-up page highlights Events', () => {
    const admin = visibleMenu(menuFor('ADMIN'), { showOnboarding: true, showEventPlans: true })
    expect(activeHref(admin, '/admin/plans/p1/check-in', '/admin')).toBe('/admin/plans')
    expect(activeHref(admin, '/admin/events/e1/plan/new', '/admin')).toBe('/admin/events')
    expect(activeGroupId(admin, '/admin/plans/p1', '/admin')).toBe('events')
    const amb = visibleMenu(menuFor('AMBASSADOR'), { showOnboarding: true, showEventPlans: true })
    expect(activeHref(amb, '/ambassador/plans/p1', '/ambassador')).toBe('/ambassador/plans')
  })

  it('adds extra groups at the end', () => {
    const m = visibleMenu(menuFor('COACH'), { showOnboarding: true, extraGroups: [RUNNING_COSTS_GROUP] })
    expect(m.groups[m.groups.length - 1].id).toBe('organization')
  })
})

describe('current page', () => {
  const coach = menuFor('COACH')

  it('the most specific link wins', () => {
    expect(activeHref(coach, '/coach/one-a-day/results', '/coach')).toBe('/coach/one-a-day/results')
    expect(activeHref(coach, '/coach/one-a-day', '/coach')).toBe('/coach/one-a-day')
    expect(activeHref(coach, '/coach/learning/team/u1/c1', '/coach')).toBe('/coach/learning/team')
    expect(activeHref(coach, '/coach/learning/abc', '/coach')).toBe('/coach/learning')
  })

  it('Home only matches its own page; prefixes need a folder boundary', () => {
    expect(activeHref(coach, '/coach', '/coach')).toBe('/coach')
    expect(activeHref(coach, '/coach/unknown', '/coach')).toBeNull()
    expect(activeHref(coach, '/coach/timesheet-old', '/coach')).toBeNull()
  })

  it('finds the group holding the page (none for top and footer links)', () => {
    expect(activeGroupId(coach, '/coach/crm/contacts/1', '/coach')).toBe('business')
    expect(activeGroupId(coach, '/coach/time', '/coach')).toBeNull()
    expect(activeGroupId(coach, '/coach/support', '/coach')).toBeNull()
  })
})

describe('remembered groups', () => {
  const admin = menuFor('ADMIN')
  const store = (data: Record<string, string> = {}) => ({
    data,
    getItem: (k: string) => data[k] ?? null,
    setItem: (k: string, v: string) => { data[k] = v },
  })

  it('uses the defaults until something is saved, then the saved list', () => {
    const s = store()
    expect(readClosedGroups(s, 'ADMIN', admin)).toEqual(['settings'])
    writeClosedGroups(s, 'ADMIN', ['people'])
    expect(s.data[closedGroupsKey('ADMIN')]).toBe('["people"]')
    expect(readClosedGroups(s, 'ADMIN', admin)).toEqual(['people'])
  })

  it('keeps each role separate', () => {
    const s = store()
    writeClosedGroups(s, 'COACH', ['invites'])
    expect(readClosedGroups(s, 'AMBASSADOR', menuFor('AMBASSADOR'))).toEqual([])
    expect(closedGroupsKey('COACH')).not.toBe(closedGroupsKey('AMBASSADOR'))
  })

  it('never throws when storage is blocked or holds junk', () => {
    const blocked = {
      getItem: () => { throw new Error('SecurityError') },
      setItem: () => { throw new Error('QuotaExceeded') },
    }
    expect(readClosedGroups(blocked, 'ADMIN', admin)).toEqual(['settings'])
    expect(() => writeClosedGroups(blocked, 'ADMIN', [])).not.toThrow()
    expect(readClosedGroups(null, 'ADMIN', admin)).toEqual(['settings'])
    expect(parseClosedGroups('not json')).toBeNull()
    expect(parseClosedGroups('{"a":1}')).toBeNull()
    expect(parseClosedGroups('[1]')).toBeNull()
  })

  it('toggling opens and closes; several groups can be open', () => {
    expect(toggleClosed([], 'people')).toEqual(['people'])
    expect(toggleClosed(['people', 'invites'], 'people')).toEqual(['invites'])
  })

  it('arriving on a page opens its group, even admin Settings', () => {
    expect(openActiveGroup(['settings', 'people'], 'settings')).toEqual(['people'])
    expect(openActiveGroup(['people'], null)).toEqual(['people'])
  })
})

describe('invite page off (Release B)', () => {
  it('drops the Invites group and nothing else', () => {
    const on = visibleMenu(menuFor('AMBASSADOR'), { showOnboarding: true })
    const off = visibleMenu(menuFor('AMBASSADOR'), { showOnboarding: true, hideInvites: true })
    expect(on.groups.some((g) => g.id === 'invites')).toBe(true)
    expect(off.groups.some((g) => g.id === 'invites')).toBe(false)
    expect(off.groups.length).toBe(on.groups.length - 1)
    expect(allLinks(off).some((l) => l.href.includes('one-a-day') || l.href.includes('my-team') || l.href.includes('invite-profile'))).toBe(false)
  })
})

describe('Who to tell (safety page, Release 3)', () => {
  it('hidden until the page is published', () => {
    for (const role of ['COACH', 'AMBASSADOR'] as const) {
      expect(allLinks(visibleMenu(menuFor(role), { showOnboarding: true })).map((l) => l.href)).not.toContain('/safety')
      expect(allLinks(visibleMenu(menuFor(role), { showOnboarding: true, showSafetyPage: true })).map((l) => l.href)).toContain('/safety')
    }
  })
})
