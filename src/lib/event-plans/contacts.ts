/**
 * Event plans: speakers, sponsors and vendors (PlanContact). Pure rules, no database. Tested in contacts.test.ts.
 * The database side is people-server.ts (loader) and src/lib/actions/event-plan-contacts.ts (actions).
 *
 * - Contact details (email, phone) go only to: the contact's owner, the lead of a team the owner is on, the event
 *   lead, the safeguarding lead and admins. Everyone else gets them stripped in the DTO (contactForViewer), and
 *   their notes go through stripContactText. Under-18s never get them (they never reach this tab at all).
 * - Add: admin, event lead, team leads. Edit: admin and event lead any contact; a team lead only contacts owned by
 *   herself or her team's people; the owner their own. Change owner: admin and event lead (to any adult on the plan);
 *   a team lead only between people on her own teams. Archive: admin and event lead.
 * - The owner is always an adult on the plan (team member or lead, event lead, safeguarding lead). Never a minor.
 */

import { stripContactText } from './safeguarding'
import type { PersonRef, PlanViewerRole } from './types'

export type ContactKindValue = 'SPEAKER' | 'SPONSOR' | 'VENDOR'
export type ContactStageValue = 'INVITED' | 'CONTRACT_SENT' | 'CONFIRMED' | 'PAID' | 'DECLINED'

export const CONTACT_KINDS: ContactKindValue[] = ['SPEAKER', 'SPONSOR', 'VENDOR']
/** Display order everywhere (People.dc.html): Invited → Confirmed → Contract sent → Paid, or Declined. */
export const CONTACT_STAGES: ContactStageValue[] = ['INVITED', 'CONFIRMED', 'CONTRACT_SENT', 'PAID', 'DECLINED']

export const KIND_WORD: Record<ContactKindValue, string> = { SPEAKER: 'Speaker', SPONSOR: 'Sponsor', VENDOR: 'Vendor' }
export const KIND_PLURAL: Record<ContactKindValue, string> = { SPEAKER: 'Speakers', SPONSOR: 'Sponsors', VENDOR: 'Vendors' }

/** Stage as colour + shape + word. */
export const STAGE_META: Record<ContactStageValue, { word: string; shape: string; className: string }> = {
  INVITED: { word: 'Invited', shape: '○', className: 'bg-[#F3F4F6] text-[#4B5563]' },
  CONTRACT_SENT: { word: 'Contract sent', shape: '◐', className: 'bg-[#E0F2FE] text-[#0C4A6E]' },
  CONFIRMED: { word: 'Confirmed', shape: '✓', className: 'bg-[#F0F9FF] text-[#0369A1]' },
  PAID: { word: 'Paid', shape: '●', className: 'bg-[#F0FDF4] text-[#15803D]' },
  DECLINED: { word: 'Declined', shape: '✕', className: 'bg-[#FEF2F2] text-[#B91C1C]' },
}

// ---------------------------------------------------------------------------
// Error texts (plain; shown as-is)
// ---------------------------------------------------------------------------

export const OWNER_NOT_ON_PLAN = 'Pick an owner who is on this plan: a team member or lead, the event lead or the safeguarding lead.'
export const OWNER_IS_MINOR = 'Someone under 18 can’t own a contact. Pick an adult on the plan.'

// ---------------------------------------------------------------------------
// Form checks (the contact dialog). The server (event-plan-contacts.ts) checks the same again.
// ---------------------------------------------------------------------------

export type ContactField = 'name' | 'email' | 'phone' | 'owner' | 'due' | 'item'

export const CONTACT_PHONE_RE = /^[+()\d\s.\-x]{5,40}$/i
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Field errors before saving, in the order the fields appear in the form. Empty = fine. */
export function contactFormErrors(input: {
  name: string
  email: string
  phone: string
  ownerId: string
  details: boolean
}): Partial<Record<ContactField, string>> {
  const out: Partial<Record<ContactField, string>> = {}
  if (!input.name.trim()) out.name = 'Add a name.'
  if (input.details && input.email.trim() && !EMAIL_RE.test(input.email.trim())) out.email = 'Check the email address, for example name@example.com.'
  if (input.details && input.phone.trim() && !CONTACT_PHONE_RE.test(input.phone.trim())) out.phone = 'Check the phone number: digits, spaces, + ( ) - only.'
  if (!input.ownerId) out.owner = 'Pick an owner.'
  return out
}

