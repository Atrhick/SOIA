import { describe, expect, it } from 'vitest'
import {
  addDaysToKey, assignNotice, canAssignTo, canBeAssigned, canEditTask, canManageTask, commentRecipients, compareTasks, creatorStillLinked, stillLinked,
  daysUntil, dueBucket, dueDateFromInput, dueFilterWhere, dueKey, dueLabel, formatDueDay, groupByDue, groupOf, historyLine, historyNamesActor,
  formatMoment, isOnMyList, latestOf, releaseFromBlocker, waitingAfterDoneBlockers, matchTasks, myListWhere, noticePathFor, pickTaskZone, projectLine, recentDoneSince, roleWord,
  sourceLabel, startMovesToDoing, statusChange, statusFor, tasksCsv, todayIn, unnamedLabel, waitingChange, weekOf,
} from './core'

const now = new Date('2026-12-08T15:00:00Z')

describe('status groups', () => {
  it('shows the four stored statuses as three', () => {
    expect(groupOf('TODO')).toBe('TODO')
    expect(groupOf('IN_PROGRESS')).toBe('DOING')
    expect(groupOf('IN_REVIEW')).toBe('DOING')
    expect(groupOf('COMPLETED')).toBe('DONE')
  })
  it('stores each group as one status', () => {
    expect(statusFor('TODO')).toBe('TODO')
    expect(statusFor('DOING')).toBe('IN_PROGRESS')
    expect(statusFor('DONE')).toBe('COMPLETED')
  })
  it('sets completedAt on Done and clears it when reopened', () => {
    expect(statusChange('TODO', 'DONE', now)).toEqual({ status: 'COMPLETED', completedAt: now })
    expect(statusChange('COMPLETED', 'TODO', now)).toEqual({ status: 'TODO', completedAt: null })
    expect(statusChange('TODO', 'DOING', now)).toEqual({ status: 'IN_PROGRESS', completedAt: null })
  })
  it('changes nothing when the group is the same (IN_REVIEW stays IN_REVIEW)', () => {
    expect(statusChange('IN_REVIEW', 'DOING', now)).toBeNull()
    expect(statusChange('TODO', 'TODO', now)).toBeNull()
  })
  it('starting a timer moves only To do tasks to Doing', () => {
    expect(startMovesToDoing('TODO')).toBe(true)
    expect(startMovesToDoing('IN_PROGRESS')).toBe(false)
    expect(startMovesToDoing('IN_REVIEW')).toBe(false)
    expect(startMovesToDoing('COMPLETED')).toBe(false)
  })
})

describe('waiting on someone', () => {
  const off = { waitingOn: null, waitingSince: null }
  it('turning it on records when', () => {
    expect(waitingChange(off, true, '  Head Office  ', now)).toEqual({ waitingOn: 'Head Office', waitingSince: now })
  })
  it('editing the note keeps the original start', () => {
    const since = new Date('2026-12-03T10:00:00Z')
    expect(waitingChange({ waitingOn: 'A', waitingSince: since }, true, 'B', now)).toEqual({ waitingOn: 'B', waitingSince: since })
  })
  it('turning it off clears both', () => {
    expect(waitingChange({ waitingOn: 'A', waitingSince: now }, false, 'A', now)).toEqual(off)
  })
})

describe('who may change a task', () => {
  const task = { assigneeId: 'u1', createdById: 'admin1' }
  it('the assignee and the creator (while still linked) may', () => {
    expect(canEditTask(task, { id: 'u1', isAdmin: false }, true)).toBe(true)
    expect(canEditTask(task, { id: 'admin1', isAdmin: false }, true)).toBe(true)
  })
  it('the creator may not once no longer linked; the assignee still may', () => {
    expect(canEditTask(task, { id: 'admin1', isAdmin: false }, false)).toBe(false)
    expect(canEditTask(task, { id: 'u1', isAdmin: false }, false)).toBe(true)
  })
  it('nobody else may, unless an admin', () => {
    expect(canEditTask(task, { id: 'u2', isAdmin: false }, true)).toBe(false)
    expect(canEditTask(task, { id: 'u2', isAdmin: true }, false)).toBe(true)
  })
})

