/**
 * Event plans: the starting templates (Conference, Meeting, Blank). Data only.
 * Offsets are days from the event day (-84 = 12 weeks before, 0 = the day). The Conference
 * milestones are the 14 canonical ones from docs/conference-planning/FIXES.md, worked out
 * against the sample event day Sat 24 Apr 2027. Tasks are listed earliest first within a team.
 */

import type { PlanKindValue, PlanTemplate, TemplateTeam } from './types'
import { dueFromOffset, offsetFromDue } from './dates'

export const FIXED_KINDS = ['RUN_OF_SHOW_LOCK', 'FINAL_BRIEFING', 'EVENT_DAY', 'DEBRIEF'] as const
export type FixedKind = (typeof FIXED_KINDS)[number]

const t = (title: string, offset: number) => ({ title, offset })

const CONFERENCE_TEAMS: TemplateTeam[] = [
  {
    key: 'program',
    name: 'Program & speakers',
    owns: 'Agenda, speakers, workshops',
    doesntOwn: 'Rooms or AV (Venue)',
    adultsOnly: false,
    tasks: [
      t('Choose the theme', -150),
      t('Draft the agenda outline', -145),
      t('Make the speaker wish list', -142),
      t('Invite the keynote speaker', -138),
      t('Invite workshop speakers', -132),
      t('Set the breakout topics', -126),
      t('Agree speaker fees and travel', -122),
      t('Confirm all speakers', -100),
      t('Collect speaker bios and photos', -90),
      t('Plan the youth showcase', -80),
      t('Finalize the agenda', -60),
      t('Publish the agenda', -54),
      t('Brief the workshop leads', -40),
      t('Draft the run of show', -24),
      t('Send speakers their schedule', -14),
      t('Lock the run of show', -2),
      t('Rehearse the opening session', -1),
      t('Send thank-you notes to speakers', 3),
    ],
  },
  {
    key: 'venue',
    name: 'Venue & logistics',
    owns: 'Venue, AV, catering, signage and room set-up',
    doesntOwn: 'Budget sign-off (Budget) or check-in (Registration)',
    adultsOnly: true,
    tasks: [
      t('Shortlist venues', -155),
      t('Visit the top two venues', -150),
      t('Get the venue quote', -146),
      t('Sign the venue contract', -140),
      t('Book the AV supplier', -138),
      t('Share the floor plan', -135),
      t('Hold a hotel room block', -130),
      t('Choose the caterer', -124),
      t('Pay the caterer deposit', -110),
      t('Plan room set-up for each session', -90),
      t('Order signage', -70),
      t('Check access and parking', -60),
      t('Confirm Wi-Fi and power needs', -45),
      t('Confirm menus and dietary needs', -21),
      t('Send final numbers to the caterer', -15),
      t('Confirm AV needs for each room', -10),
      t('Walk through the venue', -5),
      t('Print room signs', -3),
      t('Set up the rooms', -1),
      t('Run set-up and pack up', 0),
    ],
  },
  {
    key: 'sponsors',
    name: 'Sponsors & fundraising',
    owns: 'Sponsor list, packages, thank-yous',
    doesntOwn: 'Invoices (Budget)',
    adultsOnly: true,
    tasks: [
      t('List possible sponsors', -155),
      t('Write the sponsor packages', -148),
      t('Approve the sponsor package prices', -145),
      t('Send the sponsor thank-you pack design to print', -138),
      t("Ask last year's sponsors to return", -135),
      t('Send the sponsor packages', -125),
      t('Follow up with sponsors', -121),
      t('Sign sponsor agreements', -100),
      t('Collect sponsor logos', -85),
      t('Invoice sponsors', -75),
      t('Plan sponsor thanks on the day', -45),
      t('Confirm sponsor tables', -14),
      t('Send sponsor thank-you packs', 5),
      t('Send sponsors the impact report', 21),
    ],
  },
  {
    key: 'registration',
    name: 'Registration',
    owns: 'Sign-ups, badges, check-in',
    doesntOwn: 'Invitations (Marketing)',
    adultsOnly: false,
    handlesGuests: true,
    tasks: [
      t('Set up the sign-up form', -150),
      t('Set ticket prices', -145),
      t('Open early-bird sign-ups', -128),
      t('Add the under-18 consent step', -122),
      t('Close early-bird', -83),
      t('Remind people who started signing up', -70),
      t('Track sign-ups each week', -50),
      t('Order badges and lanyards', -35),
      t('Close sign-ups', -10),
      t('Print badges', -4),
      t('Set up the check-in desk', -1),
      t('Run check-in at the desk', 0),
    ],
  },
  {
    key: 'marketing',
    name: 'Marketing & invitations',
    owns: 'Save-the-date, invitations, social',
    doesntOwn: 'Sign-ups (Registration)',
    adultsOnly: false,
    tasks: [
      t('Choose the event look and logo', -152),
      t('Write the save-the-date', -140),
      t('Design the Instagram save-the-date', -133),
      t('Send the save-the-date', -130),
      t('Build the event page', -126),
      t('Make the social media plan', -121),
      t('Send invitations to coaches', -110),
      t('Send invitations to schools and families', -100),
      t('Ask youth members to invite 5 friends each', -83),
      t('Post speaker announcements', -75),
      t('Send the agenda to everyone signed up', -52),
      t('Ask partners to share the event', -40),
      t('Book a photographer', -28),
      t('Post the countdown on social', -21),
      t('Send the "what to bring" email', -12),
      t('Send the final reminder email', -3),
    ],
  },
  {
    key: 'volunteers',
    name: 'Volunteers & safeguarding',
    owns: 'Volunteer roles, consent forms, supervisors',
    doesntOwn: 'Guest check-in (Registration)',
    adultsOnly: false,
    tasks: [
      t('Write the volunteer roles', -150),
      t('Name the safeguarding lead', -148),
      t('Write the safeguarding plan', -140),
      t('Prepare the parent consent form', -135),
      t('Set adult-to-youth ratios', -125),
      t('Post the volunteer roles', -104),
      t('Recruit volunteers', -95),
      t('Name a supervisor for each under-18', -60),
      t('Collect parent consent forms', -40),
      t('Assign volunteers to shifts', -28),
      t('Chase missing consent forms', -21),
      t('Send volunteers their shifts', -10),
      t('Run the volunteer briefing', -7),
      t('Print the safeguarding contact sheet', -3),
      t('Brief the supervisors', -1),
    ],
  },
  {
    key: 'budget',
    name: 'Budget',
    owns: 'Budget lines, approvals, invoices',
    doesntOwn: 'Choosing suppliers (each team)',
    adultsOnly: true,
    tasks: [
      t('Draft the budget', -155),
      t('Set the contingency', -150),
      t('Set up the event cost code', -146),
      t('Collect venue and catering quotes', -144),
      t('Get the insurance quote', -141),
      t('Agree ticket prices and fees', -140),
      t('Agree who approves spending', -138),
      t('Approve the budget', -127),
      t('Track the venue deposit', -125),
      t('Pay the venue deposit', -115),
      t('Review the budget each month', -90),
      t('Pay supplier deposits', -75),
      t('Check the budget against sign-ups', -50),
      t('Get the insurance in place', -35),
      t('Pay final supplier invoices', -14),
      t('Prepare the cash float', -3),
      t('Collect receipts on the day', 0),
    ],
  },
]