/** Which field a server error belongs to, so it can sit next to that field. Null = show it at the bottom. */
export function contactErrorField(error: string): ContactField | null {
  if (/^(Add a name|Keep the name)/.test(error)) return 'name'
  if (/^Check the email/.test(error)) return 'email'
  if (/^Check the phone/.test(error)) return 'phone'
  if (error === OWNER_NOT_ON_PLAN || error === OWNER_IS_MINOR || /owner|give a contact/i.test(error)) return 'owner'
  if (/^Pick a date/.test(error)) return 'due'
  if (/^Keep (each item|the checklist)/.test(error)) return 'item'
  return null
}

// ---------------------------------------------------------------------------
// Checklist
// ---------------------------------------------------------------------------

/** What we usually need from each kind of contact. Editable per contact. */
export const CHECKLIST_DEFAULTS: Record<ContactKindValue, string[]> = {
  SPEAKER: ['bio', 'headshot', 'AV needs', 'travel'],
  SPONSOR: ['logo', 'invoice sent', 'signed letter'],
  VENDOR: ['insurance cert', 'contract', 'invoice'],
}

export const CHECKLIST_MAX_ITEMS = 12
export const CHECKLIST_ITEM_MAX = 60

export type ChecklistItem = { label: string; have: boolean }

/** A new contact's checklist: the defaults for its kind, all still missing. */
export function defaultChecklist(kind: ContactKindValue): ChecklistItem[] {
  return CHECKLIST_DEFAULTS[kind].map((label) => ({ label, have: false }))
}

/**
 * Checklist items for a saved contact, for the edit dialog: in the kind's default order first, then any others
 * (missing first, then had), each once.
 */
export function checklistFromRow(kind: ContactKindValue, missing: string[], have: string[]): ChecklistItem[] {
  const haveSet = new Set(have.map((h) => h.toLowerCase()))
  const all = [...missing, ...have]
  const known = new Set(all.map((x) => x.toLowerCase()))
  const out: ChecklistItem[] = []
  const seen = new Set<string>()
  const push = (label: string) => {
    const key = label.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    out.push({ label, have: haveSet.has(key) })
  }
  for (const d of CHECKLIST_DEFAULTS[kind]) if (known.has(d.toLowerCase())) push(all.find((x) => x.toLowerCase() === d.toLowerCase()) as string)
  for (const x of all) push(x)
  return out
}

/** Items -> the stored { missing, have } lists: trimmed, empty dropped, each once (case ignored), capped. */
export function splitChecklist(items: ChecklistItem[]): { missing: string[]; have: string[] } {
  const seen = new Set<string>()
  const missing: string[] = []
  const have: string[] = []
  for (const item of items) {
    const label = item.label.replace(/\s+/g, ' ').trim().slice(0, CHECKLIST_ITEM_MAX)
    if (!label) continue
    const key = label.toLowerCase()
    if (seen.has(key)) continue
    if (seen.size >= CHECKLIST_MAX_ITEMS) break
    seen.add(key)
    ;(item.have ? have : missing).push(label)
  }
  return { missing, have }
}

// ---------------------------------------------------------------------------
// Who may do what
// ---------------------------------------------------------------------------

/**
 * May this viewer see a contact's email and phone? The owner, the lead of any team the owner is on, the event
 * lead, the safeguarding lead and admins. An under-18 never, whatever else is true.
 */
export function canSeeContactDetails(input: {
  role: PlanViewerRole
  viewerId: string
  ownerId: string
  /** Leads of every team the owner is a member or lead of. */
  ownerTeamLeadIds: string[]
}): boolean {
  const { role, viewerId, ownerId, ownerTeamLeadIds } = input
  if (role === 'MINOR' || !viewerId) return false
  if (role === 'ADMIN' || role === 'EVENT_LEAD' || role === 'SAFEGUARDING_LEAD') return true
  if (viewerId === ownerId) return true
  return ownerTeamLeadIds.includes(viewerId)
}

