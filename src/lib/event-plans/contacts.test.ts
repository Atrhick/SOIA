import { describe, expect, it } from 'vitest'
import {
  CHECKLIST_DEFAULTS, CONTACT_STAGES, OWNER_IS_MINOR, contactErrorField, contactFormErrors, OWNER_NOT_ON_PLAN, canAddContact, canArchiveContact, canChangeContactOwner,
  canEditContact, canSeeContactDetails, checkContactOwner, checklistFromRow, contactForViewer, defaultChecklist,
  ledTeamPeople, nextStepOverdue, ownerChoicesFor, planPeopleIds, splitChecklist, teamLeadsOf,
} from './contacts'
import type { PlanViewerRole } from './types'

// A plan like the sample: Shirley event lead, Chris safeguarding lead, Julio leads Venue (Sheila, Joseph),
// Justin leads Marketing (Mia, under 18), Lina leads Program (Pervis).
const teams = [
  { leadId: 'julio', memberIds: ['julio', 'sheila', 'joseph'] },
  { leadId: 'justin', memberIds: ['justin', 'mia'] },
  { leadId: 'lina', memberIds: ['lina', 'pervis', 'sheila'] },
]
const plan = { eventLeadId: 'shirley', safeguardingLeadId: 'chris', teams }

describe('contact details visibility', () => {
  const see = (role: PlanViewerRole, viewerId: string, ownerId = 'sheila') =>
    canSeeContactDetails({ role, viewerId, ownerId, ownerTeamLeadIds: teamLeadsOf(ownerId, teams) })

  it('shows them to admins, the event lead and the safeguarding lead', () => {
    expect(see('ADMIN', 'admin')).toBe(true)
    expect(see('EVENT_LEAD', 'shirley')).toBe(true)
    expect(see('SAFEGUARDING_LEAD', 'chris')).toBe(true)
  })

  it('shows them to the owner', () => {
    expect(see('MEMBER', 'sheila')).toBe(true)
  })

  it("shows them to the lead of every team the owner is on, and to no other lead", () => {
    expect(see('TEAM_LEAD', 'julio')).toBe(true)
    expect(see('TEAM_LEAD', 'lina')).toBe(true)
    expect(see('TEAM_LEAD', 'justin')).toBe(false)
  })

  it('hides them from other members, even on the same team', () => {
    expect(see('MEMBER', 'joseph')).toBe(false)
    expect(see('MEMBER', 'pervis')).toBe(false)
  })

  it('never shows them to an under-18, even one named as owner', () => {
    expect(see('MINOR', 'mia')).toBe(false)
    expect(see('MINOR', 'mia', 'mia')).toBe(false)
  })

  it('an owner who leads a team counts as their own team lead', () => {
    expect(teamLeadsOf('julio', teams)).toEqual(['julio'])
    expect(see('MEMBER', 'joseph', 'julio')).toBe(false)
  })

  it('strips email and phone (and contact text in notes) in the DTO when not allowed', () => {
    const row = { id: 'c1', name: 'Bright Stage AV', email: 'av@example.com', phone: '702-555-0142', notes: 'Call Sam on 702-555-0142 or sam@example.com' }
    const hidden = contactForViewer(row, false)
    expect(hidden.email).toBeNull()
    expect(hidden.phone).toBeNull()
    expect(hidden.notes).not.toContain('555')
    expect(hidden.notes).not.toContain('@example.com')
    expect(hidden.detailsVisible).toBe(false)
    expect(JSON.stringify(hidden)).not.toMatch(/example\.com|555/)
    const shown = contactForViewer(row, true)
    expect(shown.email).toBe('av@example.com')
    expect(shown.phone).toBe('702-555-0142')
    expect(shown.detailsVisible).toBe(true)
  })
})

