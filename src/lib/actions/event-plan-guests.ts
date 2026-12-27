'use server'

// Event plans Phase 3: staff actions on the guest list (SPEC P3-3 "Actions", P3-5).
// Each action: the EVENT_PLANNING flag, planViewerFromSession, plan access (loadPlanAccess), guest access worked
// out on the server (guestAccessFor), minors and view-as refused, Zod, an audit row (entity EventGuest, actions
// GUEST_*), revalidatePath. Nobody can mark consent confirmed by hand (P3-13 Q1). Every guest write bumps the
// plan's guestSeq in the same transaction so the Check-in desks pick it up.

import { refuseIfPaused } from '@/lib/coach-path/paused'
import crypto from 'crypto'
import { Prisma } from '@prisma/client'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { eventPlanningOn, loadPlanAccess, planViewerFromSession, type PlanAccess } from '@/lib/event-plans/server'
import { minorIdsAmong } from '@/lib/event-plans/safeguarding-server'
import { minorsAllowedOnPlan } from '@/lib/event-plans/coach-events-server'
import { planZone } from '@/lib/event-plans/dates'
import {
  CANCEL_REASON, OVER_CAPACITY_FULL_ONLY, SLUG_RE, addGuestPlacement, addGuestSchema, canEditSignup, canOverrideCapacity, canUploadGuests, dedupeKey, firstIssue,
  guestAccessFor, isOwnChild, normEmail, placeFor, slugifyEvent,
} from '@/lib/event-plans/guests'
import { buildCsvPreview, guestsToCsv, CSV_MAX_BYTES } from '@/lib/event-plans/guests-csv'
import { consentTokenFor, hashToken, placeTokenFor, releaseDayKey } from '@/lib/event-plans/guest-consent'
import {
  bookerNameFor, bumpGuestSeq, emailEventFor, guestTeamsOf, loadGuestList, lockPlanGuests, promoteWaitlist, promotedWithTokens, registeredCount, suppressedAmong,
} from '@/lib/event-plans/guests-server'
import { consentLink, consentRequestEmail, firstOf } from '@/lib/event-plans/guest-emails'
import { eraseGuestNotices, scrubLegacyLapsedNotices, sendCancelledByStaffEmail, sendGuestMail, sendPromotionEmails } from '@/lib/event-plans/guest-notify'
import type { ActionResult, CsvImportPreview, GuestAccess, PlanViewer, PlanViewerRole } from '@/lib/event-plans/types'

// ============================================
// Shared (copied from the top of src/lib/actions/event-plans.ts, as BUILD-PHASE3 asks)
// ============================================

const NOT_FOUND = 'That plan is not available. Reload the page and try again.'
const NO_RIGHTS = 'You can’t change the guest list.'
const GUEST_GONE = 'That guest is no longer on the list. Reload the page.'

function fail(error: string, field?: string): { ok: false; error: string; field?: string } {
  return field ? { ok: false, error, field } : { ok: false, error }
}

function revalidate(planId: string) {
  for (const r of ['admin', 'coach', 'ambassador']) revalidatePath(`/${r}/plans/${planId}`, 'layout')
}

async function audit(userId: string, action: string, entityType: string, entityId: string, details: Record<string, unknown>) {
  await prisma.auditLog.create({ data: { userId, action, entityType, entityId, details: JSON.stringify(details) } })
}

type GuestGate =
  | { ok: true; viewer: PlanViewer; access: PlanAccess; role: PlanViewerRole; guestAccess: GuestAccess; guestTeams: { leadId: string; memberIds: string[] }[] }
  | { ok: false; error: string }