describe('my list', () => {
  it('holds tasks assigned to me and my own unassigned ones', () => {
    expect(isOnMyList({ assigneeId: 'u1', createdById: 'a' }, 'u1')).toBe(true)
    expect(isOnMyList({ assigneeId: null, createdById: 'u1' }, 'u1')).toBe(true)
  })
  it('does not hold tasks I assigned to someone else', () => {
    expect(isOnMyList({ assigneeId: 'u2', createdById: 'u1' }, 'u1')).toBe(false)
  })
  it('the Prisma filter says the same', () => {
    expect(myListWhere('u1')).toEqual({ OR: [{ assigneeId: 'u1' }, { assigneeId: null, createdById: 'u1' }] })
  })
  it('names who set a task once, by name, no role word', () => {
    expect(sourceLabel({ assigneeId: 'u1', createdById: 'u1' }, 'u1', { name: 'Me', role: 'COACH' })).toBe('Added by you')
    expect(sourceLabel({ assigneeId: 'u1', createdById: 'a' }, 'u1', { name: 'Jane Doe', role: 'ADMIN' })).toBe('From Jane Doe')
    expect(sourceLabel({ assigneeId: 'u1', createdById: 'c' }, 'u1', { name: 'Sharon Smith', role: 'COACH' })).toBe('From Sharon Smith')
    expect(sourceLabel({ assigneeId: 'u1', createdById: 'x' }, 'u1', { name: 'sam', role: 'VOLUNTEER' })).toBe('From sam')
    expect(sourceLabel({ assigneeId: 'u1', createdById: 'gone' }, 'u1', null)).toBe('From someone no longer on the team')
    expect(roleWord('SUB_ADMIN')).toBe('Admin')
  })
})

describe('who can be given tasks', () => {
  it('coaches and ambassadors, by main or extra role', () => {
    expect(canBeAssigned({ role: 'COACH' })).toBe(true)
    expect(canBeAssigned({ role: 'AMBASSADOR', extraRoles: [] })).toBe(true)
    expect(canBeAssigned({ role: 'ADMIN', extraRoles: ['COACH'] })).toBe(true)
    expect(canBeAssigned({ role: 'ADMIN', extraRoles: [] })).toBe(false)
    expect(canBeAssigned({ role: 'VOLUNTEER' })).toBe(false)
    expect(canBeAssigned({ role: 'PARENT', extraRoles: null })).toBe(false)
  })
  it('a notice opens the task on the right list', () => {
    expect(noticePathFor({ role: 'ADMIN', extraRoles: ['COACH', 'AMBASSADOR'] }, 'assignee', 't1')).toBe('/coach/tasks?task=t1')
    expect(noticePathFor({ role: 'AMBASSADOR' }, 'assignee', 't1')).toBe('/ambassador/tasks?task=t1')
    expect(noticePathFor({ role: 'ADMIN' }, 'assigner', 't1')).toBe('/admin/tasks?task=t1')
    expect(noticePathFor({ role: 'ADMIN' }, 'assignee', 't1')).toBe('/admin/my-tasks?task=t1')
    expect(noticePathFor({ role: 'COACH' }, 'assigner', 't1')).toBe('/coach/tasks?task=t1')
  })
})

