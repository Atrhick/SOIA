'use server'

/**
 * Event plans Phase 3: the PUBLIC guest actions (SPEC P3-4). Called by people without a login, so nothing here
 * reads a session. Every entry point checks the EVENT_PLANNING flag, is rate limited (rateLimited / clientIp),
 * validates with Zod and never reveals whether an address is already on a list. Links carry 64-hex tokens; the
 * database holds only their SHA-256.
 *
 * No revalidatePath here: the staff pages are dynamic (nothing cached to purge), and a revalidation inside a
 * public action re-renders the public page the person is on, which swapped "Thank you, ... confirmed" for
 * "Already confirmed" after the first Confirm.
 */
import crypto from 'crypto'
import type { Prisma } from '@prisma/client'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { clientIp, rateLimited } from '@/lib/get-involved/server'
import { eventPlanningOn } from '@/lib/event-plans/server'
import { planZone } from '@/lib/event-plans/dates'
import { minorsAllowedOnPlan } from '@/lib/event-plans/coach-events-server'
import { publicSignupState } from '@/lib/event-plans/coach-events'
import { signupApprovalForPlan } from '@/lib/event-plans/coach-events-server'
import {
  CANCEL_REASON, COMING_SOON, MINORS_NOT_WELCOME, SIGNUP_CLOSED, addedChildrenPlacement, allIssues, consentGroupKey, dedupeKey, honeypotFilled, placeFor,
  cancelledWords, isOwnChild, signupSchema, waitGroupSize, waitlistGroupCount, waitlistNumbers, type SignupInput,
} from '@/lib/event-plans/guests'
import {
  ADD_LINK_DAYS, TOKEN_RE, consentLinkState, consentTokenFor, hashToken, placeTokenFor, releaseDayKey,
  sealAddRequest,
} from '@/lib/event-plans/guest-consent'
import {
  addRequestFor, bookerNameFor, bumpGuestSeq, emailEventFor, eventWhen, lockPlanGuests, promoteWaitlist, promotedWithTokens, publicPlanById, publicPlanBySlug, registeredCount,
  signupWindowOpen, suppressedAmong, waitlistRows,
} from '@/lib/event-plans/guests-server'
import {
  addChildrenRequestEmail, addLink, adultWithChildrenEmail, alreadySignedUpEmail, childrenAddedEmail, consentConfirmedEmail, consentLink, consentRequestEmail, firstOf,
  namesList, placeCancelledEmail, placeLink, signedUpEmail, signupLink, waitlistEmail,
} from '@/lib/event-plans/guest-emails'
import { noticeConsentLapsed, sendGuestMail, sendPromotionEmails } from '@/lib/event-plans/guest-notify'

const TOO_MANY = 'Too many attempts. Please wait a few minutes and try again.'
const LINK_GONE = 'This link is no longer valid.'
/** S4: the expired consent link never shows anyone's email address. */
const LINK_EXPIRED = 'This link has expired. Reply to the email we sent you, and the event team will send a new link.'

type FormErrors = { error: string; field?: string; errors?: Record<string, string> }

/**
 * QA B1: every accepted sign-up gets the same answer, with no outcome in it (no place / waiting list, no names,
 * no addresses), so the page shows one neutral screen and the response itself tells nothing. The emails carry
 * the outcome.
 */
export type SignupResult = { success: true } | FormErrors
const SIGNED_UP: { success: true } = { success: true }

type Result = { success: true; message?: string } | FormErrors

/** The FormData of the public form as the schema's object (no own email/phone keys for an under-18). */
function signupInputFrom(form: FormData): unknown {
  const s = (k: string) => String(form.get(k) ?? '')
  if (s('age') === 'MINOR') {
    return {
      age: 'MINOR', firstName: s('firstName'), lastName: s('lastName'), parentName: s('parentName'), parentEmail: s('parentEmail'),
      parentPhone: s('parentPhone'), parentKnows: s('parentKnows') === 'on' || s('parentKnows') === 'true',
    }
  }
  if (s('age') !== 'ADULT') return { age: '' }
  let bring: unknown = []
  try {
    bring = JSON.parse(s('bring') || '[]')
  } catch {
    bring = []
  }
  return { age: 'ADULT', firstName: s('firstName'), lastName: s('lastName'), email: s('email'), phone: s('phone'), needs: s('needs'), bring }
}

type NewGuest = {
  id: string
  firstName: string
  lastName: string
  isMinor: boolean
  email: string | null
  phone: string | null
  needs: string | null
  parentName: string | null
  parentEmail: string | null
  parentPhone: string | null
  parentRelationship: string | null
  bookedById: string | null
}

type Existing = {
  id: string
  createdAt: Date
  firstName: string
  lastName: string
  status: 'REGISTERED' | 'WAITLISTED' | 'CANCELLED'
  parentName: string | null
  parentEmail: string | null
}
const EXISTING_SELECT = { id: true, createdAt: true, firstName: true, lastName: true, status: true, parentName: true, parentEmail: true } as const

// ============================================
// Sign-up
// ============================================

/**
 * Every successful sign-up answer takes at least this long (QA A1), so the time it takes never tells whether the
 * email was already on the list (that path writes nothing and emails fewer people). GUEST_SIGNUP_MIN_MS overrides
 * it (tests use 0).
 */
