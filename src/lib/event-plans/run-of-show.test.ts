import { describe, expect, it } from 'vitest'
import {
  canAddWhatIf, canEditRunOfShow, canEditWhatIf, canLockRunOfShow, canPrintRowsFor, canSeeMinorConsent, isSensitiveWhatIf, changeSummary, changedNote, compareRows, dayRange, dayRangeLabel, rosTime, rosTimeRange, editMarks, endTime, isLocked,
  NEW_IN_VERSION, fullNameIn, isNewInVersion, lockDay, lockProblem, namedIn, namesASpeaker, newRowMarks, parsePrintView, rowStatus, rowsForView, sortRows, summaryText, swapPlan,
} from './run-of-show'

const EVENT = '2027-04-24'

describe('lock day and is-locked', () => {
  it('locks 2 days before the event', () => {
    expect(lockDay(EVENT)).toBe('2027-04-22')
    expect(lockDay('2027-03-01')).toBe('2027-02-27')
  })
  it('is a draft until the lock day, then locked', () => {
    expect(isLocked({ lockedAt: null, eventDay: EVENT, today: '2027-04-21' })).toBe(false)
    expect(isLocked({ lockedAt: null, eventDay: EVENT, today: '2027-04-22' })).toBe(true)
    expect(isLocked({ lockedAt: null, eventDay: EVENT, today: '2027-04-30' })).toBe(true)
  })
  it('is locked at once when someone pressed Lock now', () => {
    expect(isLocked({ lockedAt: '2026-12-09T10:00:00Z', eventDay: EVENT, today: '2026-12-09' })).toBe(true)
    expect(isLocked({ lockedAt: new Date(), eventDay: EVENT, today: '2026-12-09' })).toBe(true)
  })
})

describe('who can edit', () => {
  it('before the lock: admin, event lead and team leads', () => {
    for (const role of ['ADMIN', 'EVENT_LEAD', 'TEAM_LEAD'] as const) {
      expect(canEditRunOfShow({ role, leadsATeam: role === 'TEAM_LEAD', locked: false })).toBe(true)
    }
    expect(canEditRunOfShow({ role: 'MEMBER', leadsATeam: false, locked: false })).toBe(false)
    expect(canEditRunOfShow({ role: 'SAFEGUARDING_LEAD', leadsATeam: false, locked: false })).toBe(false)
    expect(canEditRunOfShow({ role: 'MINOR', leadsATeam: false, locked: false })).toBe(false)
  })
  it('a safeguarding lead who also leads a team edits before the lock', () => {
    expect(canEditRunOfShow({ role: 'SAFEGUARDING_LEAD', leadsATeam: true, locked: false })).toBe(true)
    expect(canEditRunOfShow({ role: 'SAFEGUARDING_LEAD', leadsATeam: true, locked: true })).toBe(false)
  })
  it('after the lock: only admin and event lead', () => {
    expect(canEditRunOfShow({ role: 'ADMIN', leadsATeam: false, locked: true })).toBe(true)
    expect(canEditRunOfShow({ role: 'EVENT_LEAD', leadsATeam: false, locked: true })).toBe(true)
    expect(canEditRunOfShow({ role: 'TEAM_LEAD', leadsATeam: true, locked: true })).toBe(false)
    expect(canEditRunOfShow({ role: 'MEMBER', leadsATeam: false, locked: true })).toBe(false)
  })
  it('only admin and event lead lock or save a version', () => {
    expect(canLockRunOfShow('ADMIN')).toBe(true)
    expect(canLockRunOfShow('EVENT_LEAD')).toBe(true)
    expect(canLockRunOfShow('TEAM_LEAD')).toBe(false)
    expect(canLockRunOfShow('MINOR')).toBe(false)
  })
  it('refuses to lock while a row has no owner', () => {
    expect(lockProblem([{ ownerId: 'a' }, { ownerId: null }])).toMatch(/One row has nobody on point/)
    expect(lockProblem([{ ownerId: null }, { ownerId: null }])).toMatch(/^2 rows/)
    expect(lockProblem([{ ownerId: 'a' }])).toBeNull()
  })
})

