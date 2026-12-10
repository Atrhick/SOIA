import { describe, expect, it } from 'vitest'
import {
  NAME_MARK, SavedTemplateDataSchema, SavedTemplateReportSchema, buildTemplateFromPlan, canSaveTemplate, countsOf, defaultTemplateName,
  parseSavedTemplateData, planRowsFromSaved, savedToPlanTemplate, scrubNames, teamKeyFor, templateToSetup, withLastTime,
  leftOutAsArchived, makeScrubber, type ScrubPerson, type TemplateSourcePlan,
} from './saved-templates'
import { PLAN_TEMPLATES, suggestedTasksFor } from './templates'

// A finished sample plan: event day Sat 24 Apr 2027. Every person, guest and contact has a name, an email
// and a phone, and they are sprinkled through the texts that get copied.
const PEOPLE = {
  lead: { id: 'user_eventlead_01', name: 'Grace Okafor', email: 'grace.okafor@example.com', phone: '+1 (312) 555-0142' },
  sg: { id: 'user_sglead_02', name: 'Thandiwe Mokoena', email: 'thandi@example.org', phone: '312.555.0199' },
  ben: { id: 'user_ben_03', name: 'Ben Carson', email: 'ben.carson@example.com', phone: '773 555 0123' },
  lina: { id: 'user_lina_04', name: 'Lina Haddad', email: 'lina@example.com', phone: '+44 20 7946 0958' },
  mia: { id: 'user_mia_05', name: 'Mia Johnson', email: 'mia.j@example.com', phone: '6085550111' },
}
const GUEST = { name: 'Jordan Price', email: 'jordan.parent@example.net', phone: '(415) 555-0188' }
const PARENT = { name: 'Rosalind Price', email: 'rprice@example.net', phone: '415-555-0177' }
const CONTACT = { name: 'Dr. Kwame Mensah', email: 'kwame@speakers.example', phone: '+233 24 555 0100', organization: 'Acme Catering' }

const people: ScrubPerson[] = [
  ...Object.values(PEOPLE).map((p) => ({ name: p.name, email: p.email, phone: p.phone })),
  GUEST,
  PARENT,
  { name: CONTACT.name, email: CONTACT.email, phone: CONTACT.phone },
  { name: CONTACT.organization },
]

