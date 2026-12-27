// Server-side only (not 'use server', so nothing here is a public endpoint).
//
// Event plans Phase 3: the Check-in desk's database side (SPEC P3-7, P3-7a). Pure rules: desk.ts.
// - deskGate: the flag, the session, plan access, FULL or DESK, not a minor, not view-as; and the wipe decision.
// - buildDeskSnapshot: the list a desk device downloads (DeskGuest only: no emails, parent phone for under-18s).
// - applyDeskOps: one transaction per batch under the plan's guest lock, ops in the order received, a
//   GuestDeskEvent for every op, guestSeq bumped for every applied op.
import { pausedRefusalFor } from '@/lib/coach-path/paused'
import type { Prisma } from '@prisma/client'
import { auth } from '@/lib/auth'
import { prisma, withPushTag } from '@/lib/prisma'
import { loadPeople } from '@/lib/tasks/server'
import { stripContactText, viewerRoleOnPlan } from './safeguarding'
import { minorIdsAmong } from './safeguarding-server'
import { minorsAllowedOnPlan } from './coach-events-server'
import { eventDayKey, eventPlanningOn, channelPageFor, displayName, planViewerFromSession } from './server'
import { planZone } from './dates'
import { guestAccessFor, isGuestTeam } from './guests'
import { bumpGuestSeq, emailEventFor, lockPlanGuests } from './guests-server'
import { consentTokenFor, hashToken, placeTokenFor, releaseDayKey } from './guest-consent'
import { consentLink, consentRequestEmail, firstOf } from './guest-emails'
import { sendGuestMail } from './guest-notify'
import { planPathFor } from './notify'
import { getRunOfShow } from './ros-server'
import {
  applyDeskOp, canUseDesk, clampOpTime, consentNoticeKey, deskCounts, deskGuestFrom, deskJobs, deskOpensAt, deskPurgeDecision, deskRunOfShow, opFloor,
  walkUpDedupeKey, walkUpFloor, type DeskRosRow, type DeskServerGuest, type WalkUpCreate,
} from './desk'
import type { DeskGuest, DeskJob, DeskOp, DeskOpOutcome, DeskSnapshot, DeskSyncResponse, PlanViewer, PlanViewerRole } from './types'

/**
 * The snapshot plus the viewer's own guest-team channel (local to DESK; not guest data) and the event day's run of
 * show (QA F10: the "Run of show" tab, offline too; only what the run-of-show page shows this viewer).
 */
export type DeskSnapshotWire = DeskSnapshot & { teamChannelHref: string | null; runOfShow: DeskRosRow[] }

const PLAN_SELECT = {
  id: true,
  eventLeadId: true,
  safeguardingLeadId: true,
  channelId: true,
  archivedAt: true,
  timeZone: true,
  deskPurgeAfterDays: true,
  guestSeq: true,
  event: { select: { name: true, startDate: true } },
  teams: {
    select: { id: true, name: true, handlesGuests: true, leadId: true, channelId: true, members: { select: { userId: true, supervisorId: true } } },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] as Prisma.PlanTeamOrderByWithRelationInput[],
  },
} as const

type DeskPlan = NonNullable<Awaited<ReturnType<typeof loadDeskPlan>>>

async function loadDeskPlan(planId: string) {
  return prisma.eventPlan.findUnique({ where: { id: planId }, select: PLAN_SELECT })
}

export type DeskContext = {
  plan: DeskPlan
  viewer: PlanViewer
  role: PlanViewerRole
  access: 'FULL' | 'DESK'
  zone: string
  eventDay: string
  purge: boolean
  purgeAfter: string
  cutoff: Date
}

/**
 * unauthorized: no session (401). not-found: 404; `purge` tells a device that may hold this plan's list to wipe
 * it (signed in, but the plan is gone or the person has no desk access any more). The flag being off and
 * view-as are plain 404s with no wipe: the device keeps its queue and its own clock still wipes it.
 * ok: may use the desk; `purge` says whether the list is past its time (ops are still accepted up to `cutoff`).
 */
export type DeskGate = { kind: 'unauthorized' } | { kind: 'not-found'; purge: boolean } | { kind: 'ok'; ctx: DeskContext }

