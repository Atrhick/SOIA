import { describe, expect, it } from 'vitest'
import type { PlanViewer, PlanViewerRole } from './types'
import {
  ADULTS_ONLY_TEAM,
  CHANNEL_NEEDS_SAFEGUARDING_LEAD,
  CHANNEL_NEEDS_TWO_ADULTS,
  CONTACT_REMOVED,
  EVENT_LEAD_MUST_BE_ADULT,
  LEAD_MUST_BE_ADULT,
  MINOR_BLOCKER_OTHER_TEAM,
  MINOR_BLOCKER_PERSON,
  NEEDS_SAFEGUARDING_LEAD,
  NEEDS_SUPERVISOR,
  NOTE_MAX,
  SAFEGUARDING_LEAD_MUST_BE_ADULT,
  SUPERVISOR_MUST_BE_ADULT,
  canEditMinorDayDetails,
  canEditTeam,
  canReadPlanChannel,
  checkAddMember,
  checkLead,
  forMinorViewer,
  initialsOf,
  minorNote,
  planChannelMembersFor,
  stripContact,
  stripContactText,
  teamChannelMembersFor,
  viewerRoleOnPlan,
  YOUR_TEAM_LEAD,
  blockerTaskOptions,
  checkMinorBlocker,
  minorWaitingText,
  offerAsMember,
} from './safeguarding'

const viewer = (userId: string, extra: Partial<PlanViewer> = {}): PlanViewer => ({
  userId,
  isAdmin: false,
  isMinor: false,
  roleView: 'COACH',
  isImpersonating: false,
  ...extra,
})

const plan = {
  eventLeadId: 'event-lead',
  safeguardingLeadId: 'sg-lead' as string | null,
  teams: [
    { leadId: 'lead-a', memberIds: ['adult-1', 'minor-1'] },
    { leadId: 'lead-b', memberIds: ['adult-2', 'minor-2'] },
  ],
}

describe('viewerRoleOnPlan', () => {
  it('admin wins over everything, even when not on the plan', () => {
    expect(viewerRoleOnPlan({ ...plan, viewer: viewer('stranger', { isAdmin: true }) })).toBe('ADMIN')
    expect(viewerRoleOnPlan({ ...plan, viewer: viewer('event-lead', { isAdmin: true }) })).toBe('ADMIN')
  })
  it('an under-18 on a team is MINOR', () => {
    expect(viewerRoleOnPlan({ ...plan, viewer: viewer('minor-1', { isMinor: true }) })).toBe('MINOR')
  })
  it('an under-18 is MINOR even if bad data made them a lead', () => {
    expect(viewerRoleOnPlan({ ...plan, viewer: viewer('lead-a', { isMinor: true }) })).toBe('MINOR')
    expect(viewerRoleOnPlan({ ...plan, viewer: viewer('event-lead', { isMinor: true }) })).toBe('MINOR')
    expect(viewerRoleOnPlan({ ...plan, viewer: viewer('sg-lead', { isMinor: true }) })).toBe('MINOR')
  })
  it('an under-18 not on the plan gets null', () => {
    expect(viewerRoleOnPlan({ ...plan, viewer: viewer('other-minor', { isMinor: true }) })).toBeNull()
  })
  it('event lead, then safeguarding lead, then team lead, then member', () => {
    expect(viewerRoleOnPlan({ ...plan, viewer: viewer('event-lead') })).toBe('EVENT_LEAD')
    expect(viewerRoleOnPlan({ ...plan, viewer: viewer('sg-lead') })).toBe('SAFEGUARDING_LEAD')
    expect(viewerRoleOnPlan({ ...plan, viewer: viewer('lead-a') })).toBe('TEAM_LEAD')
    expect(viewerRoleOnPlan({ ...plan, viewer: viewer('adult-1') })).toBe('MEMBER')
  })
  it('event lead outranks safeguarding lead when one person holds both', () => {
    expect(
      viewerRoleOnPlan({ ...plan, safeguardingLeadId: 'event-lead', viewer: viewer('event-lead') })
    ).toBe('EVENT_LEAD')
  })
  it('safeguarding lead outranks team lead', () => {
    const teams = [{ leadId: 'sg-lead', memberIds: [] }]
    expect(viewerRoleOnPlan({ ...plan, teams, viewer: viewer('sg-lead') })).toBe('SAFEGUARDING_LEAD')
  })
  it('not on the plan gives null', () => {
    expect(viewerRoleOnPlan({ ...plan, viewer: viewer('stranger') })).toBeNull()
  })
  it('a null safeguarding lead never matches', () => {
    expect(viewerRoleOnPlan({ ...plan, safeguardingLeadId: null, viewer: viewer('') })).toBeNull()
  })
})