const SIGNUP_MIN_MS = 1500
async function padTo(started: number) {
  const min = Number(process.env.GUEST_SIGNUP_MIN_MS ?? SIGNUP_MIN_MS)
  const wait = (Number.isFinite(min) ? min : SIGNUP_MIN_MS) - (Date.now() - started)
  if (wait > 0) await new Promise((r) => setTimeout(r, wait))
}

type Saved = NewGuest & { consentToken: string | null; duplicateOf: Existing | null }

/**
 * Creates new guests as one sign-up group with one status. Under-18s with a place get their consent request now:
 * one link per consent group (same booker + parent), held by the first child; the token is set on `consentToken`.
 */
async function createGuests(tx: Prisma.TransactionClient, planId: string, list: Saved[], status: 'REGISTERED' | 'WAITLISTED', now: Date) {
  const linked = new Set<string>()
  for (const p of list) {
    const requestNow = p.isMinor && status === 'REGISTERED'
    const group = consentGroupKey(p)
    if (requestNow && !linked.has(group)) {
      linked.add(group)
      p.consentToken = consentTokenFor({ id: p.id, consentRequestCount: 1, consentRequestedAt: now })
    }
    const seq = await bumpGuestSeq(tx, planId)
    await tx.eventGuest.create({
      data: {
        id: p.id, planId, firstName: p.firstName, lastName: p.lastName, isMinor: p.isMinor, email: p.email, phone: p.phone, needs: p.needs,
        status, waitlistedAt: status === 'WAITLISTED' ? now : null, source: 'SIGNUP', bookedById: p.bookedById,
        parentName: p.parentName, parentEmail: p.parentEmail, parentPhone: p.parentPhone, parentRelationship: p.parentRelationship,
        consent: p.isMinor ? 'PENDING' : 'NOT_NEEDED',
        consentRequestedAt: requestNow ? now : null, consentRequestCount: requestNow ? 1 : 0,
        consentTokenHash: p.consentToken ? hashToken(p.consentToken) : null,
        manageTokenHash: hashToken(placeTokenFor({ id: p.id, createdAt: now })),
        dedupeKey: dedupeKey(p), changeSeq: seq, createdAt: now,
      },
    })
  }
}

/**
 * One sign-up form is one group (owner decision 2026-12-10): the adult and the under-18s they bring all get
 * places, or all go on the waiting list together. With anyone already waiting, a new sign-up waits too.
 *
 * QA A1: a sign-up whose email is already on the list changes NOTHING. When it brings new under-18s, the email's
 * owner gets a one-use "Add" link (addChildrenRequestEmail, to the stored address only); only that click attaches
 * the children (confirmAddChildren). Whoever is at the form gets the same neutral answer as every sign-up (QA B1),
 * after the same minimum time, and no typed parent address is emailed before the click.
 */
export async function submitGuestSignup(slug: string, form: FormData): Promise<SignupResult> {
  const started = Date.now()
  const r = await signupInner(slug, form)
  if ('success' in r) await padTo(started)
  return r
}