/** Leads of the teams this person is on (as member or lead). */
export function teamLeadsOf(personId: string, teams: { leadId: string; memberIds: string[] }[]): string[] {
  return Array.from(new Set(teams.filter((t) => t.leadId === personId || t.memberIds.includes(personId)).map((t) => t.leadId)))
}

/** Add a contact: admin, event lead, or anyone who leads a team on the plan. */
export function canAddContact(input: { role: PlanViewerRole; leadsATeam: boolean }): boolean {
  if (input.role === 'MINOR') return false
  return input.role === 'ADMIN' || input.role === 'EVENT_LEAD' || input.leadsATeam
}

/** Everyone on the teams this person leads (the members and the lead), each once. Empty if they lead none. */
export function ledTeamPeople(viewerId: string, teams: { leadId: string; memberIds: string[] }[]): string[] {
  if (!viewerId) return []
  return Array.from(new Set(teams.filter((t) => t.leadId === viewerId).flatMap((t) => [t.leadId, ...t.memberIds])))
}

/**
 * Edit a contact: admin and event lead, any contact. The owner, their own contact. A team lead, only contacts
 * owned by herself or by someone on a team she leads (ledTeamPeopleIds = ledTeamPeople(viewerId, teams)).
 */
export function canEditContact(input: { role: PlanViewerRole; viewerId: string; ownerId: string; ledTeamPeopleIds: string[] }): boolean {
  const { role, viewerId, ownerId, ledTeamPeopleIds } = input
  if (role === 'MINOR' || !viewerId) return false
  if (role === 'ADMIN' || role === 'EVENT_LEAD') return true
  if (viewerId === ownerId) return true
  return ledTeamPeopleIds.includes(ownerId)
}

/**
 * Give a contact an owner (on add: fromId null) or move it to a new owner. Admin and event lead: any adult on the
 * plan (checkContactOwner still applies). A team lead: only between people on teams she leads, so she can never
 * pull someone else's contact (and its email and phone) to herself. Anyone else, the owner included: no.
 */
export function canChangeContactOwner(input: {
  role: PlanViewerRole
  fromId: string | null
  toId: string
  ledTeamPeopleIds: string[]
}): boolean {
  const { role, fromId, toId, ledTeamPeopleIds } = input
  if (role === 'MINOR') return false
  if (role === 'ADMIN' || role === 'EVENT_LEAD') return true
  if (fromId !== null && !ledTeamPeopleIds.includes(fromId)) return false
  return ledTeamPeopleIds.includes(toId)
}

/** Whom this viewer may pick as an owner: every adult for admin and the event lead, else the adults on her teams. */
export function ownerChoicesFor<T extends { id: string }>(input: { role: PlanViewerRole; ledTeamPeopleIds: string[]; adults: T[] }): T[] {
  const { role, ledTeamPeopleIds, adults } = input
  if (role === 'MINOR') return []
  if (role === 'ADMIN' || role === 'EVENT_LEAD') return adults
  return adults.filter((a) => ledTeamPeopleIds.includes(a.id))
}

/** Archive a contact: admin and event lead only. */
export function canArchiveContact(role: PlanViewerRole): boolean {
  return role === 'ADMIN' || role === 'EVENT_LEAD'
}

/** Everyone on the plan: event lead, safeguarding lead, every team's lead and members. */
export function planPeopleIds(plan: {
  eventLeadId: string
  safeguardingLeadId: string | null
  teams: { leadId: string; memberIds: string[] }[]
}): string[] {
  const ids = new Set<string>([plan.eventLeadId])
  if (plan.safeguardingLeadId) ids.add(plan.safeguardingLeadId)
  for (const t of plan.teams) {
    ids.add(t.leadId)
    for (const m of t.memberIds) ids.add(m)
  }
  return Array.from(ids)
}