describe('due dates', () => {
  it('reads date inputs as calendar days', () => {
    expect(dueDateFromInput('2026-12-10')?.toISOString()).toBe('2026-12-10T00:00:00.000Z')
    expect(dueDateFromInput('')).toBeNull()
    expect(dueDateFromInput('2026-02-30')).toBeNull()
    expect(dueDateFromInput('12/10/2026')).toBeNull()
    expect(dueKey(new Date('2026-12-10T00:00:00Z'))).toBe('2026-12-10')
    expect(dueKey(null)).toBeNull()
  })
  it('formats like the mock-ups', () => {
    expect(formatDueDay('2026-12-10')).toBe('Thu 10 Dec')
  })
  it('counts whole days', () => {
    expect(daysUntil('2026-12-10', '2026-12-08')).toBe(2)
    expect(daysUntil('2026-12-07', '2026-12-08')).toBe(-1)
  })
  it('says Overdue for past days, in words', () => {
    const l = dueLabel('2026-12-07T00:00:00.000Z', '2026-12-08')
    expect(l).toMatchObject({ kind: 'overdue', flag: 'Overdue', text: 'Overdue: Mon 7 Dec' })
  })
  it('says Due soon from today up to two days ahead', () => {
    expect(dueLabel('2026-12-08T00:00:00.000Z', '2026-12-08').flag).toBe('Due soon')
    expect(dueLabel('2026-12-10T00:00:00.000Z', '2026-12-08')).toMatchObject({ kind: 'soon', text: 'Due soon: Thu 10 Dec' })
    expect(dueLabel('2026-12-11T00:00:00.000Z', '2026-12-08')).toMatchObject({ kind: 'later', flag: null, text: 'Due Fri 11 Dec' })
  })
  it('never warns on a Done task or a missing date', () => {
    expect(dueLabel('2026-12-01T00:00:00.000Z', '2026-12-08', true)).toMatchObject({ kind: 'done', flag: null })
    expect(dueLabel(null, '2026-12-08')).toMatchObject({ kind: 'none', text: 'No due date' })
  })
})

describe('text and sorting', () => {
  it('joins project and program', () => {
    expect(projectLine('Outreach', 'Leadership Development')).toBe('Outreach · Leadership Development')
    expect(projectLine(null, 'Business Management')).toBe('Business Management')
    expect(projectLine(null, null)).toBe('No project')
  })
  it('matches every word typed against title, project and program', () => {
    const tasks = [
      { title: 'Call back the three people', projectName: 'Outreach', programName: null },
      { title: 'Prepare week 3 session notes', projectName: 'Program delivery', programName: 'Business Management' },
    ]
    expect(matchTasks(tasks, '')).toHaveLength(2)
    expect(matchTasks(tasks, 'call')).toEqual([tasks[0]])
    expect(matchTasks(tasks, 'notes business')).toEqual([tasks[1]])
    expect(matchTasks(tasks, 'outreach notes')).toEqual([])
  })
  it('puts the soonest due first and undated last', () => {
    const a = { dueDate: '2026-12-10T00:00:00.000Z', createdAt: '2026-12-01' }
    const b = { dueDate: '2026-12-15T00:00:00.000Z', createdAt: '2026-12-02' }
    const c = { dueDate: null, createdAt: '2026-12-03' }
    expect([c, b, a].sort(compareTasks)).toEqual([a, b, c])
  })
})

// ============================================
// A1: who may give a task to whom
// ============================================