function samplePlan(over: Partial<TemplateSourcePlan> = {}): TemplateSourcePlan {
  return {
    kind: 'CONFERENCE',
    eventDay: '2027-04-24',
    eventLeadId: PEOPLE.lead.id,
    safeguardingLeadId: PEOPLE.sg.id,
    teams: [
      { id: 'team_prog', name: 'Program & speakers', owns: 'Agenda, speakers', doesntOwn: 'Rooms (ask Lina)', adultsOnly: false, handlesGuests: false, leadId: PEOPLE.lina.id, sortOrder: 0 },
      { id: 'team_reg', name: 'Registration', owns: 'Sign-ups and check-in', doesntOwn: null, adultsOnly: false, handlesGuests: true, leadId: PEOPLE.ben.id, sortOrder: 1 },
      { id: 'team_bud', name: 'Budget', owns: 'Money', doesntOwn: null, adultsOnly: true, handlesGuests: false, leadId: PEOPLE.lead.id, sortOrder: 2 },
    ],
    tasks: [
      { id: 't1', title: 'Invite the keynote speaker', description: 'Ask Dr. Kwame Mensah first (kwame@speakers.example, +233 24 555 0100).', teamId: 'team_prog', dueOffsetDays: -138, dueDay: '2026-11-07', archived: false },
      { id: 't2', title: 'Print badges', description: 'Ben has the template. Call Ben on 773 555 0123.', teamId: 'team_reg', dueOffsetDays: -7, dueDay: '2027-04-17', archived: false },
      { id: 't3', title: 'Old idea', description: null, teamId: 'team_reg', dueOffsetDays: -30, dueDay: '2027-03-25', archived: true },
      { id: 't4', title: 'Agree the budget with Grace', description: 'See https://docs.example.com/budget', teamId: 'team_bud', dueOffsetDays: null, dueDay: '2027-01-24', archived: false },
      { id: 't5', title: 'A task with no team', description: null, teamId: null, dueOffsetDays: -3, dueDay: '2027-04-21', archived: false },
    ],
    milestones: [
      { name: 'Run of show locked', dueOffsetDays: -2, dueDay: '2027-04-22', teamId: null, fixedKind: 'RUN_OF_SHOW_LOCK' },
      { name: 'Speakers confirmed', dueOffsetDays: -100, dueDay: '2027-01-14', teamId: 'team_prog', fixedKind: null },
    ],
    runOfShow: [
      { day: '2027-04-24', startTime: '08:30', minutes: 60, title: 'Doors open, Ben at the desk', place: 'Main hall', notes: 'Mia helps with lanyards', audiences: ['CHECK_IN'], ownerId: PEOPLE.ben.id, sortOrder: 1, archived: false },
      { day: '2027-04-23', startTime: '17:00', minutes: 90, title: 'Set-up', place: null, notes: null, audiences: [], ownerId: PEOPLE.mia.id, sortOrder: 1, archived: false },
      { day: '2027-04-24', startTime: '12:00', minutes: 30, title: 'Cut row', place: null, notes: null, audiences: [], ownerId: null, sortOrder: 2, archived: true },
    ],
    whatIfs: [
      { situation: 'A child is not picked up', response: 'Call Thandiwe Mokoena on 312.555.0199', deciderId: PEOPLE.sg.id, sortOrder: 1 },
      { situation: 'Keynote is late', response: 'Lina swaps the sessions', deciderId: PEOPLE.lina.id, sortOrder: 2 },
      { situation: 'Fire alarm', response: 'Everyone out, Grace counts heads', deciderId: PEOPLE.lead.id, sortOrder: 3 },
      { situation: 'Someone not leading a team decides', response: 'x', deciderId: PEOPLE.mia.id, sortOrder: 4 },
    ],
    budgetLines: [
      { kind: 'COST', name: 'Venue hire', teamId: 'team_bud', isContingency: false, plannedCents: 1_200_000, contactId: null, sortOrder: 1, archived: false },
      { kind: 'COST', name: 'Contingency', teamId: 'team_bud', isContingency: true, plannedCents: 150_000, contactId: null, sortOrder: 2, archived: false },
      { kind: 'INCOME', name: 'Acme Catering sponsorship', teamId: null, isContingency: false, plannedCents: 500_000, contactId: 'contact_1', sortOrder: 3, archived: false },
      { kind: 'COST', name: 'Archived line', teamId: null, isContingency: false, plannedCents: 1, contactId: null, sortOrder: 4, archived: true },
    ],
    lessons: [
      { text: 'Print 10% more badges than Ben thinks', kind: 'TASK_NOTE', teamId: 'team_reg', taskTitle: 'print badges', offsetDays: null, includeInTemplate: true, taskId: null, sortOrder: 1 },
      { text: 'Ask the keynote earlier', kind: 'TASK_NOTE', teamId: null, taskTitle: 'Invite the keynote speaker', offsetDays: null, includeInTemplate: true, taskId: null, sortOrder: 2 },
      { text: 'Not ticked, about Mia', kind: 'TASK_NOTE', teamId: null, taskTitle: 'Print badges', offsetDays: null, includeInTemplate: false, taskId: null, sortOrder: 3 },
      { text: 'Call everyone who asked to join within a week', kind: 'NEW_TASK', teamId: 'team_reg', taskTitle: null, offsetDays: 7, includeInTemplate: true, taskId: null, sortOrder: 4 },
      { text: 'Already a task', kind: 'NEW_TASK', teamId: 'team_reg', taskTitle: null, offsetDays: 2, includeInTemplate: true, taskId: 't2', sortOrder: 5 },
      { text: 'Book the venue a year ahead', kind: 'DECISION', teamId: null, taskTitle: null, offsetDays: null, includeInTemplate: true, taskId: null, sortOrder: 6 },
    ],
    goals: [
      { id: 'g1', measure: 'Registered', goal: '150', result: '146', note: 'Jordan Price signed up twice', auto: 'REGISTERED' },
      { id: 'g2', measure: 'Speakers', goal: '6', result: '6', note: null, auto: null },
    ],
    people,
    ...over,
  }
}