describe('row status and the change summary', () => {
  it('needs owner beats changed; changed only in the open version', () => {
    expect(rowStatus({ ownerId: null, changedInVersion: 3 }, 3)).toBe('NEEDS_OWNER')
    expect(rowStatus({ ownerId: 'a', changedInVersion: 3 }, 3)).toBe('CHANGED')
    expect(rowStatus({ ownerId: 'a', changedInVersion: 2 }, 3)).toBe('READY')
    expect(rowStatus({ ownerId: 'a', changedInVersion: null }, 3)).toBe('READY')
    expect(rowStatus({ ownerId: 'a', changedInVersion: 1 }, 1)).toBe('READY')
  })
  it('counts the rows like the mock-up', () => {
    const rows = [
      ...Array.from({ length: 12 }, () => ({ ownerId: 'a', changedInVersion: null })),
      { ownerId: null, changedInVersion: null },
      { ownerId: 'a', changedInVersion: 3 },
      { ownerId: 'b', changedInVersion: 3 },
    ]
    const s = changeSummary(rows, 3)
    expect(s).toEqual({ ready: 12, needsOwner: 1, changed: 2, sinceVersion: 2 })
    expect(summaryText(s)).toBe('● Ready 12 · ▲ Needs owner 1 · ■ Changed 2 since version 2')
  })
  it('leaves out "changed" in version 1', () => {
    expect(summaryText(changeSummary([{ ownerId: 'a', changedInVersion: null }], 1))).toBe('● Ready 1 · ▲ Needs owner 0')
  })
  it('shows the earlier start of a moved row', () => {
    expect(changedNote({ changedInVersion: 3, previousStart: '09:30' }, 3)).toBe('Was 09:30 in version 2')
    expect(changedNote({ changedInVersion: 2, previousStart: '09:30' }, 3)).toBeNull()
    expect(changedNote({ changedInVersion: 3, previousStart: null }, 3)).toBeNull()
  })
  it('never says "Was …" for a row added in this version', () => {
    expect(changedNote({ changedInVersion: 3, previousStart: NEW_IN_VERSION }, 3)).toBeNull()
    // Older rows without the marker: added after the version was opened.
    const opened = new Date('2026-12-10T01:59:27Z')
    expect(changedNote({ changedInVersion: 3, previousStart: '09:30', createdAt: new Date('2026-12-10T02:15:43Z') }, 3, opened)).toBeNull()
    // ... but a row that existed before the version was opened keeps its note.
    expect(changedNote({ changedInVersion: 3, previousStart: '09:30', createdAt: new Date('2026-12-01T00:00:00Z') }, 3, opened)).toBe('Was 09:30 in version 2')
    // Unknown opening time: only the marker counts.
    expect(changedNote({ changedInVersion: 3, previousStart: '09:30', createdAt: new Date('2026-12-10T02:15:43Z') }, 3, null)).toBe('Was 09:30 in version 2')
  })
  it('a "new" marker from an earlier version is not new now', () => {
    expect(isNewInVersion({ changedInVersion: 3, previousStart: NEW_IN_VERSION }, 4)).toBe(false)
    expect(isNewInVersion({ changedInVersion: 3, previousStart: NEW_IN_VERSION }, 3)).toBe(true)
    expect(isNewInVersion({ changedInVersion: null, previousStart: null }, 1)).toBe(false)
  })
})