describe('who may assign to whom (A1)', () => {
  const admin = { id: 'a1', isAdmin: true, coachProfileId: null }
  const coach = { id: 'c1', isAdmin: false, coachProfileId: 'cp1' }
  const amb = { id: 'm1', isAdmin: false, coachProfileId: null }
  const myAmb = { id: 'u1', role: 'AMBASSADOR', status: 'ACTIVE', ambassadorCoachId: 'cp1' }
  const otherAmb = { id: 'u2', role: 'AMBASSADOR', status: 'ACTIVE', ambassadorCoachId: 'cp2' }
  const otherCoach = { id: 'u3', role: 'COACH', status: 'ACTIVE', ambassadorCoachId: null }
  const volunteer = { id: 'u4', role: 'VOLUNTEER', status: 'ACTIVE', ambassadorCoachId: null }
  const inactive = { ...myAmb, id: 'u5', status: 'INACTIVE' }

  it('admins: anyone active holding COACH or AMBASSADOR', () => {
    expect(canAssignTo(admin, myAmb)).toBe(true)
    expect(canAssignTo(admin, otherAmb)).toBe(true)
    expect(canAssignTo(admin, otherCoach)).toBe(true)
    expect(canAssignTo(admin, { ...volunteer, extraRoles: ['COACH'] })).toBe(true)
    expect(canAssignTo(admin, volunteer)).toBe(false)
    expect(canAssignTo(admin, inactive)).toBe(false)
  })
  it('coaches: only their own ambassadors, or themselves', () => {
    expect(canAssignTo(coach, myAmb)).toBe(true)
    expect(canAssignTo(coach, { id: 'c1', role: 'COACH', status: 'ACTIVE', ambassadorCoachId: null })).toBe(true)
    expect(canAssignTo(coach, otherAmb)).toBe(false)
    expect(canAssignTo(coach, otherCoach)).toBe(false)
    expect(canAssignTo(coach, volunteer)).toBe(false)
    expect(canAssignTo(coach, inactive)).toBe(false)
  })
  it('an ambassador profile under the coach that is not an ambassador login is refused', () => {
    expect(canAssignTo(coach, { id: 'u6', role: 'COACH', status: 'ACTIVE', ambassadorCoachId: 'cp1' })).toBe(false)
  })
  it('everyone else: only themselves', () => {
    expect(canAssignTo(amb, { id: 'm1', role: 'AMBASSADOR', status: 'ACTIVE', ambassadorCoachId: 'cp1' })).toBe(true)
    expect(canAssignTo(amb, myAmb)).toBe(false)
    expect(canAssignTo(amb, otherCoach)).toBe(false)
  })
})

describe('managing a task', () => {
  it('the person who set it or an admin re-assigns, archives and changes details; the assignee does not', () => {
    const t = { assigneeId: 'u1', createdById: 'c1' }
    expect(canManageTask(t, { id: 'c1', isAdmin: false }, true)).toBe(true)
    expect(canManageTask(t, { id: 'a1', isAdmin: true }, false)).toBe(true)
    expect(canManageTask(t, { id: 'u1', isAdmin: false }, true)).toBe(false)
    expect(canManageTask({ assigneeId: 'u1', createdById: 'u1' }, { id: 'u1', isAdmin: false }, true)).toBe(true)
  })
  it('the person who set it loses manage rights once no longer linked', () => {
    expect(canManageTask({ assigneeId: 'u1', createdById: 'c1' }, { id: 'c1', isAdmin: false }, false)).toBe(false)
  })
})

describe('comments (A3)', () => {
  it('the assigner hears from the assignee and the reverse, never the author', () => {
    const t = { assigneeId: 'u1', createdById: 'c1' }
    const c1 = new Set(['c1'])
    expect(commentRecipients(t, 'u1', c1)).toEqual(['c1'])
    expect(commentRecipients(t, 'c1', c1)).toEqual(['u1'])
    expect(commentRecipients(t, 'admin', c1)).toEqual(['u1', 'c1'])
    expect(commentRecipients({ assigneeId: 'u1', createdById: 'u1' }, 'u1', new Set(['u1']))).toEqual([])
    expect(commentRecipients({ assigneeId: null, createdById: 'u1' }, 'a', new Set(['u1']))).toEqual(['u1'])
  })
  it("a creator no longer linked hears nothing (the minor's own comment never reaches them)", () => {
    const t = { assigneeId: 'minor', createdById: 'adult' }
    expect(commentRecipients(t, 'minor', new Set())).toEqual([])
    expect(commentRecipients(t, 'admin', new Set())).toEqual(['minor'])
  })
  it('the person who assigned it hears too (while linked), once, and the author never', () => {
    const t = { assigneeId: 'minor', createdById: 'adult', assignedById: 'admin' }
    // An admin moved an adult's task to a minor: the admin is linked, the adult is not.
    expect(commentRecipients(t, 'minor', new Set(['admin']))).toEqual(['admin'])
    expect(commentRecipients(t, 'admin', new Set(['admin']))).toEqual(['minor'])
    // Creator and assigner the same person: one notice.
    expect(commentRecipients({ assigneeId: 'amb', createdById: 'coach', assignedById: 'coach' }, 'amb', new Set(['coach']))).toEqual(['coach'])
  })
})