const allNameParts = [...Object.values(PEOPLE).map((p) => p.name), GUEST.name, PARENT.name, 'Kwame Mensah', CONTACT.organization].flatMap((n) => [n, ...n.split(' ')])

describe('scrubNames', () => {
  it('replaces full names, then first and last names, whole words only, any case', () => {
    expect(scrubNames('Ask Ben Carson, then ben again; BEN-led.', people)).toBe(`Ask ${NAME_MARK}, then ${NAME_MARK} again; ${NAME_MARK}-led.`)
    expect(scrubNames("Ben's crew", people)).toBe(`${NAME_MARK}'s crew`)
    expect(scrubNames('Benchmarks and Linage', people)).toBe('Benchmarks and Linage')
  })
  it('removes an email or phone as a whole (never "[name].[name]@...")', () => {
    const out = scrubNames('Write to ben.carson@example.com or ring +1 (312) 555-0142.', people)
    expect(out).not.toMatch(/@|555|carson/i)
    expect(out).toContain('(contact removed)')
  })
  it('removes links', () => {
    expect(scrubNames('See https://docs.example.com/x or www.example.org/a.', people)).toBe('See (link removed) or (link removed)')
  })
  it('collapses first + last matched apart into one marker', () => {
    expect(scrubNames('Grace  Okafor said', [{ name: 'Grace Okafor' }])).toBe(`${NAME_MARK} said`)
  })
  it('copes with names holding regex characters and accents', () => {
    expect(scrubNames('Thanks to José (and Zoë)', [{ name: 'José Ruiz' }, { name: 'Zoë A.' }])).toBe(`Thanks to ${NAME_MARK} (and ${NAME_MARK})`)
  })
  it('leaves text alone with no people', () => {
    expect(scrubNames('Plain text', [])).toBe('Plain text')
    expect(scrubNames(null, people)).toBe('')
  })
})

describe('buildTemplateFromPlan: nothing personal survives', () => {
  for (const opts of [
    { keepAmounts: false, attachReport: false },
    { keepAmounts: true, attachReport: true },
  ]) {
    it(`no name, email, phone or user id anywhere (${JSON.stringify(opts)})`, () => {
      const built = buildTemplateFromPlan(samplePlan(), opts)
      const json = JSON.stringify({ data: built.data, report: built.report })
      for (const part of allNameParts) expect(json.toLowerCase()).not.toContain(part.toLowerCase())
      for (const p of [...Object.values(PEOPLE), GUEST, PARENT, CONTACT]) {
        expect(json).not.toContain(p.email)
        expect(json).not.toContain(p.phone)
        expect(json.replace(/\D/g, '')).not.toContain(p.phone.replace(/\D/g, '').slice(-7))
      }
      for (const p of Object.values(PEOPLE)) expect(json).not.toContain(p.id)
      for (const id of ['team_prog', 'team_reg', 'team_bud', 'contact_1', 't1', 't2']) expect(json).not.toContain(`"${id}"`)
      expect(json).not.toContain('@')
      expect(json).not.toContain('https://')
      expect(json).not.toMatch(/2027-0\d-\d\d|2026-1\d-\d\d/) // no dates, only offsets
    })
  }

  it('never copies run-of-show owners or support, only the team on point', () => {
    const { data } = buildTemplateFromPlan(samplePlan(), { keepAmounts: false, attachReport: false })
    expect(data.runOfShow.map((r) => Object.keys(r).sort())).toEqual(
      data.runOfShow.map(() => ['audiences', 'dayOffset', 'minutes', 'notes', 'ownerTeamKey', 'place', 'startTime', 'title'])
    )
  })
})