describe('canEditMinorDayDetails (an under-18\'s supervisor, consent and role on the day)', () => {
  it('admin, event lead and safeguarding lead only; never a team lead, member or under-18', () => {
    expect(canEditMinorDayDetails('ADMIN')).toBe(true)
    expect(canEditMinorDayDetails('EVENT_LEAD')).toBe(true)
    expect(canEditMinorDayDetails('SAFEGUARDING_LEAD')).toBe(true)
    expect(canEditMinorDayDetails('TEAM_LEAD')).toBe(false)
    expect(canEditMinorDayDetails('MEMBER')).toBe(false)
    expect(canEditMinorDayDetails('MINOR')).toBe(false)
  })
})

describe('canEditTeam', () => {
  it('admin and event lead edit any team', () => {
    expect(canEditTeam('ADMIN', 'x', 'lead-a')).toBe(true)
    expect(canEditTeam('EVENT_LEAD', 'x', 'lead-a')).toBe(true)
  })
  it('a team lead edits only their own team', () => {
    expect(canEditTeam('TEAM_LEAD', 'lead-a', 'lead-a')).toBe(true)
    expect(canEditTeam('TEAM_LEAD', 'lead-a', 'lead-b')).toBe(false)
  })
  it('a safeguarding lead who also leads a team edits that team only', () => {
    expect(canEditTeam('SAFEGUARDING_LEAD', 'sg', 'sg')).toBe(true)
    expect(canEditTeam('SAFEGUARDING_LEAD', 'sg', 'lead-a')).toBe(false)
  })
  it('members never edit a team', () => {
    expect(canEditTeam('MEMBER', 'adult-1', 'lead-a')).toBe(false)
  })
  it('a minor never edits, even with their own id as the lead id', () => {
    expect(canEditTeam('MINOR', 'minor-1', 'minor-1')).toBe(false)
  })
  it('an empty viewer id never matches an empty lead id', () => {
    expect(canEditTeam('TEAM_LEAD', '', '')).toBe(false)
  })
})

describe('checkLead', () => {
  it('adults may lead', () => {
    expect(checkLead({ isMinor: false })).toBeNull()
    expect(checkLead({ isMinor: false }, 'event')).toBeNull()
    expect(checkLead({ isMinor: false }, 'safeguarding')).toBeNull()
  })
  it('a minor may not be a team lead, the event lead or the safeguarding lead', () => {
    expect(checkLead({ isMinor: true })).toBe(LEAD_MUST_BE_ADULT)
    expect(LEAD_MUST_BE_ADULT).toBe('Team leads must be adults.')
    expect(checkLead({ isMinor: true }, 'event')).toBe(EVENT_LEAD_MUST_BE_ADULT)
    expect(checkLead({ isMinor: true }, 'safeguarding')).toBe(SAFEGUARDING_LEAD_MUST_BE_ADULT)
  })
})

describe('checkAddMember', () => {
  const ok = {
    teamAdultsOnly: false,
    personIsMinor: true,
    supervisorId: 'sup',
    supervisorIsMinor: false,
    safeguardingLeadId: 'sg',
  }
  it('a minor with a safeguarding lead and an adult supervisor can join', () => {
    expect(checkAddMember(ok)).toBeNull()
  })
  it('adults can join any team, even adults-only, with no supervisor', () => {
    expect(
      checkAddMember({ ...ok, personIsMinor: false, teamAdultsOnly: true, supervisorId: null, safeguardingLeadId: null })
    ).toBeNull()
  })
  it('no minors on adults-only teams', () => {
    expect(checkAddMember({ ...ok, teamAdultsOnly: true })).toBe(ADULTS_ONLY_TEAM)
  })
  it('the safeguarding lead must be set first', () => {
    expect(checkAddMember({ ...ok, safeguardingLeadId: null })).toBe(NEEDS_SAFEGUARDING_LEAD)
  })
  it('an adult supervisor must be given', () => {
    expect(checkAddMember({ ...ok, supervisorId: null })).toBe(NEEDS_SUPERVISOR)
    expect(NEEDS_SUPERVISOR).toBe('Add an adult supervisor for the day before adding someone under 18.')
  })
  it('the supervisor cannot be a minor', () => {
    expect(checkAddMember({ ...ok, supervisorIsMinor: true })).toBe(SUPERVISOR_MUST_BE_ADULT)
  })
})