describe('the assigner (safeguarding, same rule as the creator)', () => {
  const target = (id: string, coachId: string | null) => ({ id, role: 'AMBASSADOR', extraRoles: [], status: 'ACTIVE', ambassadorCoachId: coachId })
  it('an admin who moved the task stays linked; the adult creator does not', () => {
    const t = { assigneeId: 'mia', createdById: 'avery', assignedById: 'adm' }
    expect(stillLinked(t, { id: 'adm', isAdmin: true, coachProfileId: null }, target('mia', 'cp1'))).toBe(true)
    expect(stillLinked(t, { id: 'avery', isAdmin: false, coachProfileId: null }, target('mia', 'cp1'))).toBe(false)
  })
  it("a coach who assigned stays linked only while it's their ambassador", () => {
    const t = { assigneeId: 'mia', createdById: 'adm', assignedById: 'coach' }
    const coach = { id: 'coach', isAdmin: false, coachProfileId: 'cp1' }
    expect(stillLinked(t, coach, target('mia', 'cp1'))).toBe(true)
    expect(stillLinked(t, coach, target('mia', 'cp2'))).toBe(false)
  })
  it('the assigner may see and manage only while linked; "From" names the assigner', () => {
    const t = { assigneeId: 'mia', createdById: 'avery', assignedById: 'adm' }
    expect(canEditTask(t, { id: 'adm', isAdmin: false }, true)).toBe(true)
    expect(canEditTask(t, { id: 'adm', isAdmin: false }, false)).toBe(false)
    expect(canManageTask(t, { id: 'adm', isAdmin: false }, false)).toBe(false)
    expect(sourceLabel(t, 'mia', { name: '', role: 'ADMIN' })).toBe('From Admin team')
    expect(sourceLabel({ assigneeId: 'mia', createdById: 'avery' }, 'mia', { name: 'Avery Amb', role: 'AMBASSADOR' })).toBe('From Avery Amb')
    expect(sourceLabel({ assigneeId: 'adm', createdById: 'x', assignedById: 'adm' }, 'adm', null)).toBe('Added by you')
  })
})