export async function deskGate(planId: string, now: Date = new Date()): Promise<DeskGate> {
  if (!(await eventPlanningOn())) return { kind: 'not-found', purge: false }
  const session = await auth()
  if (!session?.user?.id) return { kind: 'unauthorized' }
  const viewer = await planViewerFromSession()
  if (!viewer) return { kind: 'not-found', purge: true }
  if (viewer.isImpersonating) return { kind: 'not-found', purge: false }
  // Pause (Release 3): a paused coach can't run the desk (nothing is wiped; it comes back when the pause ends).
  if (await pausedRefusalFor(session.user)) return { kind: 'not-found', purge: false }

  const plan = await loadDeskPlan(planId)
  if (!plan) return { kind: 'not-found', purge: true }
  // The role ignores the archive on purpose: an archived plan answers with a wipe, not a silent 404.
  const role = viewerRoleOnPlan({
    viewer,
    eventLeadId: plan.eventLeadId,
    safeguardingLeadId: plan.safeguardingLeadId,
    teams: plan.teams.map((t) => ({ leadId: t.leadId, memberIds: t.members.map((m) => m.userId) })),
  })
  if (!role) return { kind: 'not-found', purge: true }
  const guestTeams = plan.teams.filter((t) => isGuestTeam(t)).map((t) => ({ leadId: t.leadId, memberIds: t.members.map((m) => m.userId) }))
  const access = guestAccessFor({ role, viewerId: viewer.userId, guestTeams, minorIds: viewer.isMinor ? [viewer.userId] : [] })
  const gate = { access, isMinor: viewer.isMinor, isImpersonating: viewer.isImpersonating }
  if (!canUseDesk(gate)) return { kind: 'not-found', purge: true }

  const zone = planZone(plan)
  const eventDay = eventDayKey(plan.event.startDate)
  const decision = deskPurgeDecision({ now, eventDay, deskPurgeAfterDays: plan.deskPurgeAfterDays, zone, archivedAt: plan.archivedAt })
  return {
    kind: 'ok',
    ctx: { plan, viewer, role, access: gate.access, zone, eventDay, purge: decision.purge, purgeAfter: decision.purgeAfter, cutoff: decision.cutoff },
  }
}

// ============================================
// The page shell (no guest data)
// ============================================

export type DeskShellDTO = {
  planId: string
  eventName: string
  eventDay: string
  timeZone: string
  viewer: { id: string; firstName: string }
  safeguardingLeadName: string | null
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] || name

/** What the server-rendered desk page holds: the plan id, event name and day, the viewer's first name, the safeguarding lead. */
export async function deskShell(ctx: DeskContext): Promise<DeskShellDTO> {
  const people = await loadPeople([ctx.viewer.userId, ctx.plan.safeguardingLeadId])
  return {
    planId: ctx.plan.id,
    eventName: ctx.plan.event.name,
    eventDay: ctx.eventDay,
    timeZone: ctx.zone,
    viewer: { id: ctx.viewer.userId, firstName: firstName(displayName(people.get(ctx.viewer.userId))) },
    safeguardingLeadName: ctx.plan.safeguardingLeadId ? displayName(people.get(ctx.plan.safeguardingLeadId)) : null,
  }
}

// ============================================
// Guests as a desk sees them
// ============================================

const GUEST_SELECT = {
  id: true,
  firstName: true,
  lastName: true,
  isMinor: true,
  status: true,
  consent: true,
  parentPhone: true,
  pickupName: true,
  photoConsent: true,
  needs: true,
  checkedInAt: true,
  checkedInById: true,
  checkedInOpId: true,
  checkedOutAt: true,
} as const

async function deskGuests(where: { planId: string; id?: { in: string[] }; changeSeq?: { gt: number } }): Promise<DeskGuest[]> {
  const rows = await prisma.eventGuest.findMany({ where, select: GUEST_SELECT, orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }] })
  const people = await loadPeople(rows.map((r) => r.checkedInById))
  return rows.map((r) => deskGuestFrom(r, r.checkedInById ? firstName(displayName(people.get(r.checkedInById))) : null))
}

async function serverCounts(planId: string): Promise<{ registered: number; checkedIn: number }> {
  const [registered, checkedIn] = await Promise.all([
    prisma.eventGuest.count({ where: { planId, status: 'REGISTERED' } }),
    prisma.eventGuest.count({ where: { planId, checkedInAt: { not: null } } }),
  ])
  return { registered, checkedIn }
}

// ============================================
// GET: the snapshot
// ============================================