async function signupInner(slug: string, form: FormData): Promise<SignupResult> {
  if (honeypotFilled(form.get('website'))) return SIGNED_UP
  if (!(await eventPlanningOn())) return { error: SIGNUP_CLOSED }
  const ip = await clientIp()
  if (rateLimited(`ev-signup:${ip}`, 8, 10 * 60_000)) return { error: TOO_MANY }

  const parsed = signupSchema.safeParse(signupInputFrom(form))
  if (!parsed.success) return allIssues(parsed.error)
  const input: SignupInput = parsed.data

  const plan = await publicPlanBySlug(String(slug ?? ''))
  if (!plan) return { error: SIGNUP_CLOSED }
  const zone = planZone(plan)
  const when = eventWhen(plan.event.startDate, zone)
  const state = publicSignupState({ open: signupWindowOpen(plan, when, zone), approval: signupApprovalForPlan(plan) })
  if (state === 'COMING_SOON') return { error: COMING_SOON }
  if (state !== 'OPEN') return { error: SIGNUP_CLOSED }

  const hasMinors = input.age === 'MINOR' || input.bring.length > 0
  if (hasMinors && (!plan.minorsWelcome || (await minorsAllowedOnPlan(plan.id)))) {
    return { error: MINORS_NOT_WELCOME, field: input.age === 'MINOR' ? 'age' : 'bring' }
  }

  // Every address this form would email, rate limited per address (3 an hour).
  const addresses = input.age === 'MINOR' ? [input.parentEmail] : [input.email, ...input.bring.filter((b) => !b.mine).map((b) => b.parentEmail)]
  for (const a of Array.from(new Set(addresses))) if (rateLimited(`ev-signup-to:${a}`, 3, 60 * 60_000)) return { error: TOO_MANY }

  // The people to save, in order (the adult first; out[i + 1] is input.bring[i]).
  const people: NewGuest[] = []
  const uid = () => crypto.randomUUID()
  if (input.age === 'ADULT') {
    const adultId = uid()
    const adultName = `${input.firstName} ${input.lastName}`
    people.push({ id: adultId, firstName: input.firstName, lastName: input.lastName, isMinor: false, email: input.email, phone: input.phone || null, needs: input.needs || null, parentName: null, parentEmail: null, parentPhone: null, parentRelationship: null, bookedById: null })
    for (const b of input.bring) {
      people.push({
        id: uid(), firstName: b.firstName, lastName: b.lastName, isMinor: true, email: null, phone: null, needs: null,
        parentName: b.mine ? adultName : b.parentName, parentEmail: b.mine ? input.email : b.parentEmail, parentPhone: b.mine ? input.phone || null : null,
        parentRelationship: b.mine ? 'Parent' : null, bookedById: adultId,
      })
    }
  } else {
    people.push({
      id: uid(), firstName: input.firstName, lastName: input.lastName, isMinor: true, email: null, phone: null, needs: null,
      parentName: input.parentName, parentEmail: input.parentEmail, parentPhone: input.parentPhone || null, parentRelationship: null, bookedById: null,
    })
  }

  const now = new Date()
  let saved: Saved[]
  // Set inside the transaction (casts keep TypeScript from narrowing them to the first value).
  /** Where the NEW rows went. */
  let status = 'REGISTERED' as 'REGISTERED' | 'WAITLISTED'
  /** The new group's number on the waiting list (QA A4: numbers count groups). */
  let position = 0
  type AddReq = { token: string; outcome: 'PLACE' | 'WAIT_WITH_YOU' | 'WAITLIST'; position: number | null; names: string[]; own: string[]; others: string[]; groupSize: number }
  let request = null as AddReq | null
  try {
    saved = await prisma.$transaction(async (tx) => {
      await lockPlanGuests(tx, plan.id)
      const registered = await registeredCount(tx, plan.id)
      const waiting = await tx.eventGuest.count({ where: { planId: plan.id, status: 'WAITLISTED' } })
      const waitRows = await waitlistRows(tx, plan.id)
      const numbers = waitlistNumbers(waitRows)
      const groupCount = waitlistGroupCount(waitRows)
      const out: Saved[] = []
      for (const p of people) {
        const key = dedupeKey(p)
        const existing = key
          ? await tx.eventGuest.findFirst({ where: { planId: plan.id, dedupeKey: key }, select: EXISTING_SELECT })
          : null
        out.push({ ...p, consentToken: null, duplicateOf: existing })
      }
      position = groupCount + 1

      const adultOnFile = input.age === 'ADULT' ? out[0].duplicateOf : null
      if (adultOnFile && input.age === 'ADULT') {
        // QA A1: the email is on the list. Nothing is saved; new under-18s wait for the owner's click.
        const newIdx = input.bring.map((_, i) => i).filter((i) => !out[i + 1].duplicateOf)
        if (newIdx.length) {
          const fits = addedChildrenPlacement({ adultStatus: adultOnFile.status, capacity: plan.guestCapacity, registered, waiting, size: newIdx.length })
          const outcome = adultOnFile.status === 'WAITLISTED' ? 'WAIT_WITH_YOU' : fits === 'REGISTERED' ? 'PLACE' : 'WAITLIST'
          const kids = newIdx.map((i) => {
            const b = input.bring[i]
            return { firstName: b.firstName, lastName: b.lastName, mine: b.mine, parentName: b.mine ? '' : b.parentName, parentEmail: b.mine ? '' : b.parentEmail }
          })
          const token = sealAddRequest({
            v: 1, planId: plan.id, adultId: adultOnFile.id, email: input.email, iat: now.getTime(),
            by: { firstName: input.firstName, lastName: input.lastName }, kids,
          })
          // One live request per adult: a newer one replaces the older link.
          await tx.eventGuest.updateMany({ where: { id: adultOnFile.id, isMinor: false, status: { not: 'CANCELLED' } }, data: { consentTokenHash: hashToken(token) } })
          // QA D2: own vs another parent's by the parent email the child WILL have (the tick only picks that email),
          // so a child ticked "not mine" but given the signer's own email is theirs too.
          const ownKid = (b: (typeof input.bring)[number]) => isOwnChild({ email: input.email }, { parentEmail: b.mine ? input.email : b.parentEmail })
          const asked = newIdx.map((i) => input.bring[i])
          request = {
            token, outcome, names: kids.map((k) => k.firstName),
            own: asked.filter(ownKid).map((b) => b.firstName), others: asked.filter((b) => !ownKid(b)).map((b) => b.firstName),
            position: outcome === 'WAIT_WITH_YOU' ? numbers.get(adultOnFile.id) ?? null : outcome === 'WAITLIST' ? groupCount + 1 : null,
            // QA B7: the whole group they would wait as (the adult's waiting group plus these children).
            groupSize: (outcome === 'WAIT_WITH_YOU' ? Math.max(1, waitGroupSize(waitRows, adultOnFile.id)) : 0) + kids.length,
          }
        }
        return out
      }
      const fresh = out.filter((p) => !p.duplicateOf)
      // The whole group gets places, or the whole group waits.
      status = placeFor({ capacity: plan.guestCapacity, registered, waiting, size: fresh.length })
      await createGuests(tx, plan.id, fresh, status, now)
      return out
    })
  } catch (error) {
    console.error('[GUESTS] sign-up failed', error)
    return { error: 'Something went wrong. Please try again.' }
  }

  const releaseDay = releaseDayKey({ requestedAt: now, eventDay: when.eventDay, zone })
  const placeOf = (g: { id: string; createdAt: Date }) => placeLink(placeTokenFor(g))

  if (input.age === 'ADULT') {
    const adult = saved[0]
    const kids = saved.slice(1)
    // The same answer whether or not anyone was already on the list (QA A1), and whatever the outcome (QA B1).
    const result: SignupResult = SIGNED_UP
    const ev = await emailEventFor(plan.id)
    if (!ev) return result
    // Under-18s already on the list (S8): their parent gets "already signed up", only at the address on file.
    const dupKidsMail = async () => {
      const dupByParent = new Map<string, Existing[]>()
      for (const k of kids) {
        if (!k.duplicateOf || !k.duplicateOf.parentEmail) continue
        const to = k.duplicateOf.parentEmail.trim().toLowerCase()
        if (adult.duplicateOf && to === input.email) continue // the owner's own email covers this sign-up
        dupByParent.set(to, [...(dupByParent.get(to) ?? []), k.duplicateOf])
      }
      for (const [to, list] of Array.from(dupByParent.entries())) {
        await sendGuestMail(to, alreadySignedUpEmail({ first: firstOf(list[0].parentName), childFirst: namesList(list.map((x) => x.firstName)), event: ev, placeUrl: placeOf(list[0]) }), ev.replyTo)
      }
    }

    if (adult.duplicateOf) {
      // QA A1: only the address on file hears about it (input.email IS that address: it matched). Stored names
      // are fine here; nothing goes to any parent address typed on the form until the owner clicks "Add".
      const onFile = adult.duplicateOf
      const req = request as AddReq | null
      if (req) {
        await sendGuestMail(input.email, addChildrenRequestEmail({
          first: onFile.firstName, childFirsts: req.names, event: ev, addUrl: addLink(req.token), outcome: req.outcome, position: req.position,
          own: req.own, others: req.others, linkDays: ADD_LINK_DAYS, groupSize: req.groupSize,
        }), ev.replyTo)
      } else {
        await sendGuestMail(input.email, alreadySignedUpEmail({ first: onFile.firstName, event: ev, placeUrl: placeOf(onFile) }), ev.replyTo)
      }
      await dupKidsMail()
      return result
    }

    const newKids = kids.filter((k) => !k.duplicateOf)
    const mine = newKids.filter((k) => isOwnChild({ email: input.email }, k))
    const others = newKids.filter((k) => !isOwnChild({ email: input.email }, k))
    const adultPlace = placeOf({ id: adult.id, createdAt: now })
    const mineToken = mine.find((k) => k.consentToken)?.consentToken ?? null
    if (status === 'REGISTERED' && mine.length && mineToken) {
      await sendGuestMail(input.email, adultWithChildrenEmail({ first: input.firstName, childFirsts: mine.map((k) => k.firstName), event: ev, consentUrl: consentLink(mineToken), placeUrl: adultPlace, releaseDay, waitlisted: false }), ev.replyTo)
    } else if (status === 'WAITLISTED') {
      // QA B6/B7: the group is everyone on this form (Pia on Ned's form too); the adult confirms only for their own.
      await sendGuestMail(input.email, waitlistEmail({
        first: input.firstName, event: ev, position, placeUrl: adultPlace, childFirsts: newKids.map((k) => k.firstName), confirmFor: mine.map((k) => k.firstName),
        groupSize: 1 + newKids.length,
      }), ev.replyTo)
    } else {
      await sendGuestMail(input.email, signedUpEmail({ first: input.firstName, event: ev, placeUrl: adultPlace }), ev.replyTo)
    }
    // Children with another parent: one email per parent, naming the adult who signed them up as TYPED (S6, A1).
    await mailOtherParents(others, status, { by: `${input.firstName} ${input.lastName}`, ev, releaseDay, position, now, groupSize: 1 + newKids.length })
    await dupKidsMail()
    return result
  }

  const child = saved[0]
  const ev = await emailEventFor(plan.id)
  if (ev) {
    if (child.duplicateOf) {
      // S8: "already signed up", to the parent address on file (it matched the typed one), by the name on file.
      await sendGuestMail(child.duplicateOf.parentEmail ?? input.parentEmail, alreadySignedUpEmail({ first: firstOf(child.duplicateOf.parentName) || firstOf(input.parentName), childFirst: child.duplicateOf.firstName, event: ev, placeUrl: placeOf(child.duplicateOf) }), ev.replyTo)
    } else if (status === 'REGISTERED' && child.consentToken) {
      await sendGuestMail(input.parentEmail, consentRequestEmail({ parentFirst: firstOf(input.parentName), childFirst: input.firstName, event: ev, consentUrl: consentLink(child.consentToken), releaseDay }), ev.replyTo)
    } else {
      await sendGuestMail(input.parentEmail, waitlistEmail({ first: firstOf(input.parentName), childFirst: input.firstName, event: ev, position, placeUrl: placeOf({ id: child.id, createdAt: now }) }), ev.replyTo)
    }
  }
  return SIGNED_UP
}