describe('buildTemplateFromPlan: what is copied', () => {
  const built = buildTemplateFromPlan(samplePlan(), { keepAmounts: false, attachReport: false })
  const { data } = built
  const team = (name: string) => data.teams.find((t) => t.name === name)!

  it('teams keep owns, adultsOnly and handlesGuests, each with a unique key', () => {
    expect(data.teams.map((t) => t.key)).toEqual(['program-and-speakers', 'registration', 'budget'])
    expect(team('Registration').handlesGuests).toBe(true)
    expect(team('Budget').adultsOnly).toBe(true)
    expect(team('Program & speakers').doesntOwn).toBe(`Rooms (ask ${NAME_MARK})`)
  })

  it('keeps offsets (from the date when the offset is missing); drops archived and team-less tasks', () => {
    expect(team('Program & speakers').tasks.map((t) => [t.title, t.offset])).toEqual([['Invite the keynote speaker', -138]])
    expect(team('Budget').tasks.map((t) => [t.title, t.offset])).toEqual([[`Agree the budget with ${NAME_MARK}`, -90]])
    expect(data.teams.flatMap((t) => t.tasks).map((t) => t.title)).not.toContain('Old idea')
    expect(data.teams.flatMap((t) => t.tasks).map((t) => t.title)).not.toContain('A task with no team')
  })

  it('attaches ticked TASK_NOTE lessons to the right task by title, scrubbed; unticked ones are left out', () => {
    const badges = team('Registration').tasks.find((t) => t.title === 'Print badges')!
    expect(badges.note).toBe(`Print 10% more badges than ${NAME_MARK} thinks`)
    expect(team('Program & speakers').tasks[0].note).toBe('Ask the keynote earlier')
    expect(JSON.stringify(data)).not.toContain('Not ticked')
  })

  it('adds ticked NEW_TASK lessons as tasks on their team, unless already made into a kept task', () => {
    const titles = team('Registration').tasks.map((t) => [t.title, t.offset])
    expect(titles).toContainEqual(['Call everyone who asked to join within a week', 7])
    expect(titles.map((t) => t[0])).not.toContain('Already a task')
    expect(built.lessonsUsed).toBe(3)
  })

  it('maps the decider and the person on point to team keys or parts, never people', () => {
    expect(data.whatIfs.map((w) => [w.decider, w.deciderTeamKey])).toEqual([
      ['SAFEGUARDING_LEAD', null],
      ['TEAM_LEAD', 'program-and-speakers'],
      ['EVENT_LEAD', null],
      ['EVENT_LEAD', null],
    ])
    expect(data.runOfShow.map((r) => [r.dayOffset, r.startTime, r.ownerTeamKey])).toEqual([
      [-1, '17:00', null],
      [0, '08:30', 'registration'],
    ])
  })

  it('milestones keep offset, team key and fixed kind', () => {
    expect(data.milestones).toEqual([
      { name: 'Speakers confirmed', offset: -100, teamKey: 'program-and-speakers' },
      { name: 'Run of show locked', offset: -2, teamKey: null, fixedKind: 'RUN_OF_SHOW_LOCK' },
    ])
  })

  it('budget: no cents unless ticked; contact-linked and archived lines are dropped', () => {
    expect(data.budgetLines).toEqual([
      { kind: 'COST', name: 'Venue hire', teamKey: 'budget', isContingency: false, plannedCents: null },
      { kind: 'COST', name: 'Contingency', teamKey: 'budget', isContingency: true, plannedCents: null },
    ])
    const kept = buildTemplateFromPlan(samplePlan(), { keepAmounts: true, attachReport: false }).data
    expect(kept.budgetLines.map((l) => l.plannedCents)).toEqual([1_200_000, 150_000])
  })

  it('report only when ticked, with goals and lessons scrubbed', () => {
    expect(built.report).toBeNull()
    const r = buildTemplateFromPlan(samplePlan(), { keepAmounts: false, attachReport: true }).report!
    expect(r.goals[0].note).toBe(`${NAME_MARK} signed up twice`)
    expect(r.lessons).toContain('Book the venue a year ahead')
    expect(SavedTemplateReportSchema.safeParse(r).success).toBe(true)
  })

  it('counts match the data', () => {
    expect(built.counts).toEqual({ teams: 3, tasks: 4, milestones: 2, rosRows: 2, whatIfs: 4, budgetLines: 2 })
    expect(countsOf(data)).toEqual(built.counts)
  })
})