export async function buildDeskSnapshot(ctx: DeskContext, now: Date = new Date()): Promise<DeskSnapshotWire> {
  const { plan, viewer } = ctx
  const guestTeams = plan.teams.filter((t) => isGuestTeam(t))
  const myGuestTeam = guestTeams.find((t) => t.leadId === viewer.userId || t.members.some((m) => m.userId === viewer.userId))
  const people = await loadPeople([viewer.userId, plan.eventLeadId, plan.safeguardingLeadId, guestTeams[0]?.leadId])
  const base: DeskSnapshotWire = {
    planId: plan.id,
    eventName: plan.event.name,
    eventDay: ctx.eventDay,
    timeZone: ctx.zone,
    viewer: { id: viewer.userId, firstName: firstName(displayName(people.get(viewer.userId))), access: ctx.access },
    safeguardingLead: plan.safeguardingLeadId ? { name: displayName(people.get(plan.safeguardingLeadId)) } : null,
    guestTeamLead: guestTeams[0] ? { name: displayName(people.get(guestTeams[0].leadId)) } : null,
    eventLead: { name: displayName(people.get(plan.eventLeadId)) },
    supervises: [],
    myJobs: [],
    guests: [],
    counts: { registered: 0, checkedIn: 0 },
    cursor: plan.guestSeq,
    generatedAt: now.toISOString(),
    purgeAfter: ctx.purgeAfter,
    planChannelHref: plan.channelId ? channelPageFor(viewer, plan.channelId) : null,
    teamChannelHref: myGuestTeam?.channelId ? channelPageFor(viewer, myGuestTeam.channelId) : null,
    runOfShow: [],
    purge: ctx.purge,
  }
  if (ctx.purge) return base

  // Read the cursor before the guests: a write between the two is sent again next time, never missed.
  const seq = await prisma.eventPlan.findUnique({ where: { id: plan.id }, select: { guestSeq: true } })
  const [guests, jobs, supervisedIds, ros] = await Promise.all([
    deskGuests({ planId: plan.id }),
    prisma.runOfShowItem.findMany({
      where: { planId: plan.id, archivedAt: null, ownerId: viewer.userId, day: ctx.eventDay },
      select: { id: true, day: true, startTime: true, minutes: true, title: true, place: true },
      orderBy: [{ startTime: 'asc' }, { sortOrder: 'asc' }],
    }),
    Promise.resolve(Array.from(new Set(plan.teams.flatMap((t) => t.members.filter((m) => m.supervisorId === viewer.userId).map((m) => m.userId))))),
    // The run-of-show page's own loader and rules for this viewer (adults on the plan; null for anyone else).
    getRunOfShow(plan.id, viewer).catch((error) => {
      console.error('[DESK] run of show', error)
      return null
    }),
  ])
  const supervised = await loadPeople(supervisedIds)
  const minors = await minorIdsAmong(supervisedIds)
  return {
    ...base,
    cursor: seq?.guestSeq ?? plan.guestSeq,
    guests,
    counts: deskCounts(guests),
    myJobs: deskJobs(jobs satisfies DeskJob[], ctx.access),
    runOfShow: ros ? deskRunOfShow(ros.rows, { eventDay: ctx.eventDay, viewerId: viewer.userId, access: ctx.access }) : [],
    // First names only (PhoneDay: "You supervise Tendai all day").
    supervises: supervisedIds.filter((id) => minors.has(id)).map((id) => ({ firstName: firstName(displayName(supervised.get(id))) })),
  }
}

// ============================================
// POST: sync
// ============================================

const STATE_SELECT = {
  id: true,
  planId: true,
  createdAt: true,
  isMinor: true,
  status: true,
  consent: true,
  checkedInAt: true,
  checkedInById: true,
  checkedInOpId: true,
  checkedOutAt: true,
  firstName: true,
} as const

type Applied = { opId: string; outcome: DeskOpOutcome; message: string | null; guestId: string | null }