/**
 * Consent requests (or "on the waiting list") to the parents of children another adult brought: one email per
 * parent address. `by` is the adult's name as typed on that form, never a stored one (QA A1).
 */
async function mailOtherParents(
  others: Saved[],
  status: 'REGISTERED' | 'WAITLISTED',
  ctx: { by: string; ev: NonNullable<Awaited<ReturnType<typeof emailEventFor>>>; releaseDay: string; position: number; now: Date; groupSize: number }
) {
  const byParent = new Map<string, Saved[]>()
  for (const k of others) byParent.set(k.parentEmail as string, [...(byParent.get(k.parentEmail as string) ?? []), k])
  for (const [parentEmail, list] of Array.from(byParent.entries())) {
    const names = namesList(list.map((k) => k.firstName))
    const token = list.find((k) => k.consentToken)?.consentToken
    if (status === 'REGISTERED' && token) {
      await sendGuestMail(parentEmail, consentRequestEmail({ parentFirst: firstOf(list[0].parentName), childFirst: names, count: list.length, event: ctx.ev, consentUrl: consentLink(token), releaseDay: ctx.releaseDay, bookedBy: ctx.by }), ctx.ev.replyTo)
    } else if (status === 'WAITLISTED') {
      await sendGuestMail(parentEmail, waitlistEmail({ first: firstOf(list[0].parentName), childFirst: names, event: ctx.ev, position: ctx.position, placeUrl: placeLink(placeTokenFor({ id: list[0].id, createdAt: ctx.now })), bookedBy: ctx.by, groupSize: ctx.groupSize }), ctx.ev.replyTo)
    }
  }
}