describe('who may add, edit and archive', () => {
  it('add: admin, event lead, team leads only', () => {
    expect(canAddContact({ role: 'ADMIN', leadsATeam: false })).toBe(true)
    expect(canAddContact({ role: 'EVENT_LEAD', leadsATeam: false })).toBe(true)
    expect(canAddContact({ role: 'TEAM_LEAD', leadsATeam: true })).toBe(true)
    expect(canAddContact({ role: 'SAFEGUARDING_LEAD', leadsATeam: true })).toBe(true)
    expect(canAddContact({ role: 'SAFEGUARDING_LEAD', leadsATeam: false })).toBe(false)
    expect(canAddContact({ role: 'MEMBER', leadsATeam: false })).toBe(false)
    expect(canAddContact({ role: 'MINOR', leadsATeam: true })).toBe(false)
  })

  const edit = (role: PlanViewerRole, viewerId: string, ownerId: string) =>
    canEditContact({ role, viewerId, ownerId, ledTeamPeopleIds: ledTeamPeople(viewerId, teams) })

  it('lists the people on the teams someone leads', () => {
    expect(ledTeamPeople('julio', teams).sort()).toEqual(['joseph', 'julio', 'sheila'])
    expect(ledTeamPeople('sheila', teams)).toEqual([])
    expect(ledTeamPeople('', teams)).toEqual([])
  })

  it('edit: admin and event lead, any contact', () => {
    expect(edit('ADMIN', 'admin', 'shirley')).toBe(true)
    expect(edit('EVENT_LEAD', 'shirley', 'pervis')).toBe(true)
  })

  it('edit: the owner on their own contact, no one else on the team', () => {
    expect(edit('MEMBER', 'sheila', 'sheila')).toBe(true)
    expect(edit('MEMBER', 'joseph', 'sheila')).toBe(false)
    expect(edit('MINOR', 'mia', 'mia')).toBe(false)
  })

  it("edit: a team lead only her own contacts and her team's people's", () => {
    expect(edit('TEAM_LEAD', 'julio', 'julio')).toBe(true)
    expect(edit('TEAM_LEAD', 'julio', 'sheila')).toBe(true)
    expect(edit('TEAM_LEAD', 'lina', 'sheila')).toBe(true) // Sheila is on Lina's team too
    expect(edit('TEAM_LEAD', 'justin', 'sheila')).toBe(false)
    expect(edit('TEAM_LEAD', 'justin', 'admin')).toBe(false) // a contact owned by someone on no team of hers
    expect(edit('TEAM_LEAD', 'justin', 'shirley')).toBe(false)
    expect(edit('TEAM_LEAD', 'julio', 'pervis')).toBe(false)
  })

  it('edit: a safeguarding lead who also leads a team gets the team-lead right on that team only', () => {
    const t2 = [...teams, { leadId: 'chris', memberIds: ['chris', 'dana'] }]
    expect(canEditContact({ role: 'SAFEGUARDING_LEAD', viewerId: 'chris', ownerId: 'dana', ledTeamPeopleIds: ledTeamPeople('chris', t2) })).toBe(true)
    expect(canEditContact({ role: 'SAFEGUARDING_LEAD', viewerId: 'chris', ownerId: 'sheila', ledTeamPeopleIds: ledTeamPeople('chris', t2) })).toBe(false)
  })
  it('archive: admin and event lead only', () => {
    expect(canArchiveContact('ADMIN')).toBe(true)
    expect(canArchiveContact('EVENT_LEAD')).toBe(true)
    expect(canArchiveContact('SAFEGUARDING_LEAD')).toBe(false)
    expect(canArchiveContact('TEAM_LEAD')).toBe(false)
    expect(canArchiveContact('MEMBER')).toBe(false)
    expect(canArchiveContact('MINOR')).toBe(false)
  })
})