describe('planChannelMembersFor (adults only)', () => {
  it('holds every adult on the teams plus the event lead and the safeguarding lead, once each', () => {
    const ids = planChannelMembersFor({
      memberIds: ['lead-a', 'adult-1', 'adult-1', 'lead-b'],
      minorIds: [],
      eventLeadId: 'event-lead',
      safeguardingLeadId: 'sg',
    })
    expect(ids.sort()).toEqual(['adult-1', 'event-lead', 'lead-a', 'lead-b', 'sg'])
  })
  it('never includes a minor', () => {
    const ids = planChannelMembersFor({
      memberIds: ['lead-a', 'adult-1', 'minor-1', 'minor-2'],
      minorIds: ['minor-1', 'minor-2'],
      eventLeadId: 'event-lead',
      safeguardingLeadId: 'sg',
    })
    expect(ids).not.toContain('minor-1')
    expect(ids).not.toContain('minor-2')
  })
  it('never includes a minor even if bad data made them the event or safeguarding lead', () => {
    const ids = planChannelMembersFor({
      memberIds: ['adult-1'],
      minorIds: ['m-event', 'm-sg'],
      eventLeadId: 'm-event',
      safeguardingLeadId: 'm-sg',
    })
    expect(ids).toEqual(['adult-1'])
  })
  it('works with no safeguarding lead', () => {
    expect(
      planChannelMembersFor({ memberIds: [], minorIds: [], eventLeadId: 'e', safeguardingLeadId: null })
    ).toEqual(['e'])
  })
})

describe('teamChannelMembersFor', () => {
  it('an adults-only team channel is its members, its lead and the safeguarding lead', () => {
    const r = teamChannelMembersFor({ teamMemberIds: ['a1'], leadId: 'lead', minorIds: [], safeguardingLeadId: 'sg' })
    expect(r.error).toBeNull()
    expect(r.ids.sort()).toEqual(['a1', 'lead', 'sg'])
  })
  it('a team with no minor needs no safeguarding lead and no second adult', () => {
    const r = teamChannelMembersFor({ teamMemberIds: [], leadId: 'lead', minorIds: [], safeguardingLeadId: null })
    expect(r).toEqual({ ids: ['lead'], error: null })
  })
  it('a team channel with a minor always includes the safeguarding lead and at least 2 adults', () => {
    const r = teamChannelMembersFor({
      teamMemberIds: ['minor-1'],
      leadId: 'lead',
      minorIds: ['minor-1'],
      safeguardingLeadId: 'sg',
    })
    expect(r.error).toBeNull()
    expect(r.ids).toContain('sg')
    expect(r.ids).toContain('minor-1')
    expect(r.ids.filter((id) => id !== 'minor-1').length).toBeGreaterThanOrEqual(2)
  })
  it('a minor with no safeguarding lead is an error', () => {
    const r = teamChannelMembersFor({
      teamMemberIds: ['minor-1', 'a1'],
      leadId: 'lead',
      minorIds: ['minor-1'],
      safeguardingLeadId: null,
    })
    expect(r.error).toBe(CHANNEL_NEEDS_SAFEGUARDING_LEAD)
  })
  it('a minor with fewer than 2 adults is an error (the lead is also the safeguarding lead)', () => {
    const r = teamChannelMembersFor({
      teamMemberIds: ['minor-1'],
      leadId: 'lead',
      minorIds: ['minor-1'],
      safeguardingLeadId: 'lead',
    })
    expect(r.error).toBe(CHANNEL_NEEDS_TWO_ADULTS)
  })
  it('two minors do not count as adults', () => {
    const r = teamChannelMembersFor({
      teamMemberIds: ['minor-1', 'minor-2'],
      leadId: 'sg',
      minorIds: ['minor-1', 'minor-2'],
      safeguardingLeadId: 'sg',
    })
    expect(r.error).toBe(CHANNEL_NEEDS_TWO_ADULTS)
  })
  it('a minor safeguarding lead is an error', () => {
    const r = teamChannelMembersFor({
      teamMemberIds: ['minor-1', 'a1'],
      leadId: 'lead',
      minorIds: ['minor-1', 'm-sg'],
      safeguardingLeadId: 'm-sg',
    })
    expect(r.error).toBe(SAFEGUARDING_LEAD_MUST_BE_ADULT)
  })
  it('lists each person once', () => {
    const r = teamChannelMembersFor({ teamMemberIds: ['lead', 'sg', 'a1'], leadId: 'lead', minorIds: [], safeguardingLeadId: 'sg' })
    expect(r.ids.length).toBe(3)
  })
})