describe('SavedTemplateDataSchema', () => {
  it('round-trips the built data through JSON', () => {
    const { data } = buildTemplateFromPlan(samplePlan(), { keepAmounts: true, attachReport: true })
    const again = parseSavedTemplateData(JSON.parse(JSON.stringify(data)))
    expect(again).toEqual(data)
  })
  it('refuses other versions and bad shapes', () => {
    const { data } = buildTemplateFromPlan(samplePlan(), { keepAmounts: false, attachReport: false })
    expect(parseSavedTemplateData({ ...data, v: 2 })).toBeNull()
    expect(parseSavedTemplateData({ ...data, runOfShow: [{ ...data.runOfShow[0], startTime: '25:00' }] })).toBeNull()
    expect(parseSavedTemplateData(null)).toBeNull()
    expect(SavedTemplateDataSchema.safeParse({ v: 1, kind: 'BLANK', teams: [], milestones: [], runOfShow: [], whatIfs: [], budgetLines: [] }).success).toBe(true)
  })
  it('long texts are cut so a saved template always passes', () => {
    const long = 'x'.repeat(20_000)
    const plan = samplePlan({ tasks: [{ id: 'tl', title: long, description: long, teamId: 'team_reg', dueOffsetDays: -1, dueDay: null, archived: false }] })
    expect(parseSavedTemplateData(buildTemplateFromPlan(plan, { keepAmounts: false, attachReport: false }).data)).not.toBeNull()
  })
})

describe('using a saved template', () => {
  const { data } = buildTemplateFromPlan(samplePlan(), { keepAmounts: false, attachReport: false })

  it('templateToSetup gives the same counts as the saved counts', () => {
    const c = countsOf(data)
    const opt = templateToSetup({ id: 'tpl1', name: 'Conference plan', fromEventName: 'Summit', fromEventDay: '2027-04-24', savedOn: '2027-05-01', data })
    expect([opt.teamCount, opt.taskCount, opt.milestoneCount]).toEqual([c.teams, c.tasks, c.milestones])
    expect(opt.teams.reduce((n, t) => n + t.tasks, 0)).toBe(c.tasks)
    expect(opt.teams.flatMap((t) => t.offsets)).toHaveLength(c.tasks)
    expect(opt.extras).toEqual({ rosRows: 2, whatIfs: 4, budgetLines: 2, amountsKept: false })
  })

  it('task descriptions carry "Last time: ..."', () => {
    expect(withLastTime('Do it.', 'Start earlier')).toBe('Do it.\n\nLast time: Start earlier')
    expect(withLastTime(null, 'Start earlier')).toBe('Last time: Start earlier')
    expect(withLastTime('Do it.', null)).toBe('Do it.')
    const tpl = savedToPlanTemplate(data)
    const badges = tpl.teams.find((t) => t.key === 'registration')!.tasks.find((t) => t.title === 'Print badges')!
    expect(badges.description).toMatch(/Last time: Print 10% more badges/)
    expect(tpl.milestones).toEqual(data.milestones)
  })

  it('run of show, what-ifs and budget lines get the new plan people and days', () => {
    const rows = planRowsFromSaved(data, {
      eventDay: '2028-03-10',
      leadByKey: new Map([['registration', 'newBen'], ['budget', 'newLead']]), // Program left out
      eventLeadId: 'newLead',
      safeguardingLeadId: null,
    })
    expect(rows.runOfShow.map((r) => [r.day, r.ownerId])).toEqual([['2028-03-09', null], ['2028-03-10', 'newBen']])
    // No safeguarding lead set -> the event lead; a left-out team's lead -> the event lead.
    expect(rows.whatIfs.map((w) => w.deciderId)).toEqual(['newLead', 'newLead', 'newLead', 'newLead'])
    expect(rows.budgetLines.map((l) => [l.name, l.teamKey, l.plannedCents])).toEqual([['Venue hire', 'budget', 0], ['Contingency', 'budget', 0]])

    const withSg = planRowsFromSaved(data, { eventDay: '2028-03-10', leadByKey: new Map([['program-and-speakers', 'newLina']]), eventLeadId: 'newLead', safeguardingLeadId: 'newSg' })
    expect(withSg.whatIfs.map((w) => w.deciderId)).toEqual(['newSg', 'newLina', 'newLead', 'newLead'])
    expect(withSg.budgetLines.map((l) => l.teamKey)).toEqual([null, null])
  })
})