export async function applyDeskOps(
  ctx: DeskContext,
  req: { deviceId: string; cursor: number | null; ops: DeskOp[] },
  now: Date = new Date()
): Promise<DeskSyncResponse> {
  const { plan, viewer } = ctx
  const planId = plan.id
  const minorsBlocked = req.ops.some((o) => o.kind === 'WALK_UP' && o.walkUp?.isMinor) ? await minorsAllowedOnPlan(planId) : null
  const refusedConsent: { guestId: string; firstName: string }[] = []
  const walkUpMinors: string[] = []
  const floorForWalkUps = walkUpFloor(ctx.eventDay, ctx.zone, now)
  // QA N4: no attendance before the start of the event day; no op on a guest dated before it.
  const opensAt = deskOpensAt(ctx.eventDay, ctx.zone)

  const applied: Applied[] = req.ops.length
    ? await prisma.$transaction(
        async (tx) => {
          // One writer per plan's guest list (the same lock as sign-ups): order = the order the server receives ops.
          await lockPlanGuests(tx, planId)
          const opIds = req.ops.map((o) => o.opId)
          const priorRows = await tx.guestDeskEvent.findMany({
            where: { clientOpId: { in: opIds } },
            select: { clientOpId: true, planId: true, outcome: true, guestId: true, note: true },
          })
          const priors = new Map(priorRows.map((p) => [p.clientOpId, p]))
          // A walk-up the server matched to someone else: later ops in this batch follow it.
          const alias = new Map<string, string>()
          const out: Applied[] = []

          for (const raw of req.ops) {
            const op: DeskOp = raw.kind === 'WALK_UP' ? raw : { ...raw, guestId: alias.get(raw.guestId) ?? raw.guestId }
            const prior = priors.get(op.opId) ?? null
            const found = prior ? null : await tx.eventGuest.findUnique({ where: { id: op.guestId }, select: STATE_SELECT })
            const guest: DeskServerGuest | null = found && found.planId === planId ? found : null
            let walkUpMatch: DeskServerGuest | null = null
            if (!prior && op.kind === 'WALK_UP' && !found && op.walkUp) {
              const key = walkUpDedupeKey(op.walkUp)
              if (key) walkUpMatch = await tx.eventGuest.findFirst({ where: { planId, dedupeKey: key }, select: STATE_SELECT })
            }

            let d = applyDeskOp({
              op,
              planId,
              prior,
              guest,
              walkUpMatch,
              minorsBlocked,
              walkUpFloor: floorForWalkUps,
              opensAt,
              eventDay: ctx.eventDay,
              viewer: { id: viewer.userId, access: ctx.access },
              now,
              cutoff: ctx.cutoff,
              zone: ctx.zone,
            })
            // A device id that already belongs to another plan's guest can't be reused here.
            if (op.kind === 'WALK_UP' && found && found.planId !== planId) d = { ...d, outcome: 'NOT_FOUND', message: 'This guest is no longer on the list.', effect: { kind: 'none' }, guestId: null }
            if (op.kind === 'WALK_UP' && d.guestId && d.guestId !== op.guestId) alias.set(op.guestId, d.guestId)

            const e = d.effect
            if (e.kind !== 'none') {
              const seq = await bumpGuestSeq(tx, planId)
              if (e.kind === 'check-in') {
                await tx.eventGuest.update({
                  where: { id: op.guestId },
                  data: { checkedInAt: e.at, checkedInById: viewer.userId, checkedInOpId: op.opId, checkedOutAt: null, checkedOutById: null, changeSeq: seq },
                })
              } else if (e.kind === 'undo') {
                await tx.eventGuest.update({
                  where: { id: op.guestId },
                  data: { checkedInAt: null, checkedInById: null, checkedInOpId: null, checkedOutAt: null, checkedOutById: null, changeSeq: seq },
                })
              } else if (e.kind === 'check-out') {
                await tx.eventGuest.update({ where: { id: op.guestId }, data: { checkedOutAt: e.at, checkedOutById: viewer.userId, changeSeq: seq } })
              } else {
                await createWalkUp(tx, planId, e.guest, viewer.userId, seq, now)
                // Later ops in this batch on the new guest are floored by its createdAt.
                if (e.guest.isMinor) walkUpMinors.push(e.guest.id)
              }
            }

            if (d.log) {
              await tx.guestDeskEvent.create({
                data: {
                  planId,
                  guestId: d.guestId,
                  clientGuestId: raw.guestId,
                  kind: op.kind,
                  clientOpId: op.opId,
                  deviceId: req.deviceId,
                  byId: viewer.userId,
                  // The device's claim, clamped (QA S1): never before the guest existed, never after receipt.
                  happenedAt: clampOpTime(
                    op.at,
                    op.kind === 'WALK_UP' && !guest
                      ? opFloor(walkUpMatch?.createdAt ?? null, floorForWalkUps)
                      : opFloor(guest?.createdAt ?? null, opensAt),
                    now
                  ),
                  outcome: d.outcome,
                  undoOfOpId: op.undoOfOpId ?? null,
                  note: d.message,
                },
              })
              // A later duplicate of this opId in the same batch is a retry.
              priors.set(op.opId, { clientOpId: op.opId, planId, outcome: d.outcome, guestId: d.guestId, note: d.message })
            }
            if (d.outcome === 'REFUSED_CONSENT' && found && !prior) refusedConsent.push({ guestId: found.id, firstName: found.firstName })
            out.push({ opId: op.opId, outcome: d.outcome, message: d.message, guestId: d.guestId })
          }
          return out
        },
        { timeout: 30_000, maxWait: 10_000 }
      )
    : []

  if (applied.length) {
    await audit(viewer.userId, planId, applied)
    await noticeRefusedConsent(ctx, refusedConsent, now)
    for (const id of walkUpMinors) await sendWalkUpConsent(planId, id, ctx)
  }

  const counts = await serverCounts(planId)
  const serverTime = now.toISOString()
  const plain = await prisma.eventPlan.findUnique({ where: { id: planId }, select: { guestSeq: true } })
  const cursor = plain?.guestSeq ?? plan.guestSeq

  // P3-7a: past the purge day or archived: acknowledge the ops, send no guest data at all.
  if (ctx.purge) {
    return {
      results: applied.map((a) => ({ opId: a.opId, outcome: a.outcome, message: a.message, guest: null })),
      changes: [],
      removedIds: [],
      cursor,
      counts,
      serverTime,
      purge: true,
    }
  }

  const resultIds = Array.from(new Set(applied.map((a) => a.guestId).filter((x): x is string => !!x)))
  const [resultGuests, changes, removedIds] = await Promise.all([
    resultIds.length ? deskGuests({ planId, id: { in: resultIds } }) : Promise.resolve([]),
    req.cursor === null ? deskGuests({ planId }) : deskGuests({ planId, changeSeq: { gt: req.cursor } }),
    req.cursor === null || req.cursor >= cursor ? Promise.resolve([]) : erasedGuestIds(planId, now),
  ])
  const byId = new Map(resultGuests.map((g) => [g.id, g]))
  return {
    results: applied.map((a) => ({ opId: a.opId, outcome: a.outcome, message: a.message, guest: a.guestId ? byId.get(a.guestId) ?? null : null })),
    changes,
    removedIds,
    cursor,
    counts,
    serverTime,
    purge: false,
  }
}