describe('canReadPlanChannel', () => {
  const team = (memberIds: string[]) => ({ kind: 'TEAM' as const, memberIds })
  it('a minor cannot read the plan channel', () => {
    expect(canReadPlanChannel({ role: 'MINOR', viewerId: 'minor-1', channel: { kind: 'PLAN' } })).toBe(false)
  })
  it('a minor reads their own team channel', () => {
    expect(canReadPlanChannel({ role: 'MINOR', viewerId: 'minor-1', channel: team(['lead-a', 'minor-1']) })).toBe(true)
  })
  it("a minor cannot read another team's channel", () => {
    expect(canReadPlanChannel({ role: 'MINOR', viewerId: 'minor-1', channel: team(['lead-b', 'minor-2']) })).toBe(false)
  })
  it('every adult role reads the plan channel', () => {
    for (const role of ['ADMIN', 'EVENT_LEAD', 'SAFEGUARDING_LEAD', 'TEAM_LEAD', 'MEMBER'] as PlanViewerRole[]) {
      expect(canReadPlanChannel({ role, viewerId: 'x', channel: { kind: 'PLAN' } })).toBe(true)
    }
  })
  it('admins read any team channel; other adults only the ones they are in', () => {
    expect(canReadPlanChannel({ role: 'ADMIN', viewerId: 'x', channel: team([]) })).toBe(true)
    expect(canReadPlanChannel({ role: 'MEMBER', viewerId: 'adult-1', channel: team(['adult-1']) })).toBe(true)
    expect(canReadPlanChannel({ role: 'TEAM_LEAD', viewerId: 'lead-a', channel: team(['lead-b']) })).toBe(false)
    expect(canReadPlanChannel({ role: 'EVENT_LEAD', viewerId: 'e', channel: team(['lead-b']) })).toBe(false)
  })
})