// ============================================
// "Add these children to my sign-up" (QA A1)
// ============================================

const ADD_EXPIRED = 'This link has expired. To add them, sign up again on the event page with the same email, and we will send a new link.'

export type AddChildrenResult =
  | {
      success: true
      status: 'REGISTERED' | 'WAITLISTED'
      names: string[]
      own: string[]
      others: string[]
      position: number | null
      /** QA B7: everyone now waiting on this sign-up (0 with places); `adultWaiting`: the reader waits too. */
      groupSize: number
      adultWaiting: boolean
      already?: boolean
    }
  | { error: string; expired?: boolean }

/**
 * The email's owner chose "Add". Only now are the children attached: they join the adult's sign-up and follow
 * the group rules (consent request now with a place, or waiting with the group). The link works once.
 */
export async function confirmAddChildren(token: string): Promise<AddChildrenResult> {
  if (!(await eventPlanningOn())) return { error: LINK_GONE }
  if (rateLimited(`ev-place:${await clientIp()}`, 20, 10 * 60_000)) return { error: TOO_MANY }
  const found = await addRequestFor(token)
  if (found.state === 'EXPIRED') return { error: ADD_EXPIRED, expired: true }
  if (found.state !== 'OK') return { error: LINK_GONE }
  const { req, adult } = found
  const plan = await publicPlanById(req.planId)
  if (!plan) return { error: LINK_GONE }
  const zone = planZone(plan)
  const when = eventWhen(plan.event.startDate, zone)
  const state = publicSignupState({ open: signupWindowOpen(plan, when, zone), approval: signupApprovalForPlan(plan) })
  if (state !== 'OPEN') return { error: SIGNUP_CLOSED }
  if (!plan.minorsWelcome || (await minorsAllowedOnPlan(plan.id))) return { error: MINORS_NOT_WELCOME }

  const now = new Date()
  const adultName = `${adult.firstName} ${adult.lastName}`.trim()
  const people: Saved[] = req.kids.map((k) => ({
    id: crypto.randomUUID(), firstName: k.firstName, lastName: k.lastName, isMinor: true, email: null, phone: null, needs: null,
    parentName: k.mine ? adultName : k.parentName, parentEmail: k.mine ? (adult.email as string).trim().toLowerCase() : k.parentEmail,
    parentPhone: k.mine ? adult.phone : null, parentRelationship: k.mine ? 'Parent' : null, bookedById: adult.id,
    consentToken: null, duplicateOf: null,
  }))
  let status = 'REGISTERED' as 'REGISTERED' | 'WAITLISTED'
  let position = null as number | null
  let groupSize = 0
  let adultWaiting = false
  let fresh: Saved[] = []
  const claimed = await prisma.$transaction(async (tx) => {
    await lockPlanGuests(tx, plan.id)
    // One use: the link's hash is cleared as it is used; a second click (or a newer request) finds nothing.
    const claim = await tx.eventGuest.updateMany({ where: { id: adult.id, consentTokenHash: hashToken(token), status: { not: 'CANCELLED' } }, data: { consentTokenHash: null } })
    if (!claim.count) return false
    const me = await tx.eventGuest.findUnique({ where: { id: adult.id }, select: { status: true } })
    if (!me || me.status === 'CANCELLED') return false
    for (const p of people) {
      const key = dedupeKey(p)
      const existing = key ? await tx.eventGuest.findFirst({ where: { planId: plan.id, dedupeKey: key }, select: EXISTING_SELECT }) : null
      if (!existing) fresh.push(p)
    }
    if (!fresh.length) return true
    const registered = await registeredCount(tx, plan.id)
    const waiting = await tx.eventGuest.count({ where: { planId: plan.id, status: 'WAITLISTED' } })
    status = addedChildrenPlacement({ adultStatus: me.status, capacity: plan.guestCapacity, registered, waiting, size: fresh.length })
    await createGuests(tx, plan.id, fresh, status, now)
    if (status === 'WAITLISTED') {
      const rows = await waitlistRows(tx, plan.id)
      position = waitlistNumbers(rows).get(fresh[0].id) ?? null
      groupSize = waitGroupSize(rows, fresh[0].id)
      adultWaiting = me.status === 'WAITLISTED'
    }
    await tx.auditLog.create({ data: { userId: null, action: 'GUEST_CHILDREN_ADDED', entityType: 'EventGuest', entityId: adult.id, details: JSON.stringify({ planId: plan.id, added: fresh.length }) } })
    return true
  })
  if (!claimed) return { error: LINK_GONE }
  const own = fresh.filter((k) => isOwnChild(adult, k))
  const others = fresh.filter((k) => !isOwnChild(adult, k))
  const result: AddChildrenResult = {
    success: true, status, names: fresh.map((k) => k.firstName), own: own.map((k) => k.firstName), others: others.map((k) => k.firstName), position,
    groupSize, adultWaiting, ...(fresh.length ? {} : { already: true }),
  }
  if (!fresh.length) return result
  const ev = await emailEventFor(plan.id)
  if (ev) {
    const releaseDay = releaseDayKey({ requestedAt: now, eventDay: when.eventDay, zone })
    const mineToken = own.find((k) => k.consentToken)?.consentToken ?? null
    await sendGuestMail(adult.email, childrenAddedEmail({
      first: adult.firstName, own: own.map((k) => k.firstName), others: others.map((k) => k.firstName), event: ev,
      placeUrl: placeLink(placeTokenFor(adult)), consentUrl: status === 'REGISTERED' && mineToken ? consentLink(mineToken) : null, releaseDay,
      waitlisted: status === 'WAITLISTED', position: position ?? 0, groupSize, adultWaiting,
    }), ev.replyTo)
    // Parents typed on the form hear only names typed on that form (QA A1).
    await mailOtherParents(others, status, { by: `${req.by.firstName} ${req.by.lastName}`.trim(), ev, releaseDay, position: position ?? 0, now, groupSize })
  }
  return result
}