describe('creatorStillLinked (safeguarding)', () => {
  const target = (id: string, role: string, coachId: string | null = null) => ({ id, role, extraRoles: [], status: 'ACTIVE', ambassadorCoachId: coachId })
  const ambCreator = { id: 'avery', isAdmin: false, coachProfileId: null }
  const coachCreator = { id: 'coach', isAdmin: false, coachProfileId: 'cp1' }
  it("own tasks always count: no assignee, or assigned to the creator", () => {
    expect(creatorStillLinked({ assigneeId: null, createdById: 'avery' }, null, null)).toBe(true)
    expect(creatorStillLinked({ assigneeId: 'avery', createdById: 'avery' }, null, null)).toBe(true)
  })
  it("an ambassador's own task moved by an admin to a minor: the creator is out", () => {
    expect(creatorStillLinked({ assigneeId: 'mia', createdById: 'avery' }, ambCreator, target('mia', 'AMBASSADOR', 'cp1'))).toBe(false)
  })
  it("a coach's task moved to another coach's ambassador: the coach is out", () => {
    expect(creatorStillLinked({ assigneeId: 'olly', createdById: 'coach' }, coachCreator, target('olly', 'AMBASSADOR', 'cp2'))).toBe(false)
  })
  it("the coach's own ambassador: the coach stays in; it ends as soon as the ambassador moves coach", () => {
    expect(creatorStillLinked({ assigneeId: 'mia', createdById: 'coach' }, coachCreator, target('mia', 'AMBASSADOR', 'cp1'))).toBe(true)
    expect(creatorStillLinked({ assigneeId: 'mia', createdById: 'coach' }, coachCreator, target('mia', 'AMBASSADOR', 'cp9'))).toBe(false)
  })
  it('an admin creator stays in for any active coach or ambassador; a removed creator or assignee is out', () => {
    expect(creatorStillLinked({ assigneeId: 'mia', createdById: 'adm' }, { id: 'adm', isAdmin: true, coachProfileId: null }, target('mia', 'AMBASSADOR', 'cp1'))).toBe(true)
    expect(creatorStillLinked({ assigneeId: 'mia', createdById: 'adm' }, null, target('mia', 'AMBASSADOR'))).toBe(false)
    expect(creatorStillLinked({ assigneeId: 'mia', createdById: 'coach' }, coachCreator, null)).toBe(false)
  })
})

describe('assignment notices', () => {
  it('one task: the title and due day', () => {
    expect(assignNotice({ titles: ['Call Sam'], from: 'Jane Doe', dueKey: '2026-12-10' })).toEqual({
      title: 'New task from Jane Doe',
      message: 'Call Sam. Due Thu 10 Dec.',
    })
  })
  it('several tasks: summed up', () => {
    const n = assignNotice({ titles: ['A', 'B', 'C', 'D', 'E'], from: 'Coach Casey' })
    expect(n.title).toBe('5 tasks from Coach Casey')
    expect(n.message).toBe('A; B; C; and 2 more.')
  })
})

// ============================================
// D1: dates and time zones
// ============================================

describe('time zone and today (D1)', () => {
  it('uses the stored zone, then the browser, then America/Chicago', () => {
    expect(pickTaskZone('Africa/Nairobi', 'Pacific/Honolulu')).toBe('Africa/Nairobi')
    expect(pickTaskZone(null, 'Pacific/Honolulu')).toBe('Pacific/Honolulu')
    expect(pickTaskZone(undefined, 'Not/AZone')).toBe('America/Chicago')
    expect(pickTaskZone()).toBe('America/Chicago')
  })
  it('today depends on the viewer\'s zone', () => {
    const at = new Date('2026-12-09T03:30:00Z') // 9:30pm Dec 8 in Chicago, 6:30am Dec 9 in Nairobi
    expect(todayIn('America/Chicago', at)).toBe('2026-12-08')
    expect(todayIn('Africa/Nairobi', at)).toBe('2026-12-09')
    expect(todayIn('Pacific/Honolulu', at)).toBe('2026-12-08')
  })
  it('a due date is a whole day, whatever the zone', () => {
    const due = '2026-12-08T00:00:00.000Z'
    expect(dueBucket(due, todayIn('America/Chicago', new Date('2026-12-09T03:30:00Z')))).toBe('today')
    expect(dueBucket(due, todayIn('Africa/Nairobi', new Date('2026-12-09T03:30:00Z')))).toBe('overdue')
  })
  it('weeks run Sunday to Saturday', () => {
    expect(weekOf('2026-12-08')).toEqual({ start: '2026-12-06', end: '2026-12-12' }) // a Tuesday
    expect(weekOf('2026-12-06')).toEqual({ start: '2026-12-06', end: '2026-12-12' }) // Sunday
    expect(weekOf('2026-12-12')).toEqual({ start: '2026-12-06', end: '2026-12-12' }) // Saturday
    expect(weekOf('2027-01-01')).toEqual({ start: '2026-12-27', end: '2027-01-02' })
    expect(addDaysToKey('2026-12-31', 1)).toBe('2027-01-01')
  })
})