describe('stripContactText', () => {
  it('removes emails', () => {
    expect(stripContactText('Email justin.nguyen+x@example.co.uk today')).toBe(`Email ${CONTACT_REMOVED} today`)
  })
  it('removes spelled-out emails', () => {
    expect(stripContactText('write to justin at example dot com')).not.toMatch(/example/)
    expect(stripContactText('justin [at] example (dot) org')).not.toMatch(/example/)
  })
  it('removes phone numbers in common shapes', () => {
    for (const phone of ['+1 (702) 555-0142', '702-555-0142', '702.555.0142', '7025550142', '+254 712 345 678', '555 0142 99']) {
      const out = stripContactText(`Call ${phone} now`)
      expect(out, phone).toBe(`Call ${CONTACT_REMOVED} now`)
    }
  })
  it('removes tel:, sms:, mailto: and WhatsApp links', () => {
    expect(stripContactText('tel:+17025550142')).toBe(CONTACT_REMOVED)
    expect(stripContactText('see wa.me/17025550142')).toBe(`see ${CONTACT_REMOVED}`)
    expect(stripContactText('mailto:a@b.co')).toBe(CONTACT_REMOVED)
  })
  it('keeps times, short numbers, day keys and money', () => {
    const text = 'Briefing at 08:00 in Room 2, invite 5 friends by 2027-04-24, budget $30,000'
    expect(stripContactText(text)).toBe(text)
  })
  it('removes emails with spaces around the @ or the dots', () => {
    for (const email of ['justin @ example.com', 'justin@example . com', 'justin @ example . co . uk', 'justin@example .com']) {
      expect(stripContactText(`Write to ${email} today`), email).toBe(`Write to ${CONTACT_REMOVED} today`)
    }
  })
  it('removes emails with full-width characters', () => {
    expect(stripContactText('Write to justin＠example.com today')).toBe(`Write to ${CONTACT_REMOVED} today`)
    expect(stripContactText('Write to justin＠example．com today')).toBe(`Write to ${CONTACT_REMOVED} today`)
    expect(stripContactText('Write to ｊｕｓｔｉｎ＠ｅｘａｍｐｌｅ．ｃｏｍ today')).toBe(`Write to ${CONTACT_REMOVED} today`)
  })
  it('removes (at) / [at] / {at} / <at> styles, with or without spaces', () => {
    for (const email of [
      'justin(at)example.com',
      'justin (at) example.com',
      'justin [at] example [dot] com',
      'justin{at}example{dot}com',
      'justin <at> example <dot> org',
      'justin ( at ) example ( dot ) com',
      'justin AT example DOT com',
      'justin @ example dot com',
    ]) {
      const out = stripContactText(`Write to ${email} today`)
      expect(out, email).toBe(`Write to ${CONTACT_REMOVED} today`)
    }
  })
  it('removes phone numbers written with the letter O for zero (and l / I for one)', () => {
    for (const phone of ['702-555-O101', '702 555 O1O1', '702.555.o1o1', '(702) 555-0l42', '7O2555OI42', '+1 7O2 555 0101']) {
      expect(stripContactText(`Call ${phone} now`), phone).toBe(`Call ${CONTACT_REMOVED} now`)
    }
  })
  it('removes spaced-out and full-width phone numbers', () => {
    expect(stripContactText('Call 7 0 2 5 5 5 0 1 4 2 now')).toBe(`Call ${CONTACT_REMOVED} now`)
    expect(stripContactText('Call ７０２－５５５－０１４２ now')).toBe(`Call ${CONTACT_REMOVED} now`)
    expect(stripContactText('Call 702 - 555 - 0142 now')).toBe(`Call ${CONTACT_REMOVED} now`)
  })
  it('does not over-strip ordinary text', () => {
    for (const text of [
      'Doors open 08:00, sessions 09:30-12:00 and 1:15 pm to 5:45 pm',
      'Event day 2027-04-24; book by 12/09/2026 or 12-09-2026 or 4.24.2027',
      'Budget $1,500 for AV, $30,000 total, sponsor gives $1 500 000 over 2025-2026',
      'Founded in 2019, we ran events in 2024 and 2025 with 250 guests in Room 101',
      'Meet at the venue. Then go home. Look at it. Done.',
      'Ask Olivia about the Oil and Lola about lunch at 12.',
      'Email me @ home. Then we talk.',
      'Version 2.1, aisle 4, table 12, 3 x 45 minutes',
    ]) {
      expect(stripContactText(text), text).toBe(text)
    }
  })
})

describe('minorNote', () => {
  it('null or blank gives null', () => {
    expect(minorNote(null)).toBeNull()
    expect(minorNote('   ')).toBeNull()
  })
  it('keeps a short note as is, tidying whitespace', () => {
    expect(minorNote('  Justin reviews it\n in the Team channel. ')).toBe('Justin reviews it in the Team channel.')
  })
  it('cuts to about 140 characters', () => {
    const long = 'word '.repeat(80)
    const note = minorNote(long)!
    expect(note.length).toBeLessThanOrEqual(NOTE_MAX)
    expect(note.endsWith('…')).toBe(true)
  })
  it('strips contacts before cutting, so no part of an email or phone survives at the edge', () => {
    const text = `${'a'.repeat(125)} mia.parent@example.com 702-555-0142`
    const note = minorNote(text)!
    expect(note).not.toMatch(/@|example|555/)
  })
})