/** Flag on, signed in, not viewing as someone, an adult on the plan with at least `need` guest access. */
async function guestGate(planId: string, need: 'MANAGE' | 'FULL' | 'SIGNUP' | 'UPLOAD'): Promise<GuestGate> {
  { const paused = await refuseIfPaused(); if (paused) return fail(paused) } // Pause (Release 3)
  if (!(await eventPlanningOn())) return fail('Event plans are turned off.')
  const viewer = await planViewerFromSession()
  if (!viewer) return fail('Unauthorized')
  if (viewer.isImpersonating) return fail('Not available while viewing as another user')
  if (viewer.isMinor) return fail(NO_RIGHTS)
  const access = await loadPlanAccess(planId, viewer)
  if (!access) return fail(NOT_FOUND)
  const { role, plan } = access
  if (role === 'MINOR') return fail(NO_RIGHTS)
  const guestTeams = guestTeamsOf(plan.teams)
  const minors = await minorIdsAmong([viewer.userId])
  const guestAccess = guestAccessFor({ role, viewerId: viewer.userId, guestTeams, minorIds: Array.from(minors) })
  const allowed =
    need === 'FULL' ? guestAccess === 'FULL'
      : need === 'MANAGE' ? guestAccess === 'FULL' || guestAccess === 'DESK'
        : need === 'SIGNUP' ? canEditSignup(role)
          : canUploadGuests({ role, viewerId: viewer.userId, guestTeams })
  if (!allowed) return fail(NO_RIGHTS)
  return { ok: true, viewer, access, role, guestAccess, guestTeams }
}

/** The guest and its plan's gate. */
async function guestAndGate(guestId: string, need: 'MANAGE' | 'FULL' | 'SIGNUP') {
  const g = await prisma.eventGuest.findUnique({ where: { id: guestId } })
  if (!g) return { gate: fail(GUEST_GONE) as GuestGate, guest: null }
  return { gate: await guestGate(g.planId, need), guest: g }
}

// ============================================
// Sign-up settings (admin, event lead)
// ============================================

const settingsSchema = z
  .object({
    open: z.boolean(),
    capacity: z.number().int().min(1, 'Places must be at least 1').max(100_000).nullable(),
    closesOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a closing day').nullable(),
    intro: z.string().trim().max(2000, 'Keep the intro under 2,000 characters').nullable(),
    priceNote: z.string().trim().max(200, 'Keep the price note under 200 characters').nullable(),
    minorsWelcome: z.boolean(),
  })
  .strict()

export async function saveSignupSettings(planId: string, input: z.input<typeof settingsSchema>): Promise<ActionResult<{ slug: string | null }> & { field?: string }> {
  const parsed = settingsSchema.safeParse(input)
  if (!parsed.success) { const i = firstIssue(parsed.error); return fail(i.error, i.field) }
  const gate = await guestGate(String(planId), 'SIGNUP')
  if (!gate.ok) return gate
  const v = parsed.data
  const plan = await prisma.eventPlan.findUnique({ where: { id: planId }, select: { signupSlug: true, guestCapacity: true, event: { select: { name: true } } } })
  if (!plan) return fail(NOT_FOUND)

  // The public link is made from the event name the first time sign-up opens.
  let slug = plan.signupSlug
  if (!slug && v.open) {
    const base = slugifyEvent(plan.event.name)
    for (let i = 0; i < 20 && !slug; i++) {
      const candidate = i === 0 ? base : `${base}-${i + 1}${i > 5 ? crypto.randomInt(10, 99) : ''}`
      if (!SLUG_RE.test(candidate)) continue
      const taken = await prisma.eventPlan.findUnique({ where: { signupSlug: candidate }, select: { id: true } })
      if (!taken) slug = candidate
    }
    if (!slug) return fail('Could not make a sign-up link. Try again.')
  }

  let promoted: string[] = []
  try {
    await prisma.$transaction(async (tx) => {
      await tx.eventPlan.update({
        where: { id: planId },
        data: {
          signupOpen: v.open, signupSlug: slug, guestCapacity: v.capacity, signupClosesOn: v.closesOn, signupIntro: v.intro || null,
          guestPriceNote: v.priceNote || null, minorsWelcome: v.minorsWelcome,
        },
      })
      // More places (or no limit): the waiting list moves up.
      if (v.capacity === null || (plan.guestCapacity !== null && v.capacity > plan.guestCapacity)) promoted = await promoteWaitlist(tx, planId)
    })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return fail('That sign-up link is taken. Try again.')
    throw error
  }
  await audit(gate.viewer.userId, 'GUEST_SIGNUP_SETTINGS', 'EventPlan', planId, { ...v, intro: v.intro ? '(set)' : null, slug })
  revalidate(planId)
  await sendPromotionEmails(planId, promotedWithTokens(promoted))
  return { ok: true, data: { slug } }
}

// ============================================
// Add, edit, cancel, erase
// ============================================