describe('small rules', () => {
  it('team keys are unique slugs of at most 40 characters', () => {
    const taken = new Set<string>()
    expect(teamKeyFor('Venue & logistics', taken)).toBe('venue-and-logistics')
    expect(teamKeyFor('Venue & logistics', taken)).toBe('venue-and-logistics-2')
    expect(teamKeyFor(`${NAME_MARK}'s crew`, taken)).toBe('team-s-crew')
    expect(teamKeyFor('!!!', taken)).toBe('team')
    expect(teamKeyFor('a'.repeat(80), taken).length).toBeLessThanOrEqual(40)
  })
  it('default name and who may save', () => {
    expect(defaultTemplateName('Leadership Summit 2026')).toBe('Leadership Summit 2026 plan')
    expect(defaultTemplateName('x'.repeat(300)).length).toBeLessThanOrEqual(120)
    const base = { isAdmin: true, today: '2027-04-25', eventDay: '2027-04-24', archived: false }
    expect(canSaveTemplate(base)).toBe(true)
    expect(canSaveTemplate({ ...base, today: '2027-04-24' })).toBe(false)
    expect(canSaveTemplate({ ...base, today: '2027-04-01', archived: true })).toBe(true)
    expect(canSaveTemplate({ ...base, isAdmin: false })).toBe(false)
    expect(canSaveTemplate({ ...base, isImpersonating: true })).toBe(false)
  })
})

describe('scrubNames: ordinary words in names are left alone (QA S2/M1)', () => {
  // Names as they really come out of a plan: parent and pickup names, contacts' organizations, names that are words.
  const awkward: ScrubPerson[] = [
    { name: 'Parent of Harper' },
    { name: 'Grace Will' },
    { name: 'May Ellis' },
    { name: 'Bank of Kigali' },
    { name: 'Mom of Theo' },
    { name: 'Guardian of the Okafor twins' },
    { name: 'Coach Team' },
    { name: 'Venue Hotel' },
    { name: 'Al Bo' },
  ]
  // The sample run of show (scripts/seed-event-plan-ros.ts); the built-in templates have no run of show of their own.
  const ROS_TITLES = [
    'Final team briefing and walkthrough', 'Team arrives, set-up', 'Check-in desk open (doors 08:30)', 'Morning volunteer briefing', 'Welcome',
    'Keynote: Lead where you live', 'Break', 'Breakouts (one round, 3 rooms)', 'Lunch', 'Panel: Leading in your neighborhood', 'Youth showcase',
    'Sponsor and community fair', 'Close and thank-yous', 'Guests leave, under-18 sign-out', 'Pack up',
  ]
  const allTitles = Object.values(PLAN_TEMPLATES).flatMap((tpl) => [
    ...tpl.teams.flatMap((team) => [team.name, team.owns, team.doesntOwn, ...team.tasks.map((x) => x.title)]),
    ...tpl.milestones.map((m) => m.name),
  ])

  it('no built-in task, milestone or team text, and no sample run-of-show title, changes', () => {
    const scrub = makeScrubber(awkward)
    const changed = [...allTitles, ...ROS_TITLES].filter((t) => scrub(t) !== t)
    expect(changed).toEqual([])
    expect(scrub('Draft the run of show')).toBe('Draft the run of show')
    expect(scrub('Prepare the parent consent form')).toBe('Prepare the parent consent form')
    expect(scrub('Send 1 reminder to them, it will help')).toBe('Send 1 reminder to them, it will help')
  })

  it('still removes real names: full names always, single parts of 3+ letters that are not ordinary words', () => {
    const scrub = makeScrubber(awkward)
    expect(scrub('Harper needs a lift')).toBe(`${NAME_MARK} needs a lift`)
    expect(scrub('Call Parent of Harper first')).toBe(`Call ${NAME_MARK} first`)
    expect(scrub('Grace Will brings the float; Grace counts it')).toBe(`${NAME_MARK} brings the float; ${NAME_MARK} counts it`)
    expect(scrub('May Ellis and Ellis again; we may start late')).toBe(`${NAME_MARK} and ${NAME_MARK} again; we may start late`)
    expect(scrub('Invoice Bank of Kigali, then Kigali office')).toBe(`Invoice ${NAME_MARK}, then ${NAME_MARK} office`)
    expect(scrub('Ask Al Bo; ask Al')).toBe(`Ask ${NAME_MARK}; ask Al`) // full name always; 2-letter parts alone stay
    expect(scrubNames('Ask Dr. Kwame Mensah', [{ name: 'Dr. Kwame Mensah' }])).toBe(`Ask ${NAME_MARK}`)
  })

  it('a plan made from a saved template no longer offers its own tasks again as missing ("Add from template")', () => {
    const conf = PLAN_TEMPLATES.CONFERENCE
    const teams = conf.teams.map((team, i) => ({
      id: `team_${team.key}`, name: team.name, owns: team.owns, doesntOwn: team.doesntOwn, adultsOnly: team.adultsOnly,
      handlesGuests: !!team.handlesGuests, leadId: PEOPLE.lead.id, sortOrder: i,
    }))
    const tasks = conf.teams.flatMap((team) =>
      team.tasks.map((x, j) => ({ id: `${team.key}_${j}`, title: x.title, description: null, teamId: `team_${team.key}`, dueOffsetDays: x.offset, dueDay: null, archived: false }))
    )
    const plan = samplePlan({ teams, tasks, lessons: [], people: [...people, ...awkward] })
    const { data } = buildTemplateFromPlan(plan, { keepAmounts: false, attachReport: false })
    const fromSaved = savedToPlanTemplate(data)
    for (const team of fromSaved.teams) {
      expect(suggestedTasksFor('CONFERENCE', team.name, team.tasks.map((x) => x.title))).toEqual([])
    }
    expect(fromSaved.teams.flatMap((t) => t.tasks.map((x) => x.title))).toContain('Draft the run of show')
  })
})