describe('edit marks', () => {
  const row = { startTime: '09:30', changedInVersion: null, previousStart: null }
  it('marks nothing before a version is saved', () => {
    expect(editMarks({ version: 1, row, newStart: '09:15' })).toEqual({ changedInVersion: null, previousStart: null })
    expect(newRowMarks(1)).toEqual({ changedInVersion: null, previousStart: null })
  })
  it('records the start from the saved version', () => {
    const first = editMarks({ version: 3, row, newStart: '09:15' })
    expect(first).toEqual({ changedInVersion: 3, previousStart: '09:30' })
    const second = editMarks({ version: 3, row: { startTime: '09:15', ...first }, newStart: '09:00' })
    expect(second).toEqual({ changedInVersion: 3, previousStart: '09:30' })
    const back = editMarks({ version: 3, row: { startTime: '09:00', ...second }, newStart: '09:30' })
    expect(back).toEqual({ changedInVersion: 3, previousStart: null })
  })
  it('a text-only edit is changed with no earlier start', () => {
    expect(editMarks({ version: 2, row, newStart: '09:30' })).toEqual({ changedInVersion: 2, previousStart: null })
  })
  it('a row added in this version is marked new, and stays new when it moves', () => {
    const added = newRowMarks(3)
    expect(added).toEqual({ changedInVersion: 3, previousStart: NEW_IN_VERSION })
    const moved = editMarks({ version: 3, row: { startTime: '09:30', ...added }, newStart: '10:00' })
    expect(moved).toEqual({ changedInVersion: 3, previousStart: NEW_IN_VERSION })
    expect(changedNote(moved, 3)).toBeNull()
    const movedAgain = editMarks({ version: 3, row: { startTime: '10:00', ...moved }, newStart: '09:30' })
    expect(changedNote(movedAgain, 3)).toBeNull()
  })
  it('an older row added in this version (no marker) is known by when the version opened', () => {
    const opened = new Date('2026-12-10T01:59:27Z')
    const legacy = { startTime: '09:30', changedInVersion: 3, previousStart: null, createdAt: new Date('2026-12-10T02:15:43Z') }
    const moved = editMarks({ version: 3, row: legacy, newStart: '10:00', versionOpenedAt: opened })
    expect(moved).toEqual({ changedInVersion: 3, previousStart: NEW_IN_VERSION })
    expect(changedNote(moved, 3, opened)).toBeNull()
    // A row from before the version opened still records its earlier start.
    const older = { ...legacy, changedInVersion: 2, createdAt: new Date('2026-11-01T00:00:00Z') }
    expect(editMarks({ version: 3, row: older, newStart: '10:00', versionOpenedAt: opened })).toEqual({ changedInVersion: 3, previousStart: '09:30' })
  })
  it('a new row carried into the next version records its start when it moves', () => {
    const fromV3 = { startTime: '09:30', changedInVersion: 3, previousStart: NEW_IN_VERSION }
    const moved = editMarks({ version: 4, row: fromV3, newStart: '10:00' })
    expect(moved).toEqual({ changedInVersion: 4, previousStart: '09:30' })
    expect(changedNote(moved, 4)).toBe('Was 09:30 in version 3')
  })
  it('an edit in a later version starts again from that version', () => {
    expect(editMarks({ version: 4, row: { startTime: '09:15', changedInVersion: 3, previousStart: '09:30' }, newStart: '10:00' })).toEqual({
      changedInVersion: 4,
      previousStart: '09:15',
    })
  })
})

describe('times and order', () => {
  it('end time from start + minutes', () => {
    expect(endTime('08:00', 90)).toEqual({ time: '09:30', nextDay: false })
    expect(endTime('16:00', 90)).toEqual({ time: '17:30', nextDay: false })
    expect(endTime('23:30', 60)).toEqual({ time: '00:30', nextDay: true })
  })
  it('sorts by day, then time, then manual order', () => {
    const rows = [
      { id: 'c', day: EVENT, startTime: '09:15', sortOrder: 0 },
      { id: 'a', day: '2027-04-23', startTime: '17:00', sortOrder: 5 },
      { id: 'b', day: EVENT, startTime: '07:00', sortOrder: 9 },
      { id: 'e', day: EVENT, startTime: '07:30', sortOrder: 2 },
      { id: 'd', day: EVENT, startTime: '07:30', sortOrder: 1 },
    ]
    expect(sortRows(rows).map((r) => r.id)).toEqual(['a', 'b', 'd', 'e', 'c'])
    expect(compareRows(rows[0], rows[0])).toBe(0)
  })
  it('gives the time range of the day', () => {
    const rows = [
      { day: EVENT, startTime: '07:00', minutes: 60 },
      { day: EVENT, startTime: '16:00', minutes: 90 },
      { day: '2027-04-23', startTime: '17:00', minutes: 60 },
    ]
    expect(dayRange(rows, EVENT)).toBe('07:00–17:30')
    expect(dayRange(rows, '2027-04-25')).toBeNull()
  })
  it('up/down swaps the two slots and keeps the gap', () => {
    const upper = { id: 'u', day: EVENT, startTime: '10:00', minutes: 15, sortOrder: 0 }
    const lower = { id: 'l', day: EVENT, startTime: '10:15', minutes: 75, sortOrder: 0 }
    expect(swapPlan(upper, lower)).toEqual({
      ok: true,
      updates: [
        { id: 'l', startTime: '10:00', sortOrder: 0 },
        { id: 'u', startTime: '11:15', sortOrder: 0 },
      ],
    })
    const gap = swapPlan({ ...upper, minutes: 10 }, lower) // 5 minutes free between them
    expect(gap.ok && gap.updates[1].startTime).toBe('11:20')
  })
  it('rows at the same time swap only their order; different days are refused', () => {
    const r = swapPlan(
      { id: 'u', day: EVENT, startTime: '10:00', minutes: 15, sortOrder: 1 },
      { id: 'l', day: EVENT, startTime: '10:00', minutes: 15, sortOrder: 2 }
    )
    expect(r).toEqual({ ok: true, updates: [{ id: 'l', startTime: '10:00', sortOrder: 1 }, { id: 'u', startTime: '10:00', sortOrder: 2 }] })
    expect(swapPlan({ id: 'u', day: '2027-04-23', startTime: '17:00', minutes: 60, sortOrder: 0 }, { id: 'l', day: EVENT, startTime: '07:00', minutes: 60, sortOrder: 0 }).ok).toBe(false)
  })
})