describe('who may change a contact\'s owner', () => {
  const move = (role: PlanViewerRole, viewerId: string, fromId: string | null, toId: string) =>
    canChangeContactOwner({ role, fromId, toId, ledTeamPeopleIds: ledTeamPeople(viewerId, teams) })

  it('admin and event lead: from anyone to any adult on the plan', () => {
    expect(move('ADMIN', 'admin', 'sheila', 'pervis')).toBe(true)
    expect(move('ADMIN', 'admin', null, 'shirley')).toBe(true)
    expect(move('EVENT_LEAD', 'shirley', 'admin', 'julio')).toBe(true)
  })

  it('QA case: a team lead cannot take a contact owned by someone off her team, not even to herself', () => {
    // Casey (Justin here) leads Marketing; the keynote speaker is owned by the admin.
    expect(move('TEAM_LEAD', 'justin', 'admin', 'justin')).toBe(false)
    expect(move('TEAM_LEAD', 'justin', 'sheila', 'justin')).toBe(false)
    expect(move('TEAM_LEAD', 'justin', 'shirley', 'justin')).toBe(false)
  })

  it('a team lead may move a contact only between people on her own teams', () => {
    expect(move('TEAM_LEAD', 'julio', 'sheila', 'joseph')).toBe(true)
    expect(move('TEAM_LEAD', 'julio', 'joseph', 'julio')).toBe(true)
    expect(move('TEAM_LEAD', 'julio', 'julio', 'sheila')).toBe(true)
    expect(move('TEAM_LEAD', 'julio', 'sheila', 'pervis')).toBe(false) // to someone off her team
    expect(move('TEAM_LEAD', 'julio', 'pervis', 'julio')).toBe(false) // from someone off her team
  })

  it('a team lead adding a contact may give it only to someone on her own teams', () => {
    expect(move('TEAM_LEAD', 'justin', null, 'justin')).toBe(true)
    expect(move('TEAM_LEAD', 'justin', null, 'sheila')).toBe(false)
  })

  it('an owner who leads no team, a plain member and an under-18 cannot move a contact', () => {
    expect(move('MEMBER', 'sheila', 'sheila', 'joseph')).toBe(false)
    expect(move('SAFEGUARDING_LEAD', 'chris', 'chris', 'sheila')).toBe(false)
    expect(move('MINOR', 'mia', 'justin', 'mia')).toBe(false)
  })

  it('the owner list offered matches: every adult for admin and event lead, her teams\' adults for a team lead', () => {
    const adults = ['chris', 'joseph', 'julio', 'justin', 'lina', 'pervis', 'sheila', 'shirley'].map((id) => ({ id }))
    const ids = (role: PlanViewerRole, viewerId: string) =>
      ownerChoicesFor({ role, ledTeamPeopleIds: ledTeamPeople(viewerId, teams), adults }).map((a) => a.id)
    expect(ids('ADMIN', 'admin')).toEqual(adults.map((a) => a.id))
    expect(ids('EVENT_LEAD', 'shirley')).toEqual(adults.map((a) => a.id))
    expect(ids('TEAM_LEAD', 'julio')).toEqual(['joseph', 'julio', 'sheila'])
    expect(ids('TEAM_LEAD', 'justin')).toEqual(['justin']) // Mia is under 18, so not in `adults`
    expect(ids('MEMBER', 'sheila')).toEqual([])
    expect(ids('MINOR', 'mia')).toEqual([])
  })
})

describe('the owner must be an adult on the plan', () => {
  const people = planPeopleIds(plan)
  const minorIds = ['mia']

  it('lists everyone on the plan once', () => {
    expect(people.sort()).toEqual(['chris', 'joseph', 'julio', 'justin', 'lina', 'mia', 'pervis', 'sheila', 'shirley'])
  })

  it('accepts adult members, leads, the event lead and the safeguarding lead', () => {
    for (const ownerId of ['sheila', 'julio', 'shirley', 'chris', 'pervis']) {
      expect(checkContactOwner({ ownerId, planPeopleIds: people, minorIds })).toBeNull()
    }
  })

  it('refuses an under-18 on the plan', () => {
    expect(checkContactOwner({ ownerId: 'mia', planPeopleIds: people, minorIds })).toBe(OWNER_IS_MINOR)
  })

  it('refuses an under-18 even if not on the plan', () => {
    expect(checkContactOwner({ ownerId: 'tendai', planPeopleIds: people, minorIds: ['tendai'] })).toBe(OWNER_IS_MINOR)
  })

  it('refuses an adult who is not on the plan', () => {
    expect(checkContactOwner({ ownerId: 'stranger', planPeopleIds: people, minorIds })).toBe(OWNER_NOT_ON_PLAN)
  })
})