describe('grouping (T2)', () => {
  it('Overdue / Today / Upcoming / No date, empty headings left out', () => {
    const t = (id: string, dueDate: string | null) => ({ id, dueDate })
    const groups = groupByDue([t('a', null), t('b', '2026-12-10T00:00:00.000Z'), t('c', '2026-12-01T00:00:00.000Z'), t('d', '2026-12-08T00:00:00.000Z')], '2026-12-08')
    expect(groups.map((g) => [g.label, g.tasks.map((x) => x.id)])).toEqual([
      ['Overdue', ['c']],
      ['Today', ['d']],
      ['Upcoming', ['b']],
      ['No date', ['a']],
    ])
    expect(groupByDue([t('a', null)], '2026-12-08').map((g) => g.bucket)).toEqual(['none'])
  })
  it('Done shows the last 7 days', () => {
    expect(recentDoneSince(new Date('2026-12-08T12:00:00Z')).toISOString()).toBe('2026-12-01T12:00:00.000Z')
  })
})

describe('admin due filter (M1)', () => {
  it('builds whole-day ranges', () => {
    expect(dueFilterWhere('none', '2026-12-08')).toEqual({ dueDate: null })
    expect(dueFilterWhere('today', '2026-12-08')).toEqual({ dueDate: new Date('2026-12-08T00:00:00.000Z') })
    expect(dueFilterWhere('week', '2026-12-08')).toEqual({
      dueDate: { gte: new Date('2026-12-06T00:00:00.000Z'), lte: new Date('2026-12-12T00:00:00.000Z') },
    })
    expect(dueFilterWhere('overdue', '2026-12-08')).toEqual({ dueDate: { lt: new Date('2026-12-08T00:00:00.000Z') }, status: { not: 'COMPLETED' } })
  })
})

describe('last update and history', () => {
  it('takes the latest moment', () => {
    expect(latestOf(null, '2026-12-01T00:00:00Z', new Date('2026-12-03T00:00:00Z'), undefined)).toBe('2026-12-03T00:00:00.000Z')
    expect(latestOf(null, undefined)).toBeNull()
  })
  it('turns audit rows into plain lines', () => {
    const names = new Map([['u1', 'Avery'], ['u2', 'Casey']])
    expect(historyLine('TASK_REASSIGNED', JSON.stringify({ from: 'u1', to: 'u2' }), names)).toBe('Re-assigned it from Avery to Casey')
    expect(historyLine('TASK_STATUS', JSON.stringify({ from: 'TODO', to: 'COMPLETED' }), names)).toBe('Moved it from To do to Done')
    expect(historyLine('TASK_ARCHIVED', null, names)).toBe('Archived the task')
    expect(historyLine('TASK_DUE', JSON.stringify({ to: '2026-12-10' }), names)).toBe('Set the due date to Thu 10 Dec')
    expect(historyLine('TASK_DUE', JSON.stringify({ to: null }), names)).toBe('Removed the due date')
    expect(historyLine('SOMETHING_ELSE', 'not json', names)).toBeNull()
  })
})

describe('CSV (M4)', () => {
  it('uses the shared csvCell: quoted, formulas defused (= + - @ tab CR), BOM, CRLF', () => {
    expect(tasksCsv([['a', 'b "c"'], ['=SUM(A1)', null], ['\tx', '\ry']])).toBe(
      '\uFEFF"a","b ""c"""\r\n"\'=SUM(A1)",""\r\n"\'\tx","\'\ry"\r\n'
    )
  })
})

describe('never an email prefix as a name', () => {
  it('says "Admin team" for an admin with no profile name', () => {
    expect(unnamedLabel('ADMIN')).toBe('Admin team')
    expect(sourceLabel({ assigneeId: 'u1', createdById: 'a' }, 'u1', { name: '', role: 'ADMIN' })).toBe('From Admin team')
    expect(sourceLabel({ assigneeId: 'u1', createdById: 'x' }, 'u1', { name: '', role: 'VOLUNTEER' })).toBe('From Team member')
  })
})