/**
 * Guests erased (hard delete, GUESTS' eraseGuest) from this plan in the last week, from their GUEST_ERASED audit
 * rows: ids only. The device also downloads the full list every few minutes, so this is a fast path, not the only one.
 */
async function erasedGuestIds(planId: string, now: Date): Promise<string[]> {
  try {
    const rows = await prisma.auditLog.findMany({
      where: {
        action: 'GUEST_ERASED',
        entityType: 'EventGuest',
        details: { contains: JSON.stringify({ planId }).slice(1, -1) },
        createdAt: { gte: new Date(now.getTime() - 7 * 86_400_000) },
      },
      select: { entityId: true },
      take: 500,
    })
    return rows.map((r) => r.entityId).filter((x): x is string => !!x)
  } catch {
    return []
  }
}

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0]

/**
 * A walk-up: REGISTERED (they are at the door), source WALK_UP, the device's uuid as the id. An under-18 is PENDING
 * with a fresh consent link (the email goes out after the commit), so the parent can confirm on their phone.
 */
async function createWalkUp(tx: Tx, planId: string, g: WalkUpCreate, byId: string, seq: number, now: Date) {
  const consentFields = g.isMinor
    ? {
        consentRequestedAt: now,
        consentRequestCount: 1,
        consentTokenHash: hashToken(consentTokenFor({ id: g.id, consentRequestCount: 1, consentRequestedAt: now })),
      }
    : {}
  await tx.eventGuest.create({
    data: {
      id: g.id,
      planId,
      firstName: g.firstName.slice(0, 60),
      lastName: g.lastName.slice(0, 60),
      isMinor: g.isMinor,
      email: g.email,
      status: 'REGISTERED',
      source: 'WALK_UP',
      addedById: byId,
      parentName: g.parentName,
      parentEmail: g.parentEmail,
      parentPhone: g.parentPhone,
      consent: g.consent,
      dedupeKey: g.dedupeKey,
      // createdAt = the walk-up's clamped desk time (QA S1); the place token is made from the same value.
      manageTokenHash: hashToken(placeTokenFor({ id: g.id, createdAt: g.createdAt })),
      createdAt: g.createdAt,
      changeSeq: seq,
      ...consentFields,
    },
  })
}