describe('checklist', () => {
  it('has the defaults per type', () => {
    expect(CHECKLIST_DEFAULTS.SPEAKER).toEqual(['bio', 'headshot', 'AV needs', 'travel'])
    expect(CHECKLIST_DEFAULTS.SPONSOR).toEqual(['logo', 'invoice sent', 'signed letter'])
    expect(CHECKLIST_DEFAULTS.VENDOR).toEqual(['insurance cert', 'contract', 'invoice'])
  })

  it('starts a new contact with every default item missing', () => {
    expect(defaultChecklist('VENDOR')).toEqual([
      { label: 'insurance cert', have: false },
      { label: 'contract', have: false },
      { label: 'invoice', have: false },
    ])
    expect(splitChecklist(defaultChecklist('SPEAKER'))).toEqual({ missing: ['bio', 'headshot', 'AV needs', 'travel'], have: [] })
  })

  it('splits ticked items into have, trims, drops empties and duplicates', () => {
    expect(
      splitChecklist([
        { label: ' bio ', have: true },
        { label: 'headshot', have: false },
        { label: '', have: false },
        { label: 'BIO', have: false },
        { label: 'parking  pass', have: false },
      ])
    ).toEqual({ missing: ['headshot', 'parking pass'], have: ['bio'] })
  })

  it('rebuilds a saved checklist in default order, then extras', () => {
    expect(checklistFromRow('SPEAKER', ['parking pass', 'AV needs', 'headshot'], ['bio'])).toEqual([
      { label: 'bio', have: true },
      { label: 'headshot', have: false },
      { label: 'AV needs', have: false },
      { label: 'parking pass', have: false },
    ])
  })
})

describe('next step date', () => {
  it('is overdue only when past and the contact is not declined', () => {
    expect(nextStepOverdue({ nextStepDue: '2026-12-05', stage: 'CONFIRMED' }, '2026-12-09')).toBe(true)
    expect(nextStepOverdue({ nextStepDue: '2026-12-09', stage: 'CONFIRMED' }, '2026-12-09')).toBe(false)
    expect(nextStepOverdue({ nextStepDue: '2026-12-05', stage: 'DECLINED' }, '2026-12-09')).toBe(false)
    expect(nextStepOverdue({ nextStepDue: null, stage: 'INVITED' }, '2026-12-09')).toBe(false)
  })
})

describe('stage order', () => {
  it('lists stages as the mock-up does: Invited, Confirmed, Contract sent, Paid, then Declined', () => {
    expect(CONTACT_STAGES).toEqual(['INVITED', 'CONFIRMED', 'CONTRACT_SENT', 'PAID', 'DECLINED'])
  })
})

describe('contact form checks', () => {
  const ok = { name: 'Keynote', email: '', phone: '', ownerId: 'sheila', details: true }
  it('passes a filled form', () => {
    expect(contactFormErrors(ok)).toEqual({})
  })
  it('flags each bad field', () => {
    const e = contactFormErrors({ name: ' ', email: 'nope', phone: 'call me', ownerId: '', details: true })
    expect(Object.keys(e)).toEqual(['name', 'email', 'phone', 'owner'])
  })
  it('ignores email and phone the viewer cannot see', () => {
    expect(contactFormErrors({ ...ok, email: 'nope', phone: 'x', details: false })).toEqual({})
  })
  it('accepts a normal phone number', () => {
    expect(contactFormErrors({ ...ok, phone: '+1 (702) 555-0110' })).toEqual({})
  })
  it('puts server errors next to their field', () => {
    expect(contactErrorField('Add a name')).toBe('name')
    expect(contactErrorField('Check the email address')).toBe('email')
    expect(contactErrorField('Check the phone number')).toBe('phone')
    expect(contactErrorField(OWNER_NOT_ON_PLAN)).toBe('owner')
    expect(contactErrorField(OWNER_IS_MINOR)).toBe('owner')
    expect(contactErrorField('Pick a date')).toBe('due')
    expect(contactErrorField('Keep the checklist to 12 items')).toBe('item')
    expect(contactErrorField('You can’t edit this contact.')).toBeNull()
  })
})