// ============================================
// Consent
// ============================================

async function guestByConsentToken(token: string) {
  if (!TOKEN_RE.test(String(token ?? ''))) return null
  return prisma.eventGuest.findUnique({
    where: { consentTokenHash: hashToken(token) },
    include: { plan: { select: { id: true, timeZone: true, archivedAt: true, event: { select: { startDate: true } } } } },
  })
}

/** The guest the link points at, plus the siblings it covers (children an adult signed up together, same parent email). */
async function consentGroup(g: { id: string; planId: string; bookedById: string | null; parentEmail: string | null }) {
  if (!g.bookedById || !g.parentEmail) return [g.id]
  const rows = await prisma.eventGuest.findMany({
    where: { planId: g.planId, bookedById: g.bookedById, parentEmail: { equals: g.parentEmail, mode: 'insensitive' }, consent: 'PENDING', status: 'REGISTERED', consentRequestedAt: { not: null } },
    select: { id: true, consentTokenHash: true },
  })
  // Siblings with their own (newer) link are confirmed through that link instead.
  return Array.from(new Set([g.id, ...rows.filter((r) => r.id === g.id || !r.consentTokenHash).map((r) => r.id)]))
}

const consentSchema = z
  .object({
    pickupName: z.string().trim().min(2, 'Please enter who will collect them').max(120),
    pickupPhone: z.string().trim().max(40).optional().default(''),
    photoConsent: z.enum(['yes', 'no'], { message: 'Please choose yes or no for photos' }),
    needs: z.string().trim().max(300, 'Keep it under 300 characters').optional().default(''),
    relationship: z.enum(['Parent', 'Legal guardian']),
    signature: z.string().trim().min(2, 'Please type your full name to sign').max(120),
    agree: z.literal(true, { message: 'Please tick that you are their parent or legal guardian and agree' }),
  })
  .refine((v) => !v.pickupPhone || /^[+()\d\s.\-]{7,40}$/.test(v.pickupPhone), { message: 'Please enter a full phone number, or leave it empty', path: ['pickupPhone'] })

export async function confirmGuestConsent(token: string, form: FormData): Promise<Result & { already?: boolean }> {
  if (!(await eventPlanningOn())) return { error: LINK_GONE }
  if (rateLimited(`ev-consent:${await clientIp()}`, 20, 10 * 60_000)) return { error: TOO_MANY }
  const s = (k: string) => String(form.get(k) ?? '')
  const parsed = consentSchema.safeParse({
    pickupName: s('pickupName'), pickupPhone: s('pickupPhone'), photoConsent: s('photoConsent'), needs: s('needs'),
    relationship: s('relationship') || 'Parent', signature: s('signature'), agree: s('agree') === 'on' || s('agree') === 'true',
  })
  if (!parsed.success) return allIssues(parsed.error)
  const g = await guestByConsentToken(token)
  // The hash stays after confirming (no longer usable: the write needs PENDING), so a second click reads "Already confirmed".
  if (!g || g.plan.archivedAt) return { error: LINK_GONE }
  const zone = planZone(g.plan)
  const when = eventWhen(g.plan.event.startDate, zone)
  const state = consentLinkState(g, { now: new Date(), eventDay: when.eventDay, zone })
  if (state === 'ALREADY') return { success: true, already: true }
  if (state === 'EXPIRED') return { error: LINK_EXPIRED }
  if (state !== 'CONFIRM') return { error: LINK_GONE }

  const ids = await consentGroup(g)
  const v = parsed.data
  const now = new Date()
  const confirmed = await prisma.$transaction(async (tx) => {
    const seq = await bumpGuestSeq(tx, g.planId)
    const main = await tx.eventGuest.updateMany({
      where: { id: g.id, consentTokenHash: hashToken(token), consent: 'PENDING', status: 'REGISTERED' },
      data: {
        consent: 'CONFIRMED', consentConfirmedAt: now, consentSignature: v.signature, parentRelationship: v.relationship,
        pickupName: v.pickupName, pickupPhone: v.pickupPhone || null, photoConsent: v.photoConsent === 'yes', ...(v.needs ? { needs: v.needs } : {}), changeSeq: seq,
      },
    })
    if (!main.count) return 0
    const others = ids.filter((id) => id !== g.id)
    if (others.length) {
      await tx.eventGuest.updateMany({
        where: { id: { in: others }, consent: 'PENDING', status: 'REGISTERED', consentTokenHash: null },
        data: {
          consent: 'CONFIRMED', consentConfirmedAt: now, consentSignature: v.signature, parentRelationship: v.relationship,
          pickupName: v.pickupName, pickupPhone: v.pickupPhone || null, photoConsent: v.photoConsent === 'yes', ...(v.needs ? { needs: v.needs } : {}), changeSeq: seq,
        },
      })
    }
    await tx.auditLog.create({ data: { userId: null, action: 'GUEST_CONSENT_CONFIRMED', entityType: 'EventGuest', entityId: g.id, details: JSON.stringify({ planId: g.planId, guests: ids.length }) } })
    return 1
  })
  if (!confirmed) return { success: true, already: true }

  const ev = await emailEventFor(g.planId)
  if (ev) {
    const kids = await prisma.eventGuest.findMany({ where: { id: { in: ids }, consent: 'CONFIRMED' }, select: { firstName: true } })
    const placeUrl = placeLink(placeTokenFor(g))
    await sendGuestMail(g.parentEmail, consentConfirmedEmail({ parentFirst: firstOf(g.parentName), childFirsts: kids.map((k) => k.firstName), pickup: v.pickupName, event: ev, placeUrl }), ev.replyTo)
  }
  return { success: true }
}