/** G3 to the parent of an under-18 walk-up. Never fails the sync. */
async function sendWalkUpConsent(planId: string, guestId: string, ctx: DeskContext) {
  try {
    const g = await prisma.eventGuest.findUnique({
      where: { id: guestId },
      select: { id: true, firstName: true, parentName: true, parentEmail: true, consent: true, consentRequestCount: true, consentRequestedAt: true },
    })
    if (!g || g.consent !== 'PENDING' || !g.parentEmail || !g.consentRequestedAt) return
    const ev = await emailEventFor(planId)
    if (!ev) return
    const token = consentTokenFor({ id: g.id, consentRequestCount: g.consentRequestCount, consentRequestedAt: g.consentRequestedAt })
    const mail = consentRequestEmail({
      parentFirst: firstOf(g.parentName),
      childFirst: g.firstName,
      event: { eventName: ev.eventName, whenText: ev.whenText, location: ev.location, priceNote: ev.priceNote, eventDay: ctx.eventDay },
      consentUrl: consentLink(token),
      releaseDay: releaseDayKey({ requestedAt: g.consentRequestedAt, eventDay: ctx.eventDay, zone: ctx.zone }),
    })
    await sendGuestMail(g.parentEmail, mail, ev.replyTo)
  } catch (error) {
    console.error('[DESK] walk-up consent email failed', error)
  }
}

export const CONSENT_NOTICE_TITLE = 'Not checked in: no parent consent'

/**
 * The safety net fired (the device should have refused first): tell the safeguarding lead in-app, once per guest
 * per plan-zone day (QA S9). AdminNotification has no column to carry a unique key, so each notice is written in
 * its own transaction under pg_advisory_xact_lock(hashtext('desk-consent-<guestId>-<day>')): two desks refusing
 * the same guest at the same moment queue on the lock, and the second finds the first one's notice. The notice's
 * entityId is the guestId, so erasing a guest's notices by guestId still catches it.
 */
async function noticeRefusedConsent(ctx: DeskContext, refused: { guestId: string; firstName: string }[], now: Date) {
  const leadId = ctx.plan.safeguardingLeadId
  if (!leadId || !refused.length) return
  try {
    const people = await loadPeople([leadId])
    const lead = people.get(leadId)
    if (!lead) return
    const leadIsMinor = (await minorIdsAmong([leadId])).has(leadId)
    const seen = new Set<string>()
    for (const r of refused) {
      if (seen.has(r.guestId)) continue
      seen.add(r.guestId)
      const { key, dayStart } = consentNoticeKey(r.guestId, ctx.zone, now)
      const message = `${r.firstName} (under 18) was not checked in at ${ctx.plan.event.name}: their parent hasn't confirmed consent yet.`
      const data = {
        userId: leadId,
        type: 'TASK' as const,
        title: CONSENT_NOTICE_TITLE,
        message: leadIsMinor ? stripContactText(message) : message,
        entityType: 'EventGuest',
        entityId: r.guestId,
        actionUrl: `${planPathFor(lead, ctx.plan.id)}/guests`,
      }
      await withPushTag(key, () =>
        prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`
          const existing = await tx.adminNotification.findFirst({
            where: { userId: leadId, type: 'TASK', entityType: 'EventGuest', entityId: r.guestId, title: CONSENT_NOTICE_TITLE, createdAt: { gte: dayStart } },
            select: { id: true },
          })
          if (existing) return
          await tx.adminNotification.create({ data })
        })
      )
    }
  } catch (error) {
    console.error('[DESK] consent notice failed', error)
  }
}

/** One audit row per sync batch (the per-op log is GuestDeskEvent). */
async function audit(userId: string, planId: string, applied: Applied[]) {
  try {
    const tally: Record<string, number> = {}
    for (const a of applied) tally[a.outcome] = (tally[a.outcome] ?? 0) + 1
    await prisma.auditLog.create({
      data: { userId, action: 'GUEST_DESK_SYNC', entityType: 'EventGuest', entityId: planId, details: JSON.stringify({ planId, ops: applied.length, tally }) },
    })
  } catch (error) {
    console.error('[DESK] audit failed', error)
  }
}