describe('the app date style (Tue 13 Apr)', () => {
  it('formats due days with the weekday, day and month, no comma', () => {
    expect(formatDueDay('2027-04-13')).toBe('Tue 13 Apr')
    expect(formatDueDay('2026-12-09')).toBe('Wed 9 Dec')
  })
  it('formats moments the same way, with a 12-hour clock', () => {
    const local = new Date(2026, 11, 9, 21, 5).toISOString()
    expect(formatMoment(local)).toBe('Wed 9 Dec, 9:05 pm')
    expect(formatMoment(new Date(2026, 11, 9, 0, 30).toISOString())).toBe('Wed 9 Dec, 12:30 am')
  })
})

describe('a blocker that is done releases the tasks waiting on it', () => {
  const since = new Date('2026-12-01T00:00:00Z')
  const onTask = { waitingOn: 'Sign the venue contract', waitingSince: since, waitingOnTaskId: 'b1', waitingOnUserId: null }
  it('clears the link and the waiting flag when the task waited only on that task', () => {
    expect(releaseFromBlocker(onTask)).toEqual({ waitingOnTaskId: null, waitingOn: null, waitingSince: null })
  })
  it('keeps the flag when the task also waits on a person', () => {
    expect(releaseFromBlocker({ waitingOnUserId: 'u9' })).toEqual({ waitingOnTaskId: null })
  })
  it('reads old rows as not waiting once the blocker is done, and leaves open blockers alone', () => {
    expect(waitingAfterDoneBlockers(onTask, new Set(['b1']))).toEqual({ waitingOn: null, waitingSince: null, waitingOnTaskId: null, waitingOnUserId: null })
    expect(waitingAfterDoneBlockers(onTask, new Set(['other']))).toBe(onTask)
  })
  it('writes a history line naming the task and who did it, or neither when withheld', () => {
    const names = new Map<string, string>()
    const released = (d: Record<string, unknown>) => JSON.stringify({ waiting: false, released: true, ...d })
    expect(historyLine('TASK_WAITING', released({ blockerTitle: 'Sign the venue contract' }), names, 'Avery Ambassador')).toBe(
      'No longer waiting: "Sign the venue contract" was done by Avery Ambassador'
    )
    expect(historyLine('TASK_WAITING', released({ blockerTitle: 'Sign the venue contract' }), names)).toBe(
      'No longer waiting: "Sign the venue contract" is done'
    )
    // Under-18 viewer, blocker on another team: no title and no adult's name.
    expect(historyLine('TASK_WAITING', released({ blockerTitle: null, hideActor: true }), names, 'Sam Adult')).toBe(
      'No longer waiting: what it was waiting on is done'
    )
    expect(historyLine('TASK_WAITING', released({ blockerTitle: 'Secret', hideActor: true }), names, 'Sam Adult')).toBe(
      'No longer waiting: "Secret" is done'
    )
  })
  it('a released line is shown without the actor in front; other lines keep it', () => {
    expect(historyNamesActor('TASK_WAITING', JSON.stringify({ waiting: false, released: true }))).toBe(false)
    expect(historyNamesActor('TASK_WAITING', JSON.stringify({ waiting: true, note: 'x' }))).toBe(true)
    expect(historyNamesActor('TASK_STATUS', null)).toBe(true)
  })
})

describe('plan tasks name their team', () => {
  it('"<event> · <team>" on My tasks', () => {
    expect(projectLine('Leadership Summit 2027', null, 'Venue & logistics')).toBe('Leadership Summit 2027 · Venue & logistics')
    expect(projectLine('Outreach', 'Leadership Development')).toBe('Outreach · Leadership Development')
  })
})