/** "No, remove [child]'s details": deletes the child (and the siblings on the same link), frees the places. */
export async function declineGuestConsent(token: string): Promise<Result> {
  if (!(await eventPlanningOn())) return { error: LINK_GONE }
  if (rateLimited(`ev-consent:${await clientIp()}`, 20, 10 * 60_000)) return { error: TOO_MANY }
  const g = await guestByConsentToken(token)
  if (!g || g.consent !== 'PENDING' || g.status === 'CANCELLED') return { error: LINK_GONE }
  const ids = await consentGroup(g)
  // Named in the safeguarding notice (by first name only), read before the rows go.
  const lapsed = await prisma.eventGuest.findMany({ where: { id: { in: ids }, consent: 'PENDING' }, select: { id: true, firstName: true } })
  let promoted: string[] = []
  const deleted = await prisma.$transaction(async (tx) => {
    await lockPlanGuests(tx, g.planId)
    await bumpGuestSeq(tx, g.planId)
    const r = await tx.eventGuest.deleteMany({ where: { id: { in: ids }, consent: 'PENDING' } })
    if (!r.count) return 0
    promoted = await promoteWaitlist(tx, g.planId)
    await tx.auditLog.create({ data: { userId: null, action: 'GUEST_CONSENT_DECLINED', entityType: 'EventGuest', entityId: g.id, details: JSON.stringify({ planId: g.planId, deleted: r.count }) } })
    return r.count
  })
  if (!deleted) return { error: LINK_GONE }
  await noticeConsentLapsed(g.planId, lapsed.length ? lapsed : [{ id: g.id, firstName: g.firstName }], 'declined')
  await sendPromotionEmails(g.planId, promotedWithTokens(promoted))
  return { success: true }
}

// ============================================
// "My place"
// ============================================

async function guestByPlaceToken(token: string) {
  if (!TOKEN_RE.test(String(token ?? ''))) return null
  const g = await prisma.eventGuest.findUnique({ where: { manageTokenHash: hashToken(token) }, include: { plan: { select: { archivedAt: true, timeZone: true, event: { select: { startDate: true } } } } } })
  return g && !g.plan.archivedAt ? g : null
}

/**
 * Cancel my place (and the under-18s I signed up with me). Frees the places and moves the waiting list up. The
 * answer names who was cancelled, and a confirmation email goes out, as staff cancels do (QA A11).
 */
