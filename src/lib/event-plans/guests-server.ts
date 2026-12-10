// Server-side only (not 'use server', so nothing here is a public endpoint).
//
// Event plans Phase 3: the database side of guests (pure rules: guests.ts, links: guest-consent.ts).
// Cross-agent functions (BUILD-PHASE3.md): guestCounts, guestAccessForViewer, promoteWaitlist, bumpGuestSeq.
// Every guest write runs bumpGuestSeq in the same transaction and stamps the guest's changeSeq, so desks can ask
// for "changes since". Emails and phones leave this file only at FULL access (guestForViewer).
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { loadPeople } from '@/lib/tasks/server'
import { viewerRoleOnPlan } from './safeguarding'
import { minorIdsAmong } from './safeguarding-server'
import { publicSignupState } from './coach-events'
import { signupApprovalForPlan } from './coach-events-server'
import { dayKeyInZone, fmtPlanClock, planZone, zonedInstant } from './dates'
import { eventDayKey, displayName } from './server'
import {
  bookedByName, canEditSignup, canUploadGuests, consentGroupKey, countGuests, guestAccessFor, guestForViewer, isGuestTeam, promotionsFor, publicPlaces, signupGroupsOf,
  waitlistHead, waitlistNumbers,
} from './guests'
import { checkAddRequest, consentTokenFor, hashToken, openAddRequest } from './guest-consent'
import type { GuestAccess, GuestCountsDTO, GuestListDTO, PlanViewer, PublicEventDTO, SignupSettingsDTO } from './types'

type Tx = Prisma.TransactionClient

// ---------------------------------------------------------------------------
// Sequence and lock
// ---------------------------------------------------------------------------

/** EventPlan.guestSeq + 1, returned. Call inside the transaction of every guest write and stamp changeSeq with it. */
export async function bumpGuestSeq(tx: Tx, planId: string): Promise<number> {
  const rows = await tx.$queryRaw<{ guestSeq: number }[]>`UPDATE event_plans SET "guestSeq" = "guestSeq" + 1 WHERE id = ${planId} RETURNING "guestSeq"`
  return Number(rows[0]?.guestSeq ?? 0)
}