/** New consent request for an under-18: a new token (the old link dies), PENDING, the 14 days start now. */
async function issueConsent(tx: Prisma.TransactionClient, g: { id: string; planId: string; consentRequestCount: number }, now: Date): Promise<string> {
  const count = g.consentRequestCount + 1
  const raw = consentTokenFor({ id: g.id, consentRequestCount: count, consentRequestedAt: now })
  const seq = await bumpGuestSeq(tx, g.planId)
  await tx.eventGuest.update({
    where: { id: g.id },
    data: { consent: 'PENDING', consentTokenHash: hashToken(raw), consentRequestedAt: now, consentRequestCount: count, consentRemindedAt: null, changeSeq: seq },
  })
  return raw
}

async function emailConsentRequest(
  g: { planId: string; parentEmail: string | null; parentName: string | null; firstName: string; bookedById?: string | null },
  raw: string,
  now: Date
) {
  const ev = await emailEventFor(g.planId)
  if (!ev || !g.parentEmail) return false
  const releaseDay = releaseDayKey({ requestedAt: now, eventDay: ev.eventDay, zone: ev.zone })
  const bookedBy = await bookerNameFor({ bookedById: g.bookedById ?? null, parentEmail: g.parentEmail })
  return sendGuestMail(g.parentEmail, consentRequestEmail({ parentFirst: firstOf(g.parentName), childFirst: g.firstName, event: ev, consentUrl: consentLink(raw), releaseDay, bookedBy }), ev.replyTo)
}