export const PLAN_TEMPLATES: Record<PlanKindValue, PlanTemplate> = {
  CONFERENCE: {
    kind: 'CONFERENCE',
    label: 'Conference',
    blurb: 'Seven teams, a countdown of tasks starting about five months out, and the key milestones.',
    teams: CONFERENCE_TEAMS,
    milestones: [
      { name: 'Venue contract signed', offset: -140, teamKey: 'venue' },
      { name: 'Save-the-date sent', offset: -130, teamKey: 'marketing' },
      { name: 'Budget approved', offset: -127, teamKey: 'budget' },
      { name: 'Sponsor packages sent', offset: -125, teamKey: 'sponsors' },
      { name: 'Volunteer roles posted', offset: -104, teamKey: 'volunteers' },
      { name: 'Speakers confirmed', offset: -99, teamKey: 'program' },
      { name: 'Early-bird closes', offset: -83, teamKey: 'registration' },
      { name: 'Agenda published', offset: -54, teamKey: 'program' },
      { name: 'Run of show final draft', offset: -23, teamKey: 'program' },
      { name: 'Volunteer briefing', offset: -7, teamKey: 'volunteers' },
      { name: 'Run of show locked', offset: -2, teamKey: 'program', fixedKind: 'RUN_OF_SHOW_LOCK' },
      { name: 'Final team briefing', offset: -1, teamKey: 'volunteers', fixedKind: 'FINAL_BRIEFING' },
      { name: 'Event day', offset: 0, teamKey: 'venue', fixedKind: 'EVENT_DAY' },
      { name: 'Debrief', offset: 2, teamKey: 'program', fixedKind: 'DEBRIEF' },
    ],
  },
  MEETING: {
    kind: 'MEETING',
    label: 'Meeting',
    blurb: 'One team with the agenda, room, invitations and notes.',
    teams: [
      {
        key: 'meeting',
        name: 'Meeting',
        owns: 'Agenda, room or video link, invitations, notes',
        doesntOwn: 'Anything outside this meeting',
        adultsOnly: false,
        handlesGuests: true,
        tasks: [
          t('Agree the goal of the meeting', -21),
          t('Book the room or video link', -14),
          t('Send the invitations', -14),
          t('Draft the agenda', -10),
          t('Collect agenda items', -7),
          t('Send the agenda', -3),
          t('Prepare slides or handouts', -2),
          t('Test the video link', -1),
          t('Take notes on the day', 0),
          t('Share the notes and actions', 1),
        ],
      },
    ],
    milestones: [
      { name: 'Agenda sent', offset: -3, teamKey: 'meeting' },
      { name: 'Event day', offset: 0, teamKey: 'meeting', fixedKind: 'EVENT_DAY' },
      { name: 'Notes shared', offset: 1, teamKey: 'meeting' },
    ],
  },
  BLANK: {
    kind: 'BLANK',
    label: 'Blank',
    blurb: 'Just the event day and a debrief. Add your own teams once the plan is made.',
    teams: [],
    milestones: [
      { name: 'Event day', offset: 0, teamKey: null, fixedKind: 'EVENT_DAY' },
      { name: 'Debrief', offset: 2, teamKey: null, fixedKind: 'DEBRIEF' },
    ],
  },
}

