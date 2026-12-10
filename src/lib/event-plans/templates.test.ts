import { describe, expect, it } from 'vitest'
import { PHASES, phaseOf } from './dates'
import { FIXED_KINDS, PLAN_KINDS, PLAN_TEMPLATES, templateCounts } from './templates'

describe('templates', () => {
  it('has the expected counts', () => {
    expect(templateCounts('CONFERENCE')).toEqual({ teams: 7, tasks: 112, milestones: 14 })
    expect(templateCounts('MEETING')).toEqual({ teams: 1, tasks: 10, milestones: 3 })
    expect(templateCounts('BLANK')).toEqual({ teams: 0, tasks: 0, milestones: 2 })
  })

  it('matches the conference tasks per phase (46 / 34 / 14 / 8 / 4 / 3 / 3)', () => {
    const counts = new Map(PHASES.map((p) => [p.key, 0]))
    for (const team of PLAN_TEMPLATES.CONFERENCE.teams) for (const task of team.tasks) counts.set(phaseOf(task.offset), (counts.get(phaseOf(task.offset)) ?? 0) + 1)
    expect(PHASES.map((p) => counts.get(p.key))).toEqual([46, 34, 14, 8, 4, 3, 3])
  })

  it('lists tasks earliest first within each team, with unique keys and titles', () => {
    for (const kind of PLAN_KINDS) {
      const keys = new Set<string>()
      for (const team of PLAN_TEMPLATES[kind].teams) {
        expect(keys.has(team.key)).toBe(false)
        keys.add(team.key)
        const offsets = team.tasks.map((t) => t.offset)
        expect(offsets).toEqual([...offsets].sort((a, b) => a - b))
        expect(new Set(team.tasks.map((t) => t.title)).size).toBe(team.tasks.length)
        expect(team.owns.trim()).not.toBe('')
        expect(team.doesntOwn.trim()).not.toBe('')
      }
      for (const m of PLAN_TEMPLATES[kind].milestones) {
        if (m.teamKey !== null) expect(keys.has(m.teamKey)).toBe(true)
      }
    }
  })

  it('has the 14 conference milestones with the fixed kinds at -2, -1, 0, +2', () => {
    const ms = PLAN_TEMPLATES.CONFERENCE.milestones
    expect(ms.map((m) => m.name)).toEqual([
      'Venue contract signed', 'Save-the-date sent', 'Budget approved', 'Sponsor packages sent', 'Volunteer roles posted',
      'Speakers confirmed', 'Early-bird closes', 'Agenda published', 'Run of show final draft', 'Volunteer briefing',
      'Run of show locked', 'Final team briefing', 'Event day', 'Debrief',
    ])
    const fixed = Object.fromEntries(ms.filter((m) => m.fixedKind).map((m) => [m.fixedKind, m.offset]))
    expect(fixed).toEqual({ RUN_OF_SHOW_LOCK: -2, FINAL_BRIEFING: -1, EVENT_DAY: 0, DEBRIEF: 2 })
    for (const k of FIXED_KINDS) expect(fixed[k]).toBeDefined()
    expect(ms.every((m) => m.teamKey !== null)).toBe(true)
    const offs = ms.map((m) => m.offset)
    expect(offs).toEqual([...offs].sort((a, b) => a - b))
  })

  it('words every task so the adult team lead can own it (no "your school", "your friends")', () => {
    for (const kind of PLAN_KINDS) {
      for (const team of PLAN_TEMPLATES[kind].teams) {
        for (const task of team.tasks) expect(task.title).not.toMatch(/(?<![\w-])(your|you|my)(?![\w-])/i)
      }
    }
  })

  it('marks Venue, Sponsors and Budget adults only', () => {
    const adults = PLAN_TEMPLATES.CONFERENCE.teams.filter((t) => t.adultsOnly).map((t) => t.key)
    expect(adults.sort()).toEqual(['budget', 'sponsors', 'venue'])
  })

  it('has fixed Event day and Debrief on Blank and Event day on Meeting', () => {
    expect(PLAN_TEMPLATES.BLANK.milestones.map((m) => m.fixedKind)).toEqual(['EVENT_DAY', 'DEBRIEF'])
    expect(PLAN_TEMPLATES.MEETING.milestones.map((m) => m.name)).toEqual(['Agenda sent', 'Event day', 'Notes shared'])
  })
})