export async function addGuest(planId: string, input: z.input<typeof addGuestSchema>): Promise<ActionResult<{ id: string; status: string }> & { field?: string }> {
  const parsed = addGuestSchema.safeParse(input)
  if (!parsed.success) { const i = firstIssue(parsed.error); return fail(i.error, i.field) }
  const gate = await guestGate(String(planId), 'MANAGE')
  if (!gate.ok) return gate
  const v = parsed.data
  // QA N1: skipping the waiting list is FULL access only, whatever the form sent.
  if (v.overCapacity && !canOverrideCapacity(gate.guestAccess)) return fail(OVER_CAPACITY_FULL_ONLY, 'overCapacity')
  if (v.isMinor) {
    const block = await minorsAllowedOnPlan(planId)
    if (block) return fail(block, 'isMinor')
  }
  const key = dedupeKey(v)
  const now = new Date()
  const newId = crypto.randomUUID()
  const capacity = gate.access.plan.guestCapacity
  const sendConsent = v.isMinor && !!v.parentEmail && v.sendConsentNow
  let raw: string | null = null
  let status: 'REGISTERED' | 'WAITLISTED' = 'REGISTERED'
  try {
    await prisma.$transaction(async (tx) => {
      await lockPlanGuests(tx, planId)
      if (key && (await tx.eventGuest.findFirst({ where: { planId, dedupeKey: key }, select: { id: true } }))) {
        throw new DuplicateGuest()
      }
      const registered = await registeredCount(tx, planId)
      const waiting = await tx.eventGuest.count({ where: { planId, status: 'WAITLISTED' } })
      // Nobody skips the waiting list, unless FULL staff tick "Add even though the event is full" (QA N1).
      const placed = addGuestPlacement({ access: gate.guestAccess, overCapacity: v.overCapacity, capacity, registered, waiting })
      if ('error' in placed) throw new OverCapacityRefused()
      status = placed.status
      const seq = await bumpGuestSeq(tx, planId)
      await tx.eventGuest.create({
        data: {
          id: newId, planId, firstName: v.firstName, lastName: v.lastName, isMinor: v.isMinor,
          email: v.isMinor ? null : v.email || null, phone: v.isMinor ? null : v.phone || null, needs: v.needs || null,
          status, waitlistedAt: status === 'WAITLISTED' ? now : null, source: 'ADDED', addedById: gate.viewer.userId,
          parentName: v.isMinor ? v.parentName || null : null, parentEmail: v.isMinor ? v.parentEmail || null : null, parentPhone: v.isMinor ? v.parentPhone || null : null,
          consent: v.isMinor ? (sendConsent ? 'PENDING' : 'MISSING') : 'NOT_NEEDED',
          manageTokenHash: hashToken(placeTokenFor({ id: newId, createdAt: now })), dedupeKey: key, changeSeq: seq, createdAt: now,
        },
      })
      if (sendConsent && status === 'REGISTERED') raw = await issueConsent(tx, { id: newId, planId, consentRequestCount: 0 }, now)
    })
  } catch (error) {
    if (error instanceof OverCapacityRefused) return fail(OVER_CAPACITY_FULL_ONLY, 'overCapacity')
    if (error instanceof DuplicateGuest || (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) {
      return fail(v.isMinor ? 'This under-18 is already on the guest list with that parent email.' : 'Someone with this email is already on the guest list.', v.isMinor ? 'parentEmail' : 'email')
    }
    throw error
  }
  await audit(gate.viewer.userId, 'GUEST_ADDED', 'EventGuest', newId, { planId, isMinor: v.isMinor, status, overCapacity: v.overCapacity })
  revalidate(planId)
  if (raw) await emailConsentRequest({ planId, parentEmail: v.parentEmail, parentName: v.parentName, firstName: v.firstName }, raw, now)
  return { ok: true, data: { id: newId, status } }
}

class DuplicateGuest extends Error {}
class OverCapacityRefused extends Error {}

const updateSchema = z
  .object({
    firstName: z.string().trim().min(1, 'Please enter a first name').max(60),
    lastName: z.string().trim().min(1, 'Please enter a last name').max(60),
    needs: z.string().trim().max(300, 'Keep it under 300 characters').optional().default(''),
    pickupName: z.string().trim().max(120).optional(),
    // FULL only (DESK never sees them, so it can't change them):
    email: z.string().trim().toLowerCase().max(200).optional(),
    phone: z.string().trim().max(40).optional(),
    parentName: z.string().trim().max(120).optional(),
    parentEmail: z.string().trim().toLowerCase().max(200).optional(),
    parentPhone: z.string().trim().max(40).optional(),
  })
  .strict()

export async function updateGuest(guestId: string, input: z.input<typeof updateSchema>): Promise<ActionResult & { field?: string }> {
  const parsed = updateSchema.safeParse(input)
  if (!parsed.success) { const i = firstIssue(parsed.error); return fail(i.error, i.field) }
  const { gate, guest } = await guestAndGate(String(guestId), 'MANAGE')
  if (!gate.ok || !guest) return gate.ok ? fail(GUEST_GONE) : gate
  const v = parsed.data
  const full = gate.guestAccess === 'FULL'
  const data: Prisma.EventGuestUpdateInput = { firstName: v.firstName, lastName: v.lastName, needs: v.needs || null }
  if (guest.isMinor && v.pickupName !== undefined && guest.consent === 'CONFIRMED') data.pickupName = v.pickupName || null
  if (full) {
    for (const [k, val] of [['email', v.email], ['parentEmail', v.parentEmail]] as const) {
      if (val && !z.string().email().safeParse(val).success) return fail('Please enter a valid email, or leave it empty', k)
    }
    if (!guest.isMinor) {
      if (v.email !== undefined) {
        data.email = v.email || null
        // QA B3: an adult's consentTokenHash holds a pending "Add these children" link, sealed to the OLD address.
        // Any change of address kills it for good, so changing the address back can't revive the old link.
        if (normEmail(v.email) !== normEmail(guest.email)) data.consentTokenHash = null
      }
      if (v.phone !== undefined) data.phone = v.phone || null
    } else {
      if (v.parentName !== undefined) data.parentName = v.parentName || null
      if (v.parentPhone !== undefined) data.parentPhone = v.parentPhone || null
      // A new parent address: the old consent link dies; consent is missing again unless already confirmed.
      if (v.parentEmail !== undefined && (v.parentEmail || null) !== (guest.parentEmail ?? null) && guest.consent !== 'CONFIRMED') {
        Object.assign(data, { parentEmail: v.parentEmail || null, consent: 'MISSING', consentTokenHash: null, consentRequestedAt: null })
      }
    }
  }
  const nextKey = dedupeKey({
    isMinor: guest.isMinor,
    email: (data.email as string | null | undefined) ?? guest.email,
    parentEmail: (data.parentEmail as string | null | undefined) ?? guest.parentEmail,
    firstName: v.firstName,
    lastName: v.lastName,
  })
  try {
    await prisma.$transaction(async (tx) => {
      const seq = await bumpGuestSeq(tx, guest.planId)
      await tx.eventGuest.update({ where: { id: guest.id }, data: { ...data, dedupeKey: guest.status === 'CANCELLED' ? null : nextKey, changeSeq: seq } })
    })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return fail('Someone with these details is already on the guest list.', guest.isMinor ? 'parentEmail' : 'email')
    throw error
  }
  await audit(gate.viewer.userId, 'GUEST_UPDATED', 'EventGuest', guest.id, { planId: guest.planId, fields: Object.keys(data) })
  revalidate(guest.planId)
  return { ok: true }
}

/**
 * Staff remove someone: CANCELLED ("Removed by staff"), G8, the waiting list moves up. `withChildren` (an adult
 * only, QA N3): the under-18s they signed up go too, except any already checked in. Every child cancelled with
 * them is named in the adult's G8 (QA B6); a child with another parent also gets their own G8 to that parent.
 */
export async function cancelGuest(guestId: string, opts: { notify?: boolean; withChildren?: boolean } = {}): Promise<ActionResult<{ cancelled: number }>> {
  const { gate, guest } = await guestAndGate(String(guestId), 'MANAGE')
  if (!gate.ok || !guest) return gate.ok ? fail(GUEST_GONE) : gate
  if (guest.status === 'CANCELLED') return { ok: true, data: { cancelled: 0 } }
  if (guest.checkedInAt) return fail('This guest is already checked in. Sign them out at the Check-in desk instead.')
  const children = opts.withChildren && !guest.isMinor
    ? await prisma.eventGuest.findMany({
        where: { planId: guest.planId, bookedById: guest.id, status: { not: 'CANCELLED' }, checkedInAt: null },
        select: { id: true, firstName: true, parentEmail: true },
        orderBy: { createdAt: 'asc' },
      })
    : []
  const now = new Date()
  let promoted: string[] = []
  let cancelled = 0
  await prisma.$transaction(async (tx) => {
    await lockPlanGuests(tx, guest.planId)
    const seq = await bumpGuestSeq(tx, guest.planId)
    const r = await tx.eventGuest.updateMany({
      where: { planId: guest.planId, id: { in: [guest.id, ...children.map((c) => c.id)] }, status: { not: 'CANCELLED' }, checkedInAt: null },
      data: { status: 'CANCELLED', cancelledAt: now, cancelledReason: CANCEL_REASON.STAFF, consentTokenHash: null, dedupeKey: null, changeSeq: seq },
    })
    cancelled = r.count
    promoted = await promoteWaitlist(tx, guest.planId)
  })
  await audit(gate.viewer.userId, 'GUEST_CANCELLED', 'EventGuest', guest.id, { planId: guest.planId, children: children.length })
  revalidate(guest.planId)
  if (opts.notify !== false) {
    const ev = await emailEventFor(guest.planId)
    // QA C1: own child = parent email matches the adult's (trimmed, lower-cased); parentRelationship never decides it.
    const own = children.filter((c) => isOwnChild(guest, c))
    // QA B6: the group is everyone on the sign-up form, so the adult's email names every child cancelled with them.
    await sendCancelledByStaffEmail(guest.id, ev, children.map((c) => c.firstName))
    for (const c of children) if (!own.includes(c)) await sendCancelledByStaffEmail(c.id, ev)
  }
  await sendPromotionEmails(guest.planId, promotedWithTokens(promoted))
  return { ok: true, data: { cancelled } }
}

/** Hard delete (admin, event lead). The desk history goes with it (Cascade). */
export async function eraseGuest(guestId: string): Promise<ActionResult> {
  const { gate, guest } = await guestAndGate(String(guestId), 'SIGNUP')
  if (!gate.ok || !guest) return gate.ok ? fail(GUEST_GONE) : gate
  let promoted: string[] = []
  await prisma.$transaction(async (tx) => {
    await lockPlanGuests(tx, guest.planId)
    await bumpGuestSeq(tx, guest.planId)
    await tx.eventGuest.deleteMany({ where: { id: guest.id } })
    promoted = await promoteWaitlist(tx, guest.planId)
  })
  // The in-app notices about this guest name them: they go too, the "parent consent not given" one included
  // (per guest since QA N7; older per-plan notices lose this child's entry).
  await eraseGuestNotices(guest.planId, [guest.id], { planWide: false }).catch((e) => console.error('[GUESTS] notice erase failed', e))
  if (guest.isMinor) await scrubLegacyLapsedNotices(guest.planId, guest.firstName).catch((e) => console.error('[GUESTS] notice erase failed', e))
  await audit(gate.viewer.userId, 'GUEST_ERASED', 'EventGuest', guest.id, { planId: guest.planId })
  revalidate(guest.planId)
  await sendPromotionEmails(guest.planId, promotedWithTokens(promoted))
  return { ok: true }
}

// ============================================
// Consent requests (never a hand confirmation)
// ============================================

async function consentTarget(guestId: string, need: 'MANAGE' | 'FULL') {
  const { gate, guest } = await guestAndGate(String(guestId), need)
  if (!gate.ok || !guest) return { error: gate.ok ? GUEST_GONE : gate.error }
  if (!guest.isMinor) return { error: 'Only under-18 guests need a parent’s consent.' }
  if (guest.status !== 'REGISTERED') return { error: 'Consent is asked once the guest has a place.' }
  if (guest.consent === 'CONFIRMED') return { error: 'A parent already confirmed.' }
  if (!guest.parentEmail) return { error: 'Add the parent’s email first.' }
  const block = await minorsAllowedOnPlan(guest.planId)
  if (block) return { error: block }
  return { gate: gate as Extract<GuestGate, { ok: true }>, guest }
}

export async function resendGuestConsent(guestId: string): Promise<ActionResult> {
  const t = await consentTarget(guestId, 'MANAGE')
  if ('error' in t) return fail(t.error as string)
  const { gate, guest } = t
  if ((await suppressedAmong([guest.parentEmail])).size) return fail('We can’t email this parent. Call them, or ask a lead to copy the consent link for them.')
  const now = new Date()
  const raw = await prisma.$transaction((tx) => issueConsent(tx, guest, now))
  await audit(gate.viewer.userId, 'GUEST_CONSENT_RESENT', 'EventGuest', guest.id, { planId: guest.planId })
  revalidate(guest.planId)
  const sent = await emailConsentRequest(guest, raw, now)
  return sent ? { ok: true } : fail('The link was renewed, but the email could not be sent. Try again in a moment.')
}

/** FULL only: a fresh consent link to read out or text to a parent we can't email. The old link stops working. */
export async function copyGuestConsentLink(guestId: string): Promise<ActionResult<{ url: string }>> {
  const t = await consentTarget(guestId, 'FULL')
  if ('error' in t) return fail(t.error as string)
  const { gate, guest } = t
  const raw = await prisma.$transaction((tx) => issueConsent(tx, guest, new Date()))
  await audit(gate.viewer.userId, 'GUEST_CONSENT_LINK_COPIED', 'EventGuest', guest.id, { planId: guest.planId })
  revalidate(guest.planId)
  return { ok: true, data: { url: consentLink(raw) } }
}

// ============================================
// Upload and export
// ============================================

const csvInput = z.object({ fileName: z.string().trim().min(1).max(200), text: z.string().max(CSV_MAX_BYTES + 1024) }).strict()

async function previewFor(planId: string, text: string) {
  const [keys, registered, minorsError, plan, waiting] = await Promise.all([
    prisma.eventGuest.findMany({ where: { planId, dedupeKey: { not: null } }, select: { dedupeKey: true } }),
    registeredCount(prisma, planId),
    minorsAllowedOnPlan(planId),
    prisma.eventPlan.findUnique({ where: { id: planId }, select: { guestCapacity: true } }),
    prisma.eventGuest.count({ where: { planId, status: 'WAITLISTED' } }),
  ])
  return buildCsvPreview(text, { existingKeys: new Set(keys.map((k) => k.dedupeKey as string)), capacity: plan?.guestCapacity ?? null, registered, minorsError, waiting })
}

export async function previewGuestCsv(planId: string, input: z.input<typeof csvInput>): Promise<ActionResult<CsvImportPreview>> {
  const parsed = csvInput.safeParse(input)
  if (!parsed.success) return fail('Pick a CSV file of up to 1 MB.')
  const gate = await guestGate(String(planId), 'UPLOAD')
  if (!gate.ok) return gate
  const p = await previewFor(planId, parsed.data.text)
  if (p.fatal) return fail(p.fatal)
  const { fatal: _fatal, ...preview } = p
  return { ok: true, data: preview }
}

/** Saves the OK rows (duplicates and errors skipped). Under-18s: MISSING, or PENDING + email when sendConsent. */
export async function importGuestCsv(
  planId: string,
  input: z.input<typeof csvInput> & { sendConsent?: boolean }
): Promise<ActionResult<{ added: number; skipped: number; waitlisted: number }>> {
  const sendConsent = input?.sendConsent === true
  const parsed = csvInput.safeParse({ fileName: input?.fileName, text: input?.text })
  if (!parsed.success) return fail('Pick a CSV file of up to 1 MB.')
  const gate = await guestGate(String(planId), 'UPLOAD')
  if (!gate.ok) return gate
  const p = await previewFor(planId, parsed.data.text)
  if (p.fatal) return fail(p.fatal)
  const rows = p.rows.filter((r) => !r.error && !r.duplicate)
  if (!rows.length) return fail('There are no new guests to add in this file.')
  const now = new Date()
  const toEmail: { id: string; raw: string; parentEmail: string | null; parentName: string | null; firstName: string }[] = []
  let added = 0
  let waitlisted = 0
  const batchId = crypto.randomUUID()
  await prisma.$transaction(
    async (tx) => {
      await lockPlanGuests(tx, planId)
      await tx.guestImportBatch.create({ data: { id: batchId, planId, fileName: parsed.data.fileName, rows: p.rows.length, added: 0, skipped: 0, createdById: gate.viewer.userId } })
      let registered = await registeredCount(tx, planId)
      let waiting = await tx.eventGuest.count({ where: { planId, status: 'WAITLISTED' } })
      const capacity = gate.access.plan.guestCapacity
      for (const r of rows) {
        const key = dedupeKey(r)
        if (key && (await tx.eventGuest.findFirst({ where: { planId, dedupeKey: key }, select: { id: true } }))) continue
        const status = placeFor({ capacity, registered, waiting })
        if (status === 'REGISTERED') registered++
        else { waitlisted++; waiting++ }
        const gid = crypto.randomUUID()
        const seq = await bumpGuestSeq(tx, planId)
        const pending = r.isMinor && sendConsent && !!r.parentEmail
        await tx.eventGuest.create({
          data: {
            id: gid, planId, firstName: r.firstName, lastName: r.lastName, isMinor: r.isMinor, email: r.email, phone: r.phone, needs: r.needs,
            status, waitlistedAt: status === 'WAITLISTED' ? now : null, source: 'UPLOAD', addedById: gate.viewer.userId, importBatchId: batchId,
            parentName: r.parentName, parentEmail: r.parentEmail, parentPhone: r.parentPhone,
            consent: r.isMinor ? (pending ? 'PENDING' : 'MISSING') : 'NOT_NEEDED',
            manageTokenHash: hashToken(placeTokenFor({ id: gid, createdAt: now })), dedupeKey: key, changeSeq: seq, createdAt: now,
          },
        })
        if (pending && status === 'REGISTERED') {
          const raw = await issueConsent(tx, { id: gid, planId, consentRequestCount: 0 }, now)
          toEmail.push({ id: gid, raw, parentEmail: r.parentEmail, parentName: r.parentName, firstName: r.firstName })
        }
        added++
      }
      await tx.guestImportBatch.update({ where: { id: batchId }, data: { added, skipped: p.rows.length - added } })
    },
    { timeout: 60_000 }
  )
  await audit(gate.viewer.userId, 'GUEST_IMPORTED', 'GuestImportBatch', batchId, { planId, added, skipped: p.rows.length - added, waitlisted, sendConsent })
  revalidate(planId)
  if (toEmail.length) {
    const suppressed = await suppressedAmong(toEmail.map((t) => t.parentEmail))
    for (const t of toEmail) if (t.parentEmail && !suppressed.has(t.parentEmail)) await emailConsentRequest({ planId, ...t }, t.raw, now)
  }
  return { ok: true, data: { added, skipped: p.rows.length - added, waitlisted } }
}

/** FULL only: the list as CSV text (formula-looking cells escaped). */
export async function exportGuestsCsv(planId: string): Promise<ActionResult<{ csv: string; fileName: string }>> {
  const gate = await guestGate(String(planId), 'FULL')
  if (!gate.ok) return gate
  const list = await loadGuestList(planId, gate.viewer)
  if (!list || list.access !== 'FULL') return fail(NO_RIGHTS)
  await audit(gate.viewer.userId, 'GUEST_EXPORTED', 'EventPlan', planId, { rows: list.guests.length })
  const zone = planZone(gate.access.plan)
  const day = new Date().toLocaleDateString('en-CA', { timeZone: zone })
  return { ok: true, data: { csv: guestsToCsv(list.guests), fileName: `guests-${day}.csv` } }
}