describe('leftOutAsArchived: tasks archived together with the plan still count (QA N2)', () => {
  const planAt = new Date('2027-05-02T15:04:05.123Z')
  it('a row archived at the plan\'s exact archive time is kept', () => {
    expect(leftOutAsArchived(new Date(planAt.getTime()), planAt)).toBe(false)
  })
  it('a row archived at any other time stays out, even a second apart', () => {
    expect(leftOutAsArchived(new Date('2027-04-01T00:00:00Z'), planAt)).toBe(true)
    expect(leftOutAsArchived(new Date(planAt.getTime() - 1000), planAt)).toBe(true)
  })
  it('a live row is kept; with the plan not archived, every archived row stays out', () => {
    expect(leftOutAsArchived(null, planAt)).toBe(false)
    expect(leftOutAsArchived(null, null)).toBe(false)
    expect(leftOutAsArchived(planAt, null)).toBe(true)
  })
  it('the builder then copies them: an archived plan no longer gives 0 tasks', () => {
    const plan = samplePlan({ lessons: [] })
    const allArchivedWithPlan = samplePlan({
      lessons: [],
      tasks: plan.tasks.map((t) => ({ ...t, archived: leftOutAsArchived(t.archived ? new Date('2027-03-01') : planAt, planAt) })),
    })
    const before = buildTemplateFromPlan(samplePlan({ lessons: [], tasks: plan.tasks.map((t) => ({ ...t, archived: true })) }), { keepAmounts: false, attachReport: false })
    const after = buildTemplateFromPlan(allArchivedWithPlan, { keepAmounts: false, attachReport: false })
    expect(before.counts.tasks).toBe(0)
    expect(after.counts.tasks).toBe(buildTemplateFromPlan(plan, { keepAmounts: false, attachReport: false }).counts.tasks)
    expect(after.counts.tasks).toBeGreaterThan(0)
  })
})