export const PLAN_KINDS: PlanKindValue[] = ['CONFERENCE', 'MEETING', 'BLANK']

export function templateCounts(kind: PlanKindValue): { teams: number; tasks: number; milestones: number } {
  const tpl = PLAN_TEMPLATES[kind]
  return {
    teams: tpl.teams.length,
    tasks: tpl.teams.reduce((n, team) => n + team.tasks.length, 0),
    milestones: tpl.milestones.length,
  }
}

function normName(s: string): string {
  return s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, ' ').trim()
}

/**
 * The template team matching a plan team: by name (or key) in the plan's own template first, then in any
 * template. Null for a custom team with no match.
 */
export function templateTeamFor(kind: PlanKindValue, teamName: string): TemplateTeam | null {
  const n = normName(teamName)
  if (!n) return null
  const order = [kind, ...PLAN_KINDS.filter((k) => k !== kind)]
  for (const k of order) {
    const hit = PLAN_TEMPLATES[k].teams.find((t) => normName(t.name) === n || normName(t.key) === n)
    if (hit) return hit
  }
  return null
}

/** Template tasks not yet on the team (titles compared case- and space-insensitively), earliest first. */
export function suggestedTasksFor(kind: PlanKindValue, teamName: string, existingTitles: string[]): { title: string; offset: number }[] {
  const tpl = templateTeamFor(kind, teamName)
  if (!tpl) return []
  const have = new Set(existingTitles.map(normName))
  return tpl.tasks.filter((t) => !have.has(normName(t.title))).sort((a, b) => a.offset - b.offset)
}

export type TemplatePick = { title: string; offset: number; dueKey: string; past: boolean }

/**
 * Due dates for suggested template tasks. A suggestion is "past" when its real date (event day + offset) is
 * before today (in the plan's zone). Past ones keep their real date unless `startPastFromToday`, which moves
 * them to today (and sets the offset to match, so a later event-date move keeps them relative to the event).
 * All dates are yyyy-mm-dd day keys.
 */
export function datedTemplatePicks(
  picks: { title: string; offset: number }[],
  eventDayKey: string,
  todayKey: string,
  startPastFromToday = false
): TemplatePick[] {
  return picks.map((p) => {
    const real = dueFromOffset(eventDayKey, p.offset)
    const past = real < todayKey
    if (past && startPastFromToday) return { title: p.title, offset: offsetFromDue(eventDayKey, todayKey), dueKey: todayKey, past }
    return { title: p.title, offset: p.offset, dueKey: real, past }
  })
}