/** One writer at a time per plan's guest list, so two last-place sign-ups can't both win. Held until commit. */
export async function lockPlanGuests(tx: Tx, planId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`event-guests:${planId}`}))`
}

export async function registeredCount(tx: Tx | typeof prisma, planId: string): Promise<number> {
  return tx.eventGuest.count({ where: { planId, status: 'REGISTERED' } })
}

// ---------------------------------------------------------------------------
// Access
// ---------------------------------------------------------------------------

type TeamRow = { name: string; handlesGuests: boolean; leadId: string; members: { userId: string }[] }

export function guestTeamsOf(teams: TeamRow[]): { leadId: string; memberIds: string[] }[] {
  return teams.filter((t) => isGuestTeam(t)).map((t) => ({ leadId: t.leadId, memberIds: t.members.map((m) => m.userId) }))
}

/** The viewer's guest access on a plan. NONE when they are not on it, are under 18, or the plan is archived (non-admins). */
export async function guestAccessForViewer(planId: string, viewer: PlanViewer): Promise<GuestAccess> {
  if (viewer.isMinor) return 'NONE'
  const plan = await prisma.eventPlan.findUnique({
    where: { id: planId },
    select: { eventLeadId: true, safeguardingLeadId: true, archivedAt: true, teams: { select: { name: true, handlesGuests: true, leadId: true, members: { select: { userId: true } } } } },
  })
  if (!plan) return 'NONE'
  const role = viewerRoleOnPlan({
    viewer,
    eventLeadId: plan.eventLeadId,
    safeguardingLeadId: plan.safeguardingLeadId,
    teams: plan.teams.map((t) => ({ leadId: t.leadId, memberIds: t.members.map((m) => m.userId) })),
  })
  if (!role || (plan.archivedAt && role !== 'ADMIN')) return 'NONE'
  const minors = await minorIdsAmong([viewer.userId])
  return guestAccessFor({ role, viewerId: viewer.userId, guestTeams: guestTeamsOf(plan.teams), minorIds: Array.from(minors) })
}

// ---------------------------------------------------------------------------
// Counts
// ---------------------------------------------------------------------------

/** Distinct adults on the plan: team leads and members, the event lead, the safeguarding lead. */
async function adultsOnDuty(plan: { eventLeadId: string; safeguardingLeadId: string | null; teams: { leadId: string; members: { userId: string }[] }[] }): Promise<number> {
  const ids = new Set<string>([plan.eventLeadId])
  if (plan.safeguardingLeadId) ids.add(plan.safeguardingLeadId)
  for (const t of plan.teams) {
    ids.add(t.leadId)
    for (const m of t.members) ids.add(m.userId)
  }
  const minors = await minorIdsAmong(Array.from(ids))
  return Array.from(ids).filter((id) => !minors.has(id)).length
}

const EMPTY_COUNTS: GuestCountsDTO = {
  capacity: null, registered: 0, waitlisted: 0, adults: 0, minors: 0, consentConfirmed: 0, consentPending: 0, consentMissing: 0, checkedIn: 0,
  minorsCheckedIn: 0, adultsOnDuty: 0, ratioOk: true, priceNote: null, signupOpen: false,
}

/** The only source of guest numbers (Overview, Budget, People, Run of show, Guests, Debrief). Counts only, no names. */
export async function guestCounts(planId: string): Promise<GuestCountsDTO> {
  const plan = await prisma.eventPlan.findUnique({
    where: { id: planId },
    select: {
      guestCapacity: true, guestPriceNote: true, signupOpen: true, eventLeadId: true, safeguardingLeadId: true,
      teams: { select: { leadId: true, members: { select: { userId: true } } } },
    },
  })
  if (!plan) return EMPTY_COUNTS
  const [rows, duty] = await Promise.all([
    prisma.eventGuest.findMany({ where: { planId, status: { not: 'CANCELLED' } }, select: { isMinor: true, status: true, consent: true, checkedInAt: true } }),
    adultsOnDuty(plan),
  ])
  return countGuests(rows, { capacity: plan.guestCapacity, adultsOnDuty: duty, priceNote: plan.guestPriceNote, signupOpen: plan.signupOpen })
}

// ---------------------------------------------------------------------------
// The waiting list
// ---------------------------------------------------------------------------

/** What a promotion needs to email (the caller sends after commit, with sendPromotionEmails in guest-notify.ts). */
export type PromotedGuest = { id: string; consentToken: string | null }
const promotedTokens = new WeakMap<string[], PromotedGuest[]>()

/**
 * Moves waiting-list sign-up groups into free places, in queue order and whole groups only (promotionsFor: a
 * group that doesn't fit yet stays at the head), and returns their ids. Takes the plan's guest lock (reentrant in
 * the same transaction). Under-18s promoted with consent PENDING get a fresh consent request (the 14 days start
 * now): ONE link per consent group (same booker and parent email), held by the first child; the others are
 * confirmed through it, as at sign-up. Read the raw tokens with promotedWithTokens(ids).
 */
export async function promoteWaitlist(tx: Tx, planId: string): Promise<string[]> {
  await lockPlanGuests(tx, planId)
  const plan = await tx.eventPlan.findUnique({ where: { id: planId }, select: { guestCapacity: true } })
  if (!plan) return []
  const [registered, waitlist] = await Promise.all([
    registeredCount(tx, planId),
    tx.eventGuest.findMany({
      where: { planId, status: 'WAITLISTED' },
      select: { id: true, waitlistedAt: true, createdAt: true, isMinor: true, consent: true, consentRequestCount: true, bookedById: true, parentEmail: true },
    }),
  ])
  const ids = promotionsFor({ capacity: plan.guestCapacity, registered, waitlist })
  if (!ids.length) return []
  const byId = new Map(waitlist.map((g) => [g.id, g]))
  const now = new Date()
  const out: PromotedGuest[] = []
  const groupsWithLink = new Set<string>()
  for (const id of ids) {
    const g = byId.get(id)!
    const seq = await bumpGuestSeq(tx, planId)
    const needsConsent = g.isMinor && g.consent === 'PENDING'
    let token: string | null = null
    const data: Prisma.EventGuestUpdateManyMutationInput = { status: 'REGISTERED', promotedAt: now, changeSeq: seq }
    if (needsConsent) {
      const count = g.consentRequestCount + 1
      const key = consentGroupKey(g)
      // The first child of a consent group holds the link; siblings get the request without their own link.
      if (!groupsWithLink.has(key)) {
        groupsWithLink.add(key)
        token = consentTokenFor({ id, consentRequestCount: count, consentRequestedAt: now })
      }
      Object.assign(data, { consentRequestedAt: now, consentRequestCount: count, consentRemindedAt: null, consentTokenHash: token ? hashToken(token) : null })
    }
    const r = await tx.eventGuest.updateMany({ where: { id, status: 'WAITLISTED' }, data })
    if (r.count) out.push({ id, consentToken: token })
  }
  const promoted = out.map((p) => p.id)
  promotedTokens.set(promoted, out)
  return promoted
}

/** The consent tokens made by the promoteWaitlist call that returned `ids` (same array). */
export function promotedWithTokens(ids: string[]): PromotedGuest[] {
  return promotedTokens.get(ids) ?? ids.map((id) => ({ id, consentToken: null }))
}

// ---------------------------------------------------------------------------
// Event facts for pages and emails
// ---------------------------------------------------------------------------

/** "Sat 24 Apr 2027 · 8:30 am CT". The event's startDate stores the wall-clock time as typed (UTC fields). */
export function eventWhen(startDate: Date, zone: string): { eventDay: string; time: string; whenText: string; startsAt: Date } {
  const eventDay = eventDayKey(startDate)
  const time = startDate.toISOString().slice(11, 16)
  const [y, m, d] = eventDay.split('-').map(Number)
  const day = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).replace(/,/g, '')
  return { eventDay, time, whenText: `${day} · ${fmtPlanClock(time, zone, eventDay)}`, startsAt: zonedInstant(eventDay, time, zone) }
}

/** Is sign-up taking new guests right now (open, approved if a coach event, before the closing day and the start)? */
export function signupWindowOpen(plan: { signupOpen: boolean; signupClosesOn: string | null; archivedAt: Date | null }, when: { startsAt: Date }, zone: string, now = new Date()): boolean {
  if (!plan.signupOpen || plan.archivedAt) return false
  if (now >= when.startsAt) return false
  if (plan.signupClosesOn && dayKeyInZone(zone, now) > plan.signupClosesOn) return false
  return true
}

const PUBLIC_PLAN_SELECT = {
  id: true, archivedAt: true, timeZone: true, guestCapacity: true, signupOpen: true, signupSlug: true, signupClosesOn: true, signupIntro: true,
  guestPriceNote: true, minorsWelcome: true, signupApprovedAt: true, eventLeadId: true,
  event: { select: { name: true, startDate: true, location: true, coachUserId: true } },
} satisfies Prisma.EventPlanSelect

export type PublicPlanRow = Prisma.EventPlanGetPayload<{ select: typeof PUBLIC_PLAN_SELECT }>

/** The same plan row by id (the "add to my sign-up" link, QA A1). Null when archived. */
export async function publicPlanById(id: string): Promise<PublicPlanRow | null> {
  if (!id) return null
  const plan = await prisma.eventPlan.findUnique({ where: { id }, select: PUBLIC_PLAN_SELECT })
  return plan && !plan.archivedAt ? plan : null
}

/** The waiting list's rows for queue numbers (QA A4: one number per sign-up group). */
export async function waitlistRows(tx: Tx | typeof prisma, planId: string) {
  return tx.eventGuest.findMany({ where: { planId, status: 'WAITLISTED' }, select: { id: true, waitlistedAt: true, createdAt: true, bookedById: true } })
}

/** A guest's number on the waiting list: their sign-up group's place in the queue (QA A4), or null. */
export async function waitlistNumberOf(tx: Tx | typeof prisma, planId: string, guestId: string): Promise<number | null> {
  return waitlistNumbers(await waitlistRows(tx, planId)).get(guestId) ?? null
}

export async function publicPlanBySlug(slug: string): Promise<PublicPlanRow | null> {
  if (!slug || slug.length > 80) return null
  const plan = await prisma.eventPlan.findUnique({ where: { signupSlug: slug }, select: PUBLIC_PLAN_SELECT })
  return plan && !plan.archivedAt ? plan : null
}

/** The public page's data. Never the event description, never a name or address of anyone. */
export async function publicEventDTO(plan: PublicPlanRow, now = new Date()): Promise<PublicEventDTO> {
  const zone = planZone(plan)
  const when = eventWhen(plan.event.startDate, zone)
  const state = publicSignupState({ open: signupWindowOpen(plan, when, zone, now), approval: signupApprovalForPlan(plan) })
  const [registered, waiting] = await Promise.all([
    registeredCount(prisma, plan.id),
    prisma.eventGuest.count({ where: { planId: plan.id, status: 'WAITLISTED' } }),
  ])
  // QA B5: with anyone waiting, the page says "Full · join the waiting list", never "1 place left".
  const places = publicPlaces(plan.guestCapacity, registered, waiting)
  return {
    slug: plan.signupSlug ?? '',
    eventName: plan.event.name,
    whenText: when.whenText,
    location: plan.event.location,
    intro: plan.signupIntro,
    priceNote: plan.guestPriceNote,
    placesLeft: places.placesLeft,
    full: places.full,
    open: state === 'OPEN',
    minorsWelcome: plan.minorsWelcome,
    comingSoon: state === 'COMING_SOON',
  }
}

/** What every guest email needs about the event, plus the reply-to (the event lead's email, never shown on a page). */
export type EmailEvent = { planId: string; eventName: string; whenText: string; eventDay: string; zone: string; location: string | null; priceNote: string | null; slug: string | null; replyTo: string | null }

export async function emailEventFor(planId: string): Promise<EmailEvent | null> {
  const plan = await prisma.eventPlan.findUnique({
    where: { id: planId },
    select: { id: true, timeZone: true, guestPriceNote: true, signupSlug: true, eventLeadId: true, event: { select: { name: true, startDate: true, location: true } } },
  })
  if (!plan) return null
  const zone = planZone(plan)
  const when = eventWhen(plan.event.startDate, zone)
  const lead = await prisma.user.findUnique({ where: { id: plan.eventLeadId }, select: { email: true } })
  return {
    planId: plan.id, eventName: plan.event.name, whenText: when.whenText, eventDay: when.eventDay, zone, location: plan.event.location,
    priceNote: plan.guestPriceNote, slug: plan.signupSlug, replyTo: lead?.email ?? null,
  }
}

/** "First Last" of the adult who signed this child up, when that adult is not the child's parent (S6), else null. */
export async function bookerNameFor(g: { bookedById: string | null; parentEmail: string | null }): Promise<string | null> {
  if (!g.bookedById) return null
  const b = await prisma.eventGuest.findUnique({ where: { id: g.bookedById }, select: { firstName: true, lastName: true, email: true } })
  return bookedByName(g, b)
}

/** Addresses we must not email (EmailSuppression), lowercased. */
export async function suppressedAmong(emails: (string | null | undefined)[]): Promise<Set<string>> {
  const list = Array.from(new Set(emails.map((e) => (e ?? '').trim().toLowerCase()).filter(Boolean)))
  if (!list.length) return new Set()
  const rows = await prisma.emailSuppression.findMany({ where: { email: { in: list } }, select: { email: true } })
  return new Set(rows.map((r) => r.email.toLowerCase()))
}

// ---------------------------------------------------------------------------
// The Guests tab loader
// ---------------------------------------------------------------------------

/** Where the public page lives. */
export function publicEventUrl(slug: string): string {
  const base = (process.env.APP_URL || process.env.NEXTAUTH_URL || 'http://localhost:3001').replace(/\/+$/, '')
  return `${base}/event/${slug}`
}

/** QA A10: under-18s on the waiting list, free places, and how many the group at the head of the queue needs. */
export type GuestWaitInfo = { minorsWaiting: number; free: number | null; nextGroupSize: number | null }

export type GuestDeskHistoryDTO = { guestId: string; kind: string; outcome: string; at: string; byName: string; note: string | null }

/**
 * The Guests tab for a viewer. Null = not on the plan / no access (the page 404s or redirects).
 * COUNTS gets counts only (guests: []); emails and phones only at FULL.
 * `groups`: guest id -> the other guests on the same sign-up (an adult and the under-18s they brought), for
 * "with Riley" on the waiting list and "cancel their children too" (QA F2, N3). Ids only, no new fields.
 */
export async function loadGuestList(
  planId: string,
  viewer: PlanViewer
): Promise<(GuestListDTO & { eventDay: string; zone: string; history: GuestDeskHistoryDTO[]; canCopyConsentLink: boolean; groups: Record<string, string[]>; waitInfo: GuestWaitInfo }) | null> {
  if (viewer.isMinor) return null
  const plan = await prisma.eventPlan.findUnique({
    where: { id: planId },
    select: {
      ...PUBLIC_PLAN_SELECT,
      safeguardingLeadId: true,
      teams: { select: { name: true, handlesGuests: true, leadId: true, members: { select: { userId: true } } } },
    },
  })
  if (!plan) return null
  const role = viewerRoleOnPlan({
    viewer,
    eventLeadId: plan.eventLeadId,
    safeguardingLeadId: plan.safeguardingLeadId,
    teams: plan.teams.map((t) => ({ leadId: t.leadId, memberIds: t.members.map((m) => m.userId) })),
  })
  if (!role || role === 'MINOR' || (plan.archivedAt && role !== 'ADMIN')) return null
  const guestTeams = guestTeamsOf(plan.teams)
  const access = guestAccessFor({ role, viewerId: viewer.userId, guestTeams, minorIds: [] })
  if (access === 'NONE') return null
  const zone = planZone(plan)
  const when = eventWhen(plan.event.startDate, zone)
  const [counts, waiting] = await Promise.all([
    guestCounts(planId),
    prisma.eventGuest.findMany({ where: { planId, status: 'WAITLISTED' }, select: { id: true, waitlistedAt: true, createdAt: true, bookedById: true, isMinor: true } }),
  ])
  // QA A10: counts only (no names), so COUNTS viewers get them too.
  const head = waitlistHead({ capacity: counts.capacity, registered: counts.registered, waitlist: waiting })
  const waitInfo: GuestWaitInfo = { minorsWaiting: waiting.filter((w) => w.isMinor).length, free: head.free, nextGroupSize: head.nextGroupSize }
  const editSignup = canEditSignup(role)
  const signup: SignupSettingsDTO | null = editSignup
    ? {
        open: plan.signupOpen,
        slug: plan.signupSlug,
        publicUrl: plan.signupSlug ? publicEventUrl(plan.signupSlug) : null,
        capacity: plan.guestCapacity,
        closesOn: plan.signupClosesOn,
        intro: plan.signupIntro,
        priceNote: plan.guestPriceNote,
        minorsWelcome: plan.minorsWelcome,
        approval: signupApprovalForPlan(plan),
      }
    : null
  const deskHref = access === 'FULL' || access === 'DESK' ? `/desk/${planId}` : null
  const base = {
    access, counts, signup, deskHref, eventDay: when.eventDay, zone, waitInfo,
    canAdd: access === 'FULL' || access === 'DESK',
    canUpload: canUploadGuests({ role, viewerId: viewer.userId, guestTeams }),
    canErase: editSignup,
    canExport: access === 'FULL',
    canCopyConsentLink: access === 'FULL',
  }
  if (access === 'COUNTS') return { ...base, guests: [], history: [], groups: {} }

  const rows = await prisma.eventGuest.findMany({ where: { planId }, orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { createdAt: 'asc' }] })
  // QA A4: every member of a waiting sign-up group shows the group's one number.
  const position = waitlistNumbers(rows.filter((r) => r.status === 'WAITLISTED'))
  const [people, suppressed, events] = await Promise.all([
    loadPeople(rows.map((r) => r.checkedInById)),
    suppressedAmong(rows.filter((r) => r.isMinor).map((r) => r.parentEmail)),
    prisma.guestDeskEvent.findMany({ where: { planId, guestId: { not: null } }, orderBy: { receivedAt: 'desc' }, take: 2000 }),
  ])
  const evPeople = await loadPeople(events.map((e) => e.byId))
  const guests = rows.map((r) =>
    guestForViewer(r, access, {
      signedUpOn: dayKeyInZone(zone, r.createdAt),
      waitlistPosition: position.get(r.id) ?? null,
      checkedInByName: r.checkedInById ? displayName(people.get(r.checkedInById)) : null,
      cantEmailParent: !!r.parentEmail && suppressed.has(r.parentEmail.toLowerCase()),
    })
  )
  const history: GuestDeskHistoryDTO[] = events.map((e) => ({
    guestId: e.guestId as string,
    kind: e.kind,
    outcome: e.outcome,
    at: e.happenedAt.toISOString(),
    byName: displayName(evPeople.get(e.byId)),
    note: null, // desk notes may hold free text; not shown
  }))
  return { ...base, guests, history, groups: signupGroupsOf(rows) }
}

// ---------------------------------------------------------------------------
// "Add these children to my sign-up" links (QA A1)
// ---------------------------------------------------------------------------

/**
 * The adult a sealed add-request link points at, when it still works (QA A1). Shared by the page and the action.
 * Server only, never a public action: it returns the adult's details.
 */
export async function addRequestFor(token: string, now = new Date()) {
  const req = openAddRequest(String(token ?? ''))
  if (!req) return { state: 'GONE' as const }
  const adult = await prisma.eventGuest.findUnique({
    where: { consentTokenHash: hashToken(token) },
    select: { id: true, planId: true, isMinor: true, status: true, email: true, phone: true, firstName: true, lastName: true, createdAt: true },
  })
  return checkAddRequest(req, adult, now)
}