describe('forMinorViewer', () => {
  const input = {
    plan: { id: 'p1', eventName: 'Leadership Summit 2027', eventDay: '2027-04-24', daysToGo: 136, channelHref: '/ambassador/collaboration/channels?channel=team-ch' },
    team: { name: 'Marketing & invitations', leadName: 'Justin Nguyen' },
    supervisorName: 'Chris Moore',
    dayRole: 'Youth showcase',
    tasks: [
      { id: 't1', title: 'Design the Instagram save-the-date', group: 'DOING' as const, dueDay: '2026-12-15', description: 'Justin reviews it. Text him on 702-555-0142 or justin@example.com.' },
      { id: 't2', title: 'Invite 5 friends', group: 'TODO' as const, dueDay: null, description: null },
    ],
  }
  it('builds exactly the minimal shape', () => {
    const dto = forMinorViewer(input)
    expect(Object.keys(dto).sort()).toEqual(
      ['channelHref', 'dayRole', 'daysToGo', 'eventDay', 'eventName', 'kind', 'planId', 'supervisor', 'tasks', 'teamLead', 'teamName'].sort()
    )
    expect(dto.kind).toBe('minor')
    expect(dto.teamLead).toEqual({ name: 'Justin Nguyen', initials: 'JN' })
    expect(dto.supervisor).toEqual({ name: 'Chris Moore' })
    expect(dto.dayRole).toBe('Youth showcase')
    expect(dto.channelHref).toBe(input.plan.channelHref)
    expect(Object.keys(dto.tasks[0]).sort()).toEqual(['dueDay', 'group', 'id', 'note', 'title'])
  })
  it('notes never carry an email or phone', () => {
    const dto = forMinorViewer(input)
    const json = JSON.stringify(dto)
    expect(json).not.toMatch(/@example|555-0142/)
    expect(dto.tasks[0].note).toContain(CONTACT_REMOVED)
    expect(dto.tasks[1].note).toBeNull()
  })
  it('extra fields on the input never cross', () => {
    const sneaky = {
      ...input,
      team: { ...input.team, leadEmail: 'lead@example.com' },
      tasks: input.tasks.map((t) => ({ ...t, ownerEmail: 'x@example.com', phone: '7025550142' })),
    }
    const json = JSON.stringify(forMinorViewer(sneaky))
    expect(json).not.toMatch(/example\.com|7025550142/)
  })
  it('no supervisor or day role gives nulls', () => {
    const dto = forMinorViewer({ ...input, supervisorName: null, dayRole: '  ' })
    expect(dto.supervisor).toBeNull()
    expect(dto.dayRole).toBeNull()
  })
})

describe('initialsOf', () => {
  it('first and last initials', () => {
    expect(initialsOf('Justin Nguyen')).toBe('JN')
    expect(initialsOf('mary ann smith')).toBe('MS')
    expect(initialsOf('Cher')).toBe('C')
    expect(initialsOf('  ')).toBe('?')
  })
})

describe('stripContact', () => {
  it('drops email and phone and keeps the rest', () => {
    const row = { id: 'u1', name: 'Mia', email: 'mia@example.com', phone: '7025550142' }
    const out = stripContact(row)
    expect(out).toEqual({ id: 'u1', name: 'Mia' })
    expect('email' in out).toBe(false)
    expect('phone' in out).toBe(false)
    expect(row.email).toBe('mia@example.com') // the input is not changed
  })
})

// ---------------------------------------------------------------------------
// Under-18s and "waiting on" (QA 2026-12-10)
// ---------------------------------------------------------------------------

describe('checkMinorBlocker: an under-18\'s task waits only on its own team', () => {
  const team = ['lead', 'mia', 'amy', 'sg']
  it('adults may wait on anything', () => {
    expect(checkMinorBlocker({ ownerIsMinor: false, taskTeamId: 'mkt', blockerTeamId: 'budget', teamPeopleIds: team })).toBeNull()
    expect(checkMinorBlocker({ ownerIsMinor: false, taskTeamId: 'mkt', waitingOnUserId: 'stranger', teamPeopleIds: team })).toBeNull()
  })
  it('a task of the same team is fine', () => {
    expect(checkMinorBlocker({ ownerIsMinor: true, taskTeamId: 'mkt', blockerTeamId: 'mkt', teamPeopleIds: team })).toBeNull()
  })
  it("another team's task, a task with no team, or a minor's task with no team: refused", () => {
    expect(checkMinorBlocker({ ownerIsMinor: true, taskTeamId: 'mkt', blockerTeamId: 'budget', teamPeopleIds: team })).toBe(MINOR_BLOCKER_OTHER_TEAM)
    expect(checkMinorBlocker({ ownerIsMinor: true, taskTeamId: 'mkt', blockerTeamId: null, teamPeopleIds: team })).toBe(MINOR_BLOCKER_OTHER_TEAM)
    expect(checkMinorBlocker({ ownerIsMinor: true, taskTeamId: null, blockerTeamId: null, teamPeopleIds: [] })).toBe(MINOR_BLOCKER_OTHER_TEAM)
  })
  it('a person: only the team lead, members or the safeguarding lead', () => {
    expect(checkMinorBlocker({ ownerIsMinor: true, taskTeamId: 'mkt', waitingOnUserId: 'lead', teamPeopleIds: team })).toBeNull()
    expect(checkMinorBlocker({ ownerIsMinor: true, taskTeamId: 'mkt', waitingOnUserId: 'sg', teamPeopleIds: team })).toBeNull()
    expect(checkMinorBlocker({ ownerIsMinor: true, taskTeamId: 'mkt', waitingOnUserId: 'budget-lead', teamPeopleIds: team })).toBe(MINOR_BLOCKER_PERSON)
  })
})