import { suggestedTasksFor, templateTeamFor } from './templates'

describe('template suggestions', () => {
  it('matches a team by name or key, in the plan template first, then any template', () => {
    expect(templateTeamFor('CONFERENCE', 'Venue & logistics')?.key).toBe('venue')
    expect(templateTeamFor('CONFERENCE', 'venue and logistics')?.key).toBe('venue')
    expect(templateTeamFor('BLANK', 'Meeting')?.key).toBe('meeting')
    expect(templateTeamFor('CONFERENCE', 'Program')?.key).toBe('program')
    expect(templateTeamFor('CONFERENCE', 'Photo booth')).toBeNull()
  })
  it('lists template tasks not yet on the team, earliest first', () => {
    const all = suggestedTasksFor('MEETING', 'Meeting', [])
    expect(all.length).toBe(10)
    const rest = suggestedTasksFor('MEETING', 'Meeting', ['send the invitations', 'Draft  the agenda'])
    expect(rest.map((t) => t.title)).not.toContain('Send the invitations')
    expect(rest.map((t) => t.title)).not.toContain('Draft the agenda')
    expect(rest.length).toBe(8)
    expect(rest[0].offset).toBeLessThanOrEqual(rest[1].offset)
    expect(suggestedTasksFor('CONFERENCE', 'Photo booth', [])).toEqual([])
  })
})

import { datedTemplatePicks } from './templates'

describe('template suggestion dates (already past)', () => {
  const picks = [
    { title: 'Long gone', offset: -150 },
    { title: 'Yesterday', offset: -11 },
    { title: 'Today', offset: -10 },
    { title: 'Tomorrow', offset: -9 },
    { title: 'Event day', offset: 0 },
  ]
  // Event day Sat 19 Dec 2026; today (plan zone) Wed 9 Dec 2026 = offset -10.
  const eventDay = '2026-12-19'
  const today = '2026-12-09'

  it('marks suggestions dated before today as past and keeps the real dates by default', () => {
    const r = datedTemplatePicks(picks, eventDay, today)
    expect(r.map((p) => [p.title, p.past, p.dueKey, p.offset])).toEqual([
      ['Long gone', true, '2026-07-22', -150],
      ['Yesterday', true, '2026-12-08', -11],
      ['Today', false, '2026-12-09', -10],
      ['Tomorrow', false, '2026-12-10', -9],
      ['Event day', false, '2026-12-19', 0],
    ])
  })

  it('moves only the past ones to today (offset to match) when starting past ones from today', () => {
    const r = datedTemplatePicks(picks, eventDay, today, true)
    expect(r.map((p) => [p.title, p.past, p.dueKey, p.offset])).toEqual([
      ['Long gone', true, '2026-12-09', -10],
      ['Yesterday', true, '2026-12-09', -10],
      ['Today', false, '2026-12-09', -10],
      ['Tomorrow', false, '2026-12-10', -9],
      ['Event day', false, '2026-12-19', 0],
    ])
  })

  it('handles month and year boundaries and an event already over', () => {
    const r = datedTemplatePicks([{ title: 'x', offset: -3 }, { title: 'y', offset: 2 }], '2027-01-02', '2026-12-31', true)
    expect(r.map((p) => [p.dueKey, p.past])).toEqual([
      ['2026-12-31', true],
      ['2027-01-04', false],
    ])
    const over = datedTemplatePicks([{ title: 'after', offset: 1 }], '2026-12-01', '2026-12-09', true)
    expect(over[0]).toEqual({ title: 'after', offset: 8, dueKey: '2026-12-09', past: true })
  })
})