describe('print per role', () => {
  const rows = [
    { id: '1', ownerId: 'shirley', title: 'Welcome', support: 'All team leads', notes: null, audiences: [] as string[] },
    { id: '2', ownerId: 'ben', title: 'Check-in desk open', support: 'Tendai (with Ben), Sheila Sherman', notes: null, audiences: ['CHECK_IN'] },
    { id: '3', ownerId: 'lina', title: 'Keynote', support: 'Joseph Muchamaya (AV desk)', notes: null, audiences: ['SPEAKERS'] },
    { id: '4', ownerId: 'justin', title: 'Panel', support: 'Pervis Taylor (moderator)', notes: null, audiences: [] },
    { id: '5', ownerId: null, title: 'Sponsor fair', support: 'Valley Credit Union table', notes: null, audiences: [] },
    { id: '6', ownerId: 'justin', title: 'Breakouts', support: 'Room hosts', notes: 'Room 3: Daniella Munene leads by video.', audiences: [] },
    { id: '7', ownerId: 'justin', title: 'Lunch', support: 'Program team', notes: null, audiences: [] },
  ]
  const ctx = { speakerNames: ['Pervis Taylor', 'Daniella Munene'] }
  it('parses the view', () => {
    expect(parsePrintView(undefined)).toEqual({ kind: 'all' })
    expect(parsePrintView('speakers')).toEqual({ kind: 'speakers' })
    expect(parsePrintView(['check-in'])).toEqual({ kind: 'check-in' })
    expect(parsePrintView('ckabc123')).toEqual({ kind: 'person', userId: 'ckabc123' })
    expect(parsePrintView('<script>')).toEqual({ kind: 'all' })
  })
  it('filters speakers, check-in and my rows', () => {
    expect(rowsForView(rows, { kind: 'all' }, ctx)).toHaveLength(7)
    expect(rowsForView(rows, { kind: 'speakers' }, ctx).map((r) => r.id)).toEqual(['3', '4', '6'])
    expect(rowsForView(rows, { kind: 'check-in' }, ctx).map((r) => r.id)).toEqual(['2'])
    expect(rowsForView(rows, { kind: 'person', userId: 'sheila' }, { ...ctx, personName: 'Sheila Sherman' }).map((r) => r.id)).toEqual(['2'])
    expect(rowsForView(rows, { kind: 'person', userId: 'ben' }, { ...ctx, personName: 'Ben Carson' }).map((r) => r.id)).toEqual(['2'])
  })
  it('speakers copy: only ticked rows and rows naming a speaker, never every Program-team row', () => {
    // Rows 6 and 7 are owned by a Program-team member; only row 6 names a speaker.
    expect(rowsForView(rows, { kind: 'speakers' }, { speakerNames: [] }).map((r) => r.id)).toEqual(['3'])
    expect(namesASpeaker({ title: 'Panel', support: 'Pervis Taylor (moderator)' }, ['Pervis Taylor'])).toBe(true)
    expect(namesASpeaker({ title: 'Panel', support: 'Pervis (moderator)' }, ['Pervis Taylor'])).toBe(false)
    expect(fullNameIn('Ana Leeds speaks', 'Ana Lee')).toBe(false)
    expect(fullNameIn('anything', 'Al')).toBe(false)
  })
  it('matches a first name only as a whole word', () => {
    expect(namedIn('Mia (with Chris)', 'Chris Moore')).toBe(true)
    expect(namedIn('Christina', 'Chris Moore')).toBe(false)
    expect(namedIn(null, 'Chris Moore')).toBe(false)
  })
})