describe('scrubNames: first names that are ordinary words (QA N6)', () => {
  const allBuiltIn = Object.values(PLAN_TEMPLATES).flatMap((tpl) => [
    ...tpl.teams.flatMap((team) => [team.name, team.owns, team.doesntOwn, ...team.tasks.map((x) => x.title)]),
    ...tpl.milestones.map((m) => m.name),
  ])

  it('an adult called Mark, Bill, Hope or Rose keeps the word; Pat, Faith and Joy are scrubbed', () => {
    const scrub = makeScrubber([{ name: 'Mark' }, { name: 'Bill' }, { name: 'Hope' }, { name: 'Rose' }, { name: 'Pat' }, { name: 'Faith' }, { name: 'Joy' }])
    expect(scrub('Mark the room plan; pay the bill; we hope numbers rose')).toBe('Mark the room plan; pay the bill; we hope numbers rose')
    expect(scrub('Pat, Faith and Joy run the desk')).toBe(`${NAME_MARK}, ${NAME_MARK} and ${NAME_MARK} run the desk`)
  })

  it("an adult's full name is still scrubbed, whatever words it holds", () => {
    expect(scrubNames('Ask Mark Twain first', [{ name: 'Mark Twain' }])).toBe(`Ask ${NAME_MARK} first`)
  })

  it("an under-18's first name is ALWAYS scrubbed, even an ordinary word, in any case and at the start of a line", () => {
    const scrub = makeScrubber([{ name: 'Will Hope', minor: true }, { name: 'Mark', minor: true }, { name: 'Ty Bo', minor: true }])
    expect(scrub('Will brings the float; ask will; WILL helps')).toBe(`${NAME_MARK} brings the float; ask ${NAME_MARK}; ${NAME_MARK} helps`)
    expect(scrub('Mark sets up chairs')).toBe(`${NAME_MARK} sets up chairs`)
    expect(scrub('Hope counts heads')).toBe(`${NAME_MARK} counts heads`) // other parts of 3+ letters too
    expect(scrub('Ty runs the mic')).toBe(`${NAME_MARK} runs the mic`) // a 2-letter first name
    expect(scrub('Ask Bo')).toBe('Ask Bo') // a 2-letter last name on its own stays (as for adults)
  })

  it('the same word stays for an adult with that name', () => {
    expect(scrubNames('Will brings the float', [{ name: 'Will' }])).toBe('Will brings the float')
  })

  it('an under-18 called "Lock" (or Will, Send, Book...) never damages a built-in template text', () => {
    const minors: ScrubPerson[] = ['Lock', 'Will', 'Send', 'Book', 'Confirm', 'Print', 'Run', 'Show', 'Plan', 'Set', 'Budget', 'Agree'].map((n) => ({ name: `${n} Smithers`, minor: true }))
    const scrub = makeScrubber(minors)
    expect(allBuiltIn.filter((t) => scrub(t) !== t)).toEqual([])
    expect(scrub('Lock the run of show')).toBe('Lock the run of show')
    // ...but the name goes everywhere else, including next to a built-in title.
    expect(scrub('Lock brings the float')).toBe(`${NAME_MARK} brings the float`)
    expect(scrub('Lock the run of show, then ask Lock')).toBe(`Lock the run of show, then ask ${NAME_MARK}`)
    expect(scrub('Lock Smithers said so')).toBe(`${NAME_MARK} said so`)
  })

  it('a whole plan with an under-18 called Lock: built-in titles survive, the name does not', () => {
    const conf = PLAN_TEMPLATES.CONFERENCE
    const teams = conf.teams.map((team, i) => ({
      id: `team_${team.key}`, name: team.name, owns: team.owns, doesntOwn: team.doesntOwn, adultsOnly: team.adultsOnly,
      handlesGuests: !!team.handlesGuests, leadId: PEOPLE.lead.id, sortOrder: i,
    }))
    const tasks = conf.teams.flatMap((team) =>
      team.tasks.map((x, j) => ({ id: `${team.key}_${j}`, title: x.title, description: j === 0 ? 'Lock will help with this' : null, teamId: `team_${team.key}`, dueOffsetDays: x.offset, dueDay: null, archived: false }))
    )
    const plan = samplePlan({ teams, tasks, lessons: [], people: [...people, { name: 'Lock Smithers', minor: true }] })
    const { data } = buildTemplateFromPlan(plan, { keepAmounts: false, attachReport: false })
    const titles = data.teams.flatMap((t) => t.tasks.map((x) => x.title))
    expect(titles).toEqual(tasks.map((t) => t.title))
    expect(titles).toContain('Lock the run of show')
    expect(data.teams.flatMap((t) => t.tasks.map((x) => x.description)).filter(Boolean)).toContain(`${NAME_MARK} will help with this`)
  })
})