export async function cancelMyPlace(token: string): Promise<Result> {
  if (!(await eventPlanningOn())) return { error: LINK_GONE }
  if (rateLimited(`ev-place:${await clientIp()}`, 20, 10 * 60_000)) return { error: TOO_MANY }
  const g = await guestByPlaceToken(token)
  if (!g) return { error: LINK_GONE }
  if (g.status === 'CANCELLED') return { success: true, message: 'This place is already cancelled.' }
  const now = new Date()
  let promoted: string[] = []
  type Gone = { id: string; firstName: string; isMinor: boolean; parentEmail: string | null; parentName: string | null }
  let gone: Gone[] = []
  await prisma.$transaction(async (tx) => {
    await lockPlanGuests(tx, g.planId)
    const where = { planId: g.planId, OR: [{ id: g.id }, ...(g.isMinor ? [] : [{ bookedById: g.id }])], status: { not: 'CANCELLED' as const } }
    gone = await tx.eventGuest.findMany({ where, select: { id: true, firstName: true, isMinor: true, parentEmail: true, parentName: true }, orderBy: { createdAt: 'asc' } })
    const seq = await bumpGuestSeq(tx, g.planId)
    await tx.eventGuest.updateMany({
      where: { ...where, id: { in: gone.map((x) => x.id) } },
      data: { status: 'CANCELLED', cancelledAt: now, cancelledReason: CANCEL_REASON.GUEST, consentTokenHash: null, dedupeKey: null, changeSeq: seq },
    })
    promoted = await promoteWaitlist(tx, g.planId)
    await tx.auditLog.create({ data: { userId: null, action: 'GUEST_CANCELLED_BY_GUEST', entityType: 'EventGuest', entityId: g.id, details: JSON.stringify({ planId: g.planId, cancelled: gone.length }) } })
  })
  const kids = gone.filter((x) => x.id !== g.id && x.isMinor)
  // Every child is named in the adult's email (QA B6); a child with another parent: that parent is told too.
  // QA C1: "another parent" = the child's parent email isn't the booker's. parentRelationship never decides it:
  // Lu confirming consent for Pia sets it to "Parent", and Lu must still hear that Ned cancelled Pia's place.
  const others = kids.filter((k) => !isOwnChild(g, k))
  try {
    const ev = await emailEventFor(g.planId)
    if (ev) {
      const signupUrl = ev.slug ? signupLink(ev.slug) : null
      if (g.isMinor) {
        await sendGuestMail(g.parentEmail, placeCancelledEmail({ first: firstOf(g.parentName), childFirst: g.firstName, event: ev, byYou: true, signupUrl }), ev.replyTo)
      } else {
        // QA B6: the adult's email names every child on their sign-up form; another parent is also told.
        await sendGuestMail(g.email, placeCancelledEmail({ first: g.firstName, childFirst: null, event: ev, alsoChildren: kids.map((k) => k.firstName), byYou: true, signupUrl }), ev.replyTo)
        for (const k of others) await sendGuestMail(k.parentEmail, placeCancelledEmail({ first: firstOf(k.parentName), childFirst: k.firstName, event: ev }), ev.replyTo)
      }
    }
  } catch (error) {
    console.error('[GUESTS] self-cancel email failed', error)
  }
  await sendPromotionEmails(g.planId, promotedWithTokens(promoted))
  return { success: true, message: cancelledWords(g.isMinor, g.firstName, kids.map((k) => k.firstName)) }
}

const pickupSchema = z.object({
  pickupName: z.string().trim().min(2, 'Please enter who will collect them').max(120),
  pickupPhone: z.string().trim().max(40).refine((v) => !v || /^[+()\d\s.\-]{7,40}$/.test(v), 'Please enter a full phone number, or leave it empty'),
})

/** A parent changes who collects their child (confirmed under-18s only). */
export async function updatePickup(token: string, form: FormData): Promise<Result> {
  if (!(await eventPlanningOn())) return { error: LINK_GONE }
  if (rateLimited(`ev-place:${await clientIp()}`, 20, 10 * 60_000)) return { error: TOO_MANY }
  const parsed = pickupSchema.safeParse({ pickupName: String(form.get('pickupName') ?? ''), pickupPhone: String(form.get('pickupPhone') ?? '') })
  if (!parsed.success) return allIssues(parsed.error)
  const g = await guestByPlaceToken(token)
  if (!g || !g.isMinor || g.status === 'CANCELLED') return { error: LINK_GONE }
  if (g.consent !== 'CONFIRMED') return { error: 'Confirm consent first: the confirm email asks who will collect them.' }
  await prisma.$transaction(async (tx) => {
    const seq = await bumpGuestSeq(tx, g.planId)
    await tx.eventGuest.updateMany({ where: { id: g.id, status: { not: 'CANCELLED' } }, data: { pickupName: parsed.data.pickupName, pickupPhone: parsed.data.pickupPhone || null, changeSeq: seq } })
    await tx.auditLog.create({ data: { userId: null, action: 'GUEST_PICKUP_CHANGED', entityType: 'EventGuest', entityId: g.id, details: JSON.stringify({ planId: g.planId }) } })
  })
  return { success: true }
}

/** From the parent's "my place" page: send the consent email again (a new link; the old one stops working). */
export async function resendMyConsent(token: string): Promise<Result> {
  if (!(await eventPlanningOn())) return { error: LINK_GONE }
  if (rateLimited(`ev-place:${await clientIp()}`, 20, 10 * 60_000)) return { error: TOO_MANY }
  const g = await guestByPlaceToken(token)
  if (!g || !g.isMinor || g.status !== 'REGISTERED' || g.consent !== 'PENDING' || !g.parentEmail) return { error: LINK_GONE }
  if (rateLimited(`ev-resend:${g.id}`, 3, 60 * 60_000)) return { error: TOO_MANY }
  if ((await suppressedAmong([g.parentEmail])).size) return { error: "We can't email this address. Reply to an earlier email from the event team for help." }
  const now = new Date()
  const count = g.consentRequestCount + 1
  const raw = consentTokenFor({ id: g.id, consentRequestCount: count, consentRequestedAt: now })
  await prisma.$transaction(async (tx) => {
    const seq = await bumpGuestSeq(tx, g.planId)
    await tx.eventGuest.updateMany({
      where: { id: g.id, consent: 'PENDING', status: 'REGISTERED' },
      data: { consentTokenHash: hashToken(raw), consentRequestedAt: now, consentRequestCount: count, consentRemindedAt: null, changeSeq: seq },
    })
  })
  const ev = await emailEventFor(g.planId)
  if (ev) {
    const releaseDay = releaseDayKey({ requestedAt: now, eventDay: ev.eventDay, zone: ev.zone })
    const bookedBy = await bookerNameFor(g)
    await sendGuestMail(g.parentEmail, consentRequestEmail({ parentFirst: firstOf(g.parentName), childFirst: g.firstName, event: ev, consentUrl: consentLink(raw), releaseDay, bookedBy }), ev.replyTo)
  }
  return { success: true, message: 'Sent. Check your inbox for the new link.' }
}