describe('under-18 consent status (who sees it)', () => {
  const base = { viewerId: 'v', safeguardingLeadId: 'sg', minorTeamLeadIds: ['casey'] }
  it('admin, event lead and safeguarding lead see it', () => {
    for (const role of ['ADMIN', 'EVENT_LEAD', 'SAFEGUARDING_LEAD'] as const) expect(canSeeMinorConsent({ ...base, role })).toBe(true)
  })
  it('the safeguarding lead sees it even when their plan role shows as something else', () => {
    expect(canSeeMinorConsent({ ...base, role: 'TEAM_LEAD', viewerId: 'sg' })).toBe(true)
  })
  it("the under-18's own team lead sees it; other team leads and members do not", () => {
    expect(canSeeMinorConsent({ ...base, role: 'TEAM_LEAD', viewerId: 'casey' })).toBe(true)
    expect(canSeeMinorConsent({ ...base, role: 'TEAM_LEAD', viewerId: 'other-lead' })).toBe(false)
    expect(canSeeMinorConsent({ ...base, role: 'MEMBER', viewerId: 'avery' })).toBe(false)
    expect(canSeeMinorConsent({ ...base, role: 'MEMBER', viewerId: 'avery', safeguardingLeadId: null })).toBe(false)
  })
  it('an under-18 never sees it', () => {
    expect(canSeeMinorConsent({ ...base, role: 'MINOR', viewerId: 'casey' })).toBe(false)
  })
})

describe('sensitive "If something goes wrong" entries', () => {
  const ctx = { safeguardingLeadId: 'sg', minorNames: ['Mia'] }
  const w = (situation: string, response = 'Call the venue.', deciderId = 'lead') => ({ situation, response, deciderId })
  it('decider is the safeguarding lead', () => {
    expect(isSensitiveWhatIf(w('Fire alarm', 'Leave by the nearest exit.', 'sg'), ctx)).toBe(true)
  })
  it('wording about under-18s', () => {
    for (const t of [
      "A child can't be found",
      'Kids arrive early',
      'A young person feels unwell',
      'Youth team lost',
      'An under-18 is not picked up',
      'Under 18s at the bar',
      'A minor is hurt',
      'Teenager leaves the venue',
      'Parent does not arrive',
      'Safeguarding concern raised',
    ]) {
      expect(isSensitiveWhatIf(w(t), ctx), t).toBe(true)
    }
    expect(isSensitiveWhatIf(w('Speaker late', 'If the child minder calls, tell the event lead.'), ctx)).toBe(true)
  })
  it('names an under-18 on the plan', () => {
    expect(isSensitiveWhatIf(w('Mia feels sick'), ctx)).toBe(true)
    expect(isSensitiveWhatIf(w('Miami flight delayed'), ctx)).toBe(false)
  })
  it('other entries are not sensitive', () => {
    expect(isSensitiveWhatIf(w('Projector fails', 'Use the spare laptop.'), ctx)).toBe(false)
    expect(isSensitiveWhatIf(w('Speaker runs late', 'Swap with the panel.'), { safeguardingLeadId: null })).toBe(false)
    expect(isSensitiveWhatIf(w('Kidnapping drill? no: Kidderminster venue closes'), ctx)).toBe(false)
  })
})

describe('who edits "If something goes wrong" entries', () => {
  const base = { viewerId: 'v', safeguardingLeadId: 'sg', leadsATeam: false, locked: false }
  it('sensitive: admin, event lead and safeguarding lead only', () => {
    expect(canEditWhatIf({ ...base, role: 'ADMIN', sensitive: true })).toBe(true)
    expect(canEditWhatIf({ ...base, role: 'EVENT_LEAD', sensitive: true })).toBe(true)
    expect(canEditWhatIf({ ...base, role: 'SAFEGUARDING_LEAD', viewerId: 'sg', sensitive: true })).toBe(true)
    expect(canEditWhatIf({ ...base, role: 'TEAM_LEAD', leadsATeam: true, sensitive: true })).toBe(false)
    expect(canEditWhatIf({ ...base, role: 'MEMBER', sensitive: true })).toBe(false)
    expect(canEditWhatIf({ ...base, role: 'MINOR', sensitive: true })).toBe(false)
  })
  it('sensitive after the lock: only admin and event lead', () => {
    expect(canEditWhatIf({ ...base, locked: true, role: 'SAFEGUARDING_LEAD', viewerId: 'sg', sensitive: true })).toBe(false)
    expect(canEditWhatIf({ ...base, locked: true, role: 'EVENT_LEAD', sensitive: true })).toBe(true)
  })
  it('not sensitive: the run of show rule (team leads before the lock)', () => {
    expect(canEditWhatIf({ ...base, role: 'TEAM_LEAD', leadsATeam: true, sensitive: false })).toBe(true)
    expect(canEditWhatIf({ ...base, role: 'TEAM_LEAD', leadsATeam: true, locked: true, sensitive: false })).toBe(false)
    expect(canEditWhatIf({ ...base, role: 'MEMBER', sensitive: false })).toBe(false)
  })
  it('adding: editors, plus the safeguarding lead before the lock', () => {
    expect(canAddWhatIf({ ...base, role: 'TEAM_LEAD', leadsATeam: true })).toBe(true)
    expect(canAddWhatIf({ ...base, role: 'SAFEGUARDING_LEAD', viewerId: 'sg' })).toBe(true)
    expect(canAddWhatIf({ ...base, role: 'SAFEGUARDING_LEAD', viewerId: 'sg', locked: true })).toBe(false)
    expect(canAddWhatIf({ ...base, role: 'MEMBER' })).toBe(false)
    expect(canAddWhatIf({ ...base, role: 'MINOR' })).toBe(false)
  })
})