describe('minorWaitingText: what an under-18 reads as "waiting on"', () => {
  const base = { taskTeamId: 'mkt', teamPeopleIds: ['lead', 'mia'], leadName: 'Jordan Lead' }
  it("another team's task shows the team lead's name, never its title", () => {
    expect(minorWaitingText({ ...base, waitingOn: 'Get the insurance quote', blocker: { teamId: 'budget' } })).toBe('Jordan Lead')
  })
  it('a task that is gone, or someone outside the team, also shows the lead', () => {
    expect(minorWaitingText({ ...base, waitingOn: 'Old task', blocker: null })).toBe('Jordan Lead')
    expect(minorWaitingText({ ...base, waitingOn: 'Budget Bob', waitingOnUserId: 'bob' })).toBe('Jordan Lead')
  })
  it('no lead name: "your team lead"', () => {
    expect(minorWaitingText({ ...base, leadName: null, waitingOn: 'x', blocker: { teamId: 'budget' } })).toBe(YOUR_TEAM_LEAD)
  })
  it('own team: the stored text, contacts stripped', () => {
    expect(minorWaitingText({ ...base, waitingOn: 'Make the poster', blocker: { teamId: 'mkt' } })).toBe('Make the poster')
    expect(minorWaitingText({ ...base, waitingOn: 'Desk, 702-555-0142 or bookings@desertsky.example' })).toBe(
      `Desk, ${CONTACT_REMOVED} or ${CONTACT_REMOVED}`
    )
    expect(minorWaitingText({ ...base, waitingOn: null })).toBeNull()
  })
})

describe('offerAsMember: the "Add member" list', () => {
  it('adults are always offered', () => {
    expect(offerAsMember({ isMinor: false }, { adultsOnly: true }, null)).toBe(true)
  })
  it('under-18s only on a team that can take them, once a safeguarding lead is set', () => {
    expect(offerAsMember({ isMinor: true }, { adultsOnly: true }, 'sg')).toBe(false)
    expect(offerAsMember({ isMinor: true }, { adultsOnly: false }, null)).toBe(false)
    expect(offerAsMember({ isMinor: true }, { adultsOnly: false }, 'sg')).toBe(true)
  })
})

describe('blockerTaskOptions: the "Task it waits on" list', () => {
  const tasks = [
    { id: 'a', teamId: 'mkt', group: 'TODO' },
    { id: 'b', teamId: 'budget', group: 'TODO' },
    { id: 'c', teamId: 'mkt', group: 'DONE' },
    { id: 'self', teamId: 'mkt', group: 'TODO' },
  ]
  it("an under-18's task: open tasks of the same team only", () => {
    expect(blockerTaskOptions(tasks, { id: 'self', teamId: 'mkt' }, true).map((t) => t.id)).toEqual(['a'])
    expect(blockerTaskOptions(tasks, { id: 'self', teamId: null }, true)).toEqual([])
  })
  it("an adult's task: every other open task", () => {
    expect(blockerTaskOptions(tasks, { id: 'self', teamId: 'mkt' }, false).map((t) => t.id)).toEqual(['a', 'b'])
  })
})

describe('stripContactText: numbers in thousands', () => {
  it('keeps counts and amounts written with spaces', () => {
    expect(stripContactText('tickets 1 500 000 sold')).toBe('tickets 1 500 000 sold')
    expect(stripContactText('We raised 2 500 000 shillings')).toBe('We raised 2 500 000 shillings')
    expect(stripContactText('Budget: 1 250 000')).toBe('Budget: 1 250 000')
  })
  it('still removes phone numbers, even next to a count word', () => {
    expect(stripContactText('tickets: call 702 555 0142')).toContain('(contact removed)')
    expect(stripContactText('Call 0712 345 678')).toContain('(contact removed)')
    expect(stripContactText('ring 1 500 000 now')).toContain('(contact removed)')
  })
})