/** The owner must be an adult on the plan. Error text or null. */
export function checkContactOwner(input: { ownerId: string; planPeopleIds: string[]; minorIds: string[] }): string | null {
  if (input.minorIds.includes(input.ownerId)) return OWNER_IS_MINOR
  if (!input.planPeopleIds.includes(input.ownerId)) return OWNER_NOT_ON_PLAN
  return null
}

// ---------------------------------------------------------------------------
// What crosses to the browser
// ---------------------------------------------------------------------------

/**
 * The contact as this viewer may get it. Without the right to see details, email and phone become null here
 * (on the server, before the DTO is sent) and anything that looks like an email or phone in the notes is removed.
 */
export function contactForViewer<T extends { email: string | null; phone: string | null; notes: string | null }>(
  row: T,
  canSee: boolean
): T & { detailsVisible: boolean } {
  if (canSee) return { ...row, detailsVisible: true }
  return { ...row, email: null, phone: null, notes: row.notes ? stripContactText(row.notes) : null, detailsVisible: false }
}

/** Is the next step past its date (and the contact still open)? */
export function nextStepOverdue(input: { nextStepDue: string | null; stage: ContactStageValue }, todayKey: string): boolean {
  if (!input.nextStepDue || input.stage === 'DECLINED') return false
  return input.nextStepDue < todayKey
}

// ---------------------------------------------------------------------------
// DTOs for the People tab (built in people-server.ts). No email or phone for members, ever; a contact's
// email and phone are null unless detailsVisible.
// ---------------------------------------------------------------------------

export type PeopleRoleLabel = 'Lead' | 'Member' | 'Ambassador · Under 18' | 'Event lead' | 'Safeguarding lead'

/** One under-18's place on one team. Supervisor and consent are filled only when `shown`. */
export type MinorPlaceDTO = {
  teamId: string
  teamName: string
  shown: boolean
  supervisor: PersonRef | null
  consentOnFile: boolean | null
  consentRecordedOn: string | null // yyyy-mm-dd
}

export type PeopleRowDTO = {
  person: PersonRef
  /** "Event lead", "Safeguarding lead" under the name. */
  notes: string[]
  teams: { id: string; name: string }[]
  /** Their role on this plan's teams ("Lead", "Member", ...). */
  roleLabel: PeopleRoleLabel
  /** Their account role, said the way Teams & tasks says it ("Coach", "Ambassador", "Admin"); null for under-18s or unknown. */
  accountRole: string | null
  leadCount: number
  isMinor: boolean
  /** Their role on the day; only for viewers who see this person's day details. */
  dayRole: string | null
  minor: MinorPlaceDTO[]
}

export type PlanContactDTO = {
  id: string
  kind: ContactKindValue
  name: string
  organization: string | null
  role: string | null
  email: string | null
  phone: string | null
  detailsVisible: boolean
  owner: PersonRef
  teamId: string | null
  teamName: string | null
  stage: ContactStageValue
  missing: string[]
  have: string[]
  nextStep: string | null
  nextStepDue: string | null
  nextStepOverdue: boolean
  notes: string | null
  canEdit: boolean
  /** May this viewer move it to another owner (canChangeContactOwner from the current owner). */
  canChangeOwner: boolean
  canArchive: boolean
}

export type PeopleDTO = {
  planId: string
  teamsPath: string
  eventDay: string
  people: PeopleRowDTO[]
  teamCount: number
  minorCount: number
  safeguarding: {
    lead: PersonRef | null
    minors: number
    /** Team places held by under-18s (one under-18 on two teams = 2); consent and supervisor are per place. */
    places: number
    /** Counts for viewers who see every under-18's details (admin, event lead, safeguarding lead); else null. */
    consentOnFile: number | null
    supervised: number | null
  }
  canEditMinorDetails: boolean
  supervisorChoices: { id: string; name: string }[]
  contacts: PlanContactDTO[]
  canAddContact: boolean
  /** Owners this viewer may pick (ownerChoicesFor): all adults for admin and event lead, else her teams' adults. */
  ownerChoices: { id: string; name: string }[]
  teams: { id: string; name: string }[]
  today: string
}