describe('printing rows for a person', () => {
  it('anyone prints their own rows', () => {
    expect(canPrintRowsFor({ role: 'MEMBER', viewerId: 'a', targetId: 'a', leadsATeam: false })).toBe(true)
    expect(canPrintRowsFor({ role: 'SAFEGUARDING_LEAD', viewerId: 'a', targetId: 'a', leadsATeam: false })).toBe(true)
  })
  it("another adult's rows: admin, event lead and team leads", () => {
    expect(canPrintRowsFor({ role: 'ADMIN', viewerId: 'a', targetId: 'b', leadsATeam: false })).toBe(true)
    expect(canPrintRowsFor({ role: 'EVENT_LEAD', viewerId: 'a', targetId: 'b', leadsATeam: false })).toBe(true)
    expect(canPrintRowsFor({ role: 'TEAM_LEAD', viewerId: 'a', targetId: 'b', leadsATeam: true })).toBe(true)
    expect(canPrintRowsFor({ role: 'SAFEGUARDING_LEAD', viewerId: 'a', targetId: 'b', leadsATeam: true })).toBe(true)
  })
  it('members and a safeguarding lead who leads no team cannot', () => {
    expect(canPrintRowsFor({ role: 'MEMBER', viewerId: 'a', targetId: 'b', leadsATeam: false })).toBe(false)
    expect(canPrintRowsFor({ role: 'SAFEGUARDING_LEAD', viewerId: 'a', targetId: 'b', leadsATeam: false })).toBe(false)
    expect(canPrintRowsFor({ role: 'MINOR', viewerId: 'a', targetId: 'a', leadsATeam: false })).toBe(false)
  })
})

// A14 (QA round 4): run-of-show times read like the rest of the app, "8:30 am CT", the zone once per range.
describe('run-of-show time words', () => {
  const zone = 'America/Chicago'
  it('a start: "8 am CT", keeping minutes that are not :00', () => {
    expect(rosTime('08:00', zone, '2027-03-01')).toBe('8 am CT')
    expect(rosTime('08:30', zone, '2027-03-01')).toBe('8:30 am CT')
    expect(rosTime('18:00', zone, '2027-03-01')).toBe('6 pm CT')
  })
  it('a range shows the zone once: "8 am – 2 pm CT"', () => {
    expect(rosTimeRange('08:00', '14:00', zone, '2027-03-01')).toBe('8\u00a0am – 2\u00a0pm\u00a0CT')
    expect(rosTimeRange('08:30', '09:15', zone, '2027-03-01')).toBe('8:30 – 9:15\u00a0am\u00a0CT')
    expect(rosTimeRange('23:00', '00:30', zone, '2027-03-01')).toBe('11\u00a0pm – 12:30\u00a0am\u00a0CT')
  })
  it('the day range: earliest start to latest end on that day', () => {
    const rows = [
      { day: '2027-03-01', startTime: '08:00', minutes: 60 },
      { day: '2027-03-01', startTime: '13:00', minutes: 60 },
      { day: '2027-02-28', startTime: '18:00', minutes: 120 },
    ]
    expect(dayRangeLabel(rows, '2027-03-01', zone)).toBe('8\u00a0am – 2\u00a0pm\u00a0CT')
    expect(dayRangeLabel(rows, '2027-03-05', zone)).toBeNull()
    expect(dayRangeLabel(rows, '2027-03-01', 'Europe/London')).toBe('8\u00a0am – 2\u00a0pm\u00a0GMT')
  })
  it('the "changed" note uses the same words', () => {
    expect(changedNote({ changedInVersion: 3, previousStart: '09:30' }, 3, null, (t) => rosTime(t, zone, '2027-03-01'))).toBe(
      'Was 9:30 am CT in version 2'
    )
  })
})
