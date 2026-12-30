/**
 * Practice nights, database side (Package B). Server only, NOT 'use server'. Rules in ./practice-nights.ts.
 * Every write is guarded (the row read in the same transaction) and audit-logged by the actions.
 * Notices never throw: a failed email never undoes a change.
 */
import { Prisma } from '@prisma/client'
import prisma from '@/lib/prisma'
import { sendEmail } from '@/lib/email'
import { sendPushToUser } from '@/lib/push'
import { appUrl } from '@/lib/get-involved/emails'
import { adultName, eligibleSecondAdults, loadCandidate } from '@/lib/groups/second-adult-server'
import { refreshCoachReady } from './server'
import { MARK_REFUSAL, fmtNight, hostMarkOpen, hostProblem, nightEnds, normalizePlace, resultChangeRefusal, inviteProblem, isUpcoming, markRefusal, reminderDue, waitingForNight, type PracticeResult, type WaitingFacts } from './practice-nights'
import { coachNightEmail, hostNightEmail, type CoachNightKind, type HostNightKind } from './practice-night-emails'

type Db = Prisma.TransactionClient | typeof prisma

export const ADMIN_PAGE = '/admin/coach-path/practice-nights'
export const HOST_PAGE = '/coach/practice-nights'
export const COACH_PAGE = '/coach/onboarding'
export const calendarPath = (nightId: string) => `/api/practice-nights/${nightId}/calendar`

/** null = may host. */
export async function checkHost(userId: string): Promise<string | null> {
  return hostProblem(await loadCandidate(userId))
}

/** Hosts to pick from: Ready coaches first, then admins (no NOT_CLEAR, login on). Same list as second adults. */
export async function hostOptions() {
  return eligibleSecondAdults('')
}

export type CoachFacts = WaitingFacts & { name: string; coachId: string; courseDone: boolean }

/** The coach facts for the waiting list and invites, by user id. Only logins that hold a coach profile. */
export async function coachFacts(userIds: string[] | null, now: Date, db: Db = prisma): Promise<Map<string, CoachFacts>> {
  const coaches = await db.coachProfile.findMany({
    where: userIds ? { userId: { in: userIds } } : {},
    select: { id: true, userId: true, firstName: true, lastName: true, user: { select: { status: true } }, coachPath: { select: { practiceStatus: true, readyAt: true, bgStatus: true, pausedAt: true, coachReadyPassedAt: true } } },
  })
  const onNight = await db.practiceNightInvite.findMany({
    where: { coachUserId: { in: coaches.map((c) => c.userId) }, result: null, cantMakeItAt: null, night: { cancelledAt: null, startsAt: { gt: new Date(now.getTime() - 6 * 3600_000) } } },
    select: { coachUserId: true, night: { select: { startsAt: true, minutes: true, cancelledAt: true, hostUserId: true } } },
  })
  const upcoming = new Set(onNight.filter((i) => isUpcoming(i.night, now)).map((i) => i.coachUserId))
  const out = new Map<string, CoachFacts>()
  for (const c of coaches) {
    const p = c.coachPath
    out.set(c.userId, {
      coachId: c.id, name: `${c.firstName} ${c.lastName}`.trim(), courseDone: !!p?.coachReadyPassedAt,
      practiceStatus: p?.practiceStatus ?? 'NOT_YET', ready: !!p?.readyAt, notClear: p?.bgStatus === 'NOT_CLEAR', paused: !!p?.pausedAt,
      active: c.user.status === 'ACTIVE', onUpcomingNight: upcoming.has(c.userId),
    })
  }
  return out
}

// ---------- loaders ----------

const nightInclude = { invites: { select: { id: true, coachUserId: true, result: true, resultAt: true, cantMakeItAt: true }, orderBy: { createdAt: 'asc' as const } } }

async function namesFor(ids: (string | null)[]) {
  const m = new Map<string, string>()
  await Promise.all(Array.from(new Set(ids.filter(Boolean) as string[])).map(async (id) => m.set(id, (await adultName(id)) ?? 'Someone')))
  return m
}

export interface NightView {
  id: string; startsAt: string; minutes: number; timeZone: string; place: string; cancelled: boolean; upcoming: boolean; started: boolean; markOpen: boolean
  hostUserId: string | null; hostName: string | null; hostProblem: string | null
  invites: { id: string; coachUserId: string; name: string; result: PracticeResult | null; cantMakeIt: boolean }[]
}

async function toViews(nights: Prisma.PracticeNightGetPayload<{ include: typeof nightInclude }>[], now: Date): Promise<NightView[]> {
  const names = await namesFor(nights.flatMap((n) => [n.hostUserId, ...n.invites.map((i) => i.coachUserId)]))
  const problems = new Map<string, string | null>()
  for (const id of Array.from(new Set(nights.map((n) => n.hostUserId).filter(Boolean) as string[]))) problems.set(id, await checkHost(id))
  return nights.map((n) => ({
    id: n.id, startsAt: n.startsAt.toISOString(), minutes: n.minutes, timeZone: n.timeZone, place: n.place, cancelled: !!n.cancelledAt, upcoming: isUpcoming(n, now), started: n.startsAt.getTime() <= now.getTime(), markOpen: hostMarkOpen(n, now),
    hostUserId: n.hostUserId, hostName: n.hostUserId ? names.get(n.hostUserId) ?? null : null,
    hostProblem: n.hostUserId ? problems.get(n.hostUserId) ?? null : 'No host',
    invites: n.invites.map((i) => ({ id: i.id, coachUserId: i.coachUserId, name: names.get(i.coachUserId) ?? 'Coach', result: i.result, cantMakeIt: !!i.cantMakeItAt })),
  }))
}

/** Admin page: coaches waiting (top), upcoming nights, then nights from the last 30 days. */
export async function adminPracticeData(now = new Date()) {
  const facts = await coachFacts(null, now)
  // Coaches who have finished Coach Ready first (practice night comes after that course), then by name.
  const waiting = Array.from(facts.entries()).filter(([, f]) => waitingForNight(f))
    .map(([userId, f]) => ({ userId, name: f.name, secondTry: f.practiceStatus === 'SECOND_TRY', courseDone: f.courseDone }))
    .sort((a, b) => Number(b.courseDone) - Number(a.courseDone) || a.name.localeCompare(b.name))
  const nights = await prisma.practiceNight.findMany({ where: { startsAt: { gte: new Date(now.getTime() - 30 * 86400_000) } }, include: nightInclude, orderBy: { startsAt: 'asc' } })
  const views = await toViews(nights, now)
  return { waiting, upcoming: views.filter((v) => v.upcoming), past: views.filter((v) => !v.upcoming).reverse(), hosts: await hostOptions() }
}

/** Nights this person hosts: upcoming, or still open for marking (7 days). */
export async function hostedNights(userId: string, now = new Date()) {
  const nights = await prisma.practiceNight.findMany({ where: { hostUserId: userId, cancelledAt: null, startsAt: { gte: new Date(now.getTime() - 7 * 86400_000) } }, include: nightInclude, orderBy: { startsAt: 'asc' } })
  return toViews(nights, now)
}

/** The coach's own upcoming night for box 3 (not if they said they can't make it). */
export async function coachUpcomingNight(userId: string, now = new Date()) {
  const inv = await prisma.practiceNightInvite.findFirst({
    where: { coachUserId: userId, result: null, cantMakeItAt: null, night: { cancelledAt: null, startsAt: { gt: new Date(now.getTime() - 6 * 3600_000) } } },
    include: { night: true }, orderBy: { night: { startsAt: 'asc' } },
  })
  if (!inv || !isUpcoming(inv.night, now)) return null
  return { nightId: inv.nightId, startsAt: inv.night.startsAt.toISOString(), zone: inv.night.timeZone, place: inv.night.place, hostName: (await adultName(inv.night.hostUserId)) ?? 'our team', calendarUrl: calendarPath(inv.nightId) }
}

// ---------- notices ----------

async function readerZone(userId: string, fallback: string) {
  const h = await prisma.discoveryHost.findUnique({ where: { userId }, select: { timezone: true } })
  return h?.timezone ?? fallback
}

async function person(userId: string) {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, status: true, role: true } })
  if (!u || u.status !== 'ACTIVE') return null
  const name = (await adultName(userId)) ?? 'there'
  return { email: u.email, role: u.role, first: name.split(' ')[0] }
}

type NightRow = { id: string; startsAt: Date; timeZone: string; place: string; hostUserId: string | null }

export async function tellCoach(kind: CoachNightKind, coachUserId: string, n: NightRow): Promise<void> {
  try {
    const p = await person(coachUserId)
    if (!p) return
    const facts = { firstName: p.first, startsAt: n.startsAt, zone: await readerZone(coachUserId, n.timeZone), place: n.place, hostName: (await adultName(n.hostUserId)) ?? 'our team', pageUrl: appUrl(COACH_PAGE), calendarUrl: appUrl(calendarPath(n.id)) }
    const mail = coachNightEmail(kind, facts)
    await prisma.adminNotification.create({ data: { userId: coachUserId, type: 'COACH_PATH', title: mail.subject, message: 'Open your coach path for the details.', entityType: 'PracticeNight', entityId: n.id, actionUrl: COACH_PAGE } }).catch(() => null)
    if (kind !== 'REMINDER') await sendPushToUser(coachUserId, { title: mail.subject, body: 'Open your coach path.', url: COACH_PAGE, tag: `practice-${n.id}` }).catch(() => 0)
    await sendEmail({ to: p.email, ...mail }).catch((e) => console.error('[PRACTICE] coach email failed', e))
  } catch (e) {
    console.error('[PRACTICE] coach notice failed', e)
  }
}

export async function tellHost(kind: HostNightKind, hostUserId: string, n: NightRow): Promise<void> {
  try {
    const p = await person(hostUserId)
    if (!p) return
    const coming = await prisma.practiceNightInvite.findMany({ where: { nightId: n.id, cantMakeItAt: null }, select: { coachUserId: true } })
    const names = await namesFor(coming.map((c) => c.coachUserId))
    const page = p.role === 'ADMIN' ? ADMIN_PAGE : HOST_PAGE
    const facts = { firstName: p.first, startsAt: n.startsAt, zone: await readerZone(hostUserId, n.timeZone), place: n.place, hostName: (await adultName(hostUserId)) ?? 'you', pageUrl: appUrl(page), calendarUrl: appUrl(calendarPath(n.id)), coming: coming.map((c) => names.get(c.coachUserId) ?? 'Coach') }
    const mail = hostNightEmail(kind, facts)
    await prisma.adminNotification.create({ data: { userId: hostUserId, type: 'COACH_PATH', title: mail.subject, message: kind === 'CANCELLED' || kind === 'NOT_HOSTING' ? 'Nothing for you to do.' : 'Open the practice night for who’s coming.', entityType: 'PracticeNight', entityId: n.id, actionUrl: page } }).catch(() => null)
    await sendEmail({ to: p.email, ...mail }).catch((e) => console.error('[PRACTICE] host email failed', e))
  } catch (e) {
    console.error('[PRACTICE] host notice failed', e)
  }
}

async function tellAdmins(title: string, message: string, nightId: string) {
  const admins = await prisma.user.findMany({ where: { role: 'ADMIN', status: 'ACTIVE' }, select: { id: true } })
  if (admins.length) await prisma.adminNotification.createMany({ data: admins.map((a) => ({ userId: a.id, type: 'COACH_PATH' as const, title, message, entityType: 'PracticeNight', entityId: nightId, actionUrl: ADMIN_PAGE })) }).catch(() => null)
}

// ---------- writes ----------

export class PracticeError extends Error {}

export interface NightInput { startsAt: Date; minutes: number; timeZone: string; place: string; hostUserId: string }

/** Every coach checked before anything is written (QA 2026-12-30: a refused save must save nothing). */
async function checkInvites(hostUserId: string | null, ids: string[], now: Date, db: Db = prisma) {
  const facts = await coachFacts(ids, now, db)
  for (const id of ids) {
    const f = facts.get(id)
    if (!f) throw new PracticeError('That person isn’t a coach.')
    const issue = inviteProblem(f, hostUserId, id)
    if (issue) throw new PracticeError(`${f.name}: ${issue}`)
  }
}

/**
 * Invites inside a transaction. A coach already on another upcoming night (no result) is MOVED: that invite goes,
 * so they get one "moved" email instead of two. Someone who said they can't make it is put back on.
 */
async function inviteInTx(tx: Prisma.TransactionClient, nightId: string, ids: string[], adminId: string, now: Date) {
  const added: string[] = [], moved: string[] = []
  for (const id of ids) {
    const elsewhere = await tx.practiceNightInvite.findMany({ where: { coachUserId: id, nightId: { not: nightId }, result: null, night: { cancelledAt: null, startsAt: { gt: now } } }, select: { id: true, nightId: true } })
    const here = await tx.practiceNightInvite.findUnique({ where: { nightId_coachUserId: { nightId, coachUserId: id } } })
    if (here && !here.cantMakeItAt) continue
    if (elsewhere.length) await tx.practiceNightInvite.deleteMany({ where: { id: { in: elsewhere.map((e) => e.id) } } })
    if (here) await tx.practiceNightInvite.update({ where: { id: here.id }, data: { cantMakeItAt: null } })
    else await tx.practiceNightInvite.create({ data: { nightId, coachUserId: id } })
    ;(elsewhere.length ? moved : added).push(id)
    await tx.auditLog.create({ data: { userId: adminId, action: 'PRACTICE_NIGHT_INVITED', entityType: 'PracticeNight', entityId: nightId, details: JSON.stringify({ coachUserId: id, movedFrom: elsewhere.map((e) => e.nightId) }) } })
  }
  return { added, moved }
}

/**
 * New night. Host and every coach are checked first; the night, its invites and the audit rows are written in ONE
 * transaction; the host is told after the coaches are on it (so the email lists them), then the coaches.
 */
export async function createNight(input: NightInput, coachUserIds: string[], adminId: string, now = new Date()) {
  const place = normalizePlace(input.place)
  const hostIssue = await checkHost(input.hostUserId)
  if (hostIssue) throw new PracticeError(hostIssue)
  if (input.startsAt.getTime() <= now.getTime()) throw new PracticeError('Pick a time in the future.')
  const ids = Array.from(new Set(coachUserIds)).slice(0, 50)
  await checkInvites(input.hostUserId, ids, now)
  const { night, added, moved } = await prisma.$transaction(async (tx) => {
    const night = await tx.practiceNight.create({ data: { ...input, place, createdById: adminId } })
    await tx.auditLog.create({ data: { userId: adminId, action: 'PRACTICE_NIGHT_CREATED', entityType: 'PracticeNight', entityId: night.id, details: JSON.stringify({ startsAt: input.startsAt.toISOString(), hostUserId: input.hostUserId }) } })
    const r = ids.length ? await inviteInTx(tx, night.id, ids, adminId, now) : { added: [], moved: [] }
    return { night, ...r }
  })
  await tellHost('HOSTING', input.hostUserId, night)
  for (const id of added) await tellCoach('INVITED', id, night)
  for (const id of moved) await tellCoach('MOVED', id, night)
  return night
}

/** Change the time, length, place or host. Everyone on it is told once; a new host gets HOSTING, the old NOT_HOSTING. */
export async function updateNight(nightId: string, input: NightInput, adminId: string, now = new Date()) {
  const place = normalizePlace(input.place)
  const cur = await prisma.practiceNight.findUnique({ where: { id: nightId } })
  if (!cur || cur.cancelledAt) throw new PracticeError('This practice night was cancelled or removed.')
  if (!isUpcoming(cur, now)) throw new PracticeError('This practice night is over.')
  const hostIssue = await checkHost(input.hostUserId)
  if (hostIssue) throw new PracticeError(hostIssue)
  const invited = await prisma.practiceNightInvite.findFirst({ where: { nightId, coachUserId: input.hostUserId } })
  if (invited) throw new PracticeError('The host can’t also be invited to the same night. Take them off the list first.')
  const detailsChanged = cur.startsAt.getTime() !== input.startsAt.getTime() || cur.minutes !== input.minutes || cur.place !== place || cur.timeZone !== input.timeZone
  const hostChanged = cur.hostUserId !== input.hostUserId
  if (!detailsChanged && !hostChanged) return cur
  if (detailsChanged && input.startsAt.getTime() <= now.getTime()) throw new PracticeError('Pick a time in the future.')
  const r = await prisma.practiceNight.updateMany({
    where: { id: nightId, updatedAt: cur.updatedAt, cancelledAt: null },
    data: { ...input, place, calendarSequence: { increment: 1 }, ...(detailsChanged ? { reminderSentAt: null } : {}) },
  })
  if (r.count !== 1) throw new PracticeError('This practice night just changed. Reload the page.')
  await prisma.auditLog.create({ data: { userId: adminId, action: 'PRACTICE_NIGHT_CHANGED', entityType: 'PracticeNight', entityId: nightId, details: JSON.stringify({ from: { startsAt: cur.startsAt.toISOString(), hostUserId: cur.hostUserId, place: cur.place }, to: { startsAt: input.startsAt.toISOString(), hostUserId: input.hostUserId, place } }) } })
  const night = (await prisma.practiceNight.findUnique({ where: { id: nightId } }))!
  if (hostChanged) {
    if (cur.hostUserId) await tellHost('NOT_HOSTING', cur.hostUserId, cur)
    await tellHost('HOSTING', input.hostUserId, night)
  } else await tellHost('CHANGED', input.hostUserId, night)
  const coming = await prisma.practiceNightInvite.findMany({ where: { nightId, cantMakeItAt: null, result: null }, select: { coachUserId: true } })
  for (const c of coming) await tellCoach('CHANGED', c.coachUserId, night)
  return night
}

/** Invite coaches (or move them from another upcoming night: one email). Everyone checked first; one transaction. */
export async function addCoaches(nightId: string, coachUserIds: string[], adminId: string, now = new Date()): Promise<{ added: string[]; moved: string[] }> {
  const night = await prisma.practiceNight.findUnique({ where: { id: nightId } })
  if (!night || night.cancelledAt || !isUpcoming(night, now)) throw new PracticeError('You can only add coaches to an upcoming practice night.')
  if (night.startsAt.getTime() <= now.getTime()) throw new PracticeError('This practice night has started. Add them to a later one.')
  const ids = Array.from(new Set(coachUserIds)).slice(0, 50)
  await checkInvites(night.hostUserId, ids, now)
  const { added, moved } = await prisma.$transaction((tx) => inviteInTx(tx, nightId, ids, adminId, now))
  for (const id of added) await tellCoach('INVITED', id, night)
  for (const id of moved) await tellCoach('MOVED', id, night)
  return { added, moved }
}

export async function removeCoach(nightId: string, coachUserId: string, adminId: string, now = new Date()) {
  const night = await prisma.practiceNight.findUnique({ where: { id: nightId } })
  if (!night) throw new PracticeError('Practice night not found.')
  const r = await prisma.practiceNightInvite.deleteMany({ where: { nightId, coachUserId, result: null } })
  if (r.count === 0) throw new PracticeError('They’re not on this night, or already have a result.')
  await prisma.auditLog.create({ data: { userId: adminId, action: 'PRACTICE_NIGHT_REMOVED', entityType: 'PracticeNight', entityId: nightId, details: JSON.stringify({ coachUserId }) } })
  if (isUpcoming(night, now)) await tellCoach('REMOVED', coachUserId, night)
}

/** Cancel. Everyone is told while the night hasn't ended (also once it has started). Returns whether they were. */
export async function cancelNight(nightId: string, adminId: string, now = new Date()): Promise<{ told: boolean }> {
  const r = await prisma.practiceNight.updateMany({ where: { id: nightId, cancelledAt: null }, data: { cancelledAt: now, calendarSequence: { increment: 1 } } })
  if (r.count !== 1) throw new PracticeError('This practice night was already cancelled.')
  await prisma.auditLog.create({ data: { userId: adminId, action: 'PRACTICE_NIGHT_CANCELLED', entityType: 'PracticeNight', entityId: nightId, details: '{}' } })
  const night = (await prisma.practiceNight.findUnique({ where: { id: nightId }, include: { invites: { where: { result: null, cantMakeItAt: null }, select: { coachUserId: true } } } }))!
  if (nightEnds(night).getTime() <= now.getTime()) return { told: false }
  if (night.hostUserId) await tellHost('CANCELLED', night.hostUserId, night)
  for (const i of night.invites) await tellCoach('CANCELLED', i.coachUserId, night)
  return { told: true }
}

/** "I can't make it": the coach comes off the list (kept as a row) and the admins are told. */
export async function cantMakeIt(nightId: string, coachUserId: string, now = new Date()) {
  const night = await prisma.practiceNight.findUnique({ where: { id: nightId } })
  if (!night || !isUpcoming(night, now)) throw new PracticeError('This practice night is over or was cancelled.')
  const r = await prisma.practiceNightInvite.updateMany({ where: { nightId, coachUserId, cantMakeItAt: null, result: null }, data: { cantMakeItAt: now } })
  if (r.count !== 1) throw new PracticeError('You’re not on this practice night.')
  await prisma.auditLog.create({ data: { userId: coachUserId, action: 'PRACTICE_NIGHT_CANT_MAKE_IT', entityType: 'PracticeNight', entityId: nightId, details: '{}' } })
  const name = (await adultName(coachUserId)) ?? 'A coach'
  await tellAdmins(`${name} can’t make their practice night`, 'They’re back on the waiting list. Add them to another night.', nightId)
}

/**
 * Done / Second try, by the host (that night only, from the start to 7 days after) or an admin (any time). Also
 * changes a result already recorded (a wrong tap), except that only an admin turns Done into Second try for a coach
 * who is already Ready. The host is checked again: a paused or not-Ready host can't mark (the admins are told).
 * Writes the coach's practice step exactly like staff do on the coach card, then refreshCoachReady.
 */
export async function markResult(inviteId: string, result: PracticeResult, viewer: { userId: string; isAdmin: boolean }, now = new Date()): Promise<{ readyChange: 'GAINED' | 'LOST' | 'SAME'; coachName: string; changed: boolean }> {
  const inv = await prisma.practiceNightInvite.findUnique({ where: { id: inviteId }, include: { night: true } })
  if (!inv) throw new PracticeError('That coach isn’t on this practice night.')
  const refusal = markRefusal(viewer, inv.night, inv, now)
  if (refusal) throw new PracticeError(MARK_REFUSAL[refusal])
  if (!viewer.isAdmin) {
    const issue = await checkHost(viewer.userId)
    if (issue) {
      await tellAdmins('A practice night needs a new host', `${(await adultName(viewer.userId)) ?? 'The host'} can’t host right now. Pick a new host for the night.`, inv.nightId)
      throw new PracticeError('You can’t mark this right now. Please get in touch with the team.')
    }
  }
  if (inv.cantMakeItAt) throw new PracticeError('They said they can’t make it.')
  const coach = await prisma.coachProfile.findUnique({ where: { userId: inv.coachUserId }, select: { id: true, firstName: true, lastName: true, coachPath: { select: { readyAt: true } } } })
  if (!coach) throw new PracticeError('That coach isn’t on this practice night.')
  const changeIssue = resultChangeRefusal(viewer.isAdmin, inv.result, result, !!coach.coachPath?.readyAt)
  if (changeIssue) throw new PracticeError(changeIssue)
  const coachName = `${coach.firstName} ${coach.lastName}`.trim()
  if (inv.result === result) return { readyChange: 'SAME', coachName, changed: false }
  await prisma.$transaction(async (tx) => {
    const r = await tx.practiceNightInvite.updateMany({ where: { id: inviteId, cantMakeItAt: null, result: inv.result }, data: { result, resultAt: now, resultById: viewer.userId } })
    if (r.count !== 1) throw new PracticeError('This just changed. Reload the page.')
    await tx.coachPath.upsert({ where: { coachId: coach.id }, create: { coachId: coach.id, practiceStatus: result, practiceAt: now, practiceById: viewer.userId }, update: { practiceStatus: result, practiceAt: now, practiceById: viewer.userId } })
    await tx.auditLog.create({ data: { userId: viewer.userId, action: 'COACH_PATH_PRACTICE', entityType: 'CoachProfile', entityId: coach.id, details: JSON.stringify({ status: result, practiceNightId: inv.nightId, ...(inv.result ? { changedFrom: inv.result } : {}) }) } })
  })
  const readyChange = await refreshCoachReady(coach.id)
  return { readyChange, coachName, changed: !!inv.result }
}

export const NEEDS_HOST_TITLE = 'Tomorrow’s practice night needs a new host'

/**
 * The day-before reminder (journey cron). Each night is claimed once. The coaches coming are reminded (not a paused
 * coach). The host is reminded only if they can still host; otherwise (no host, paused, not Ready, login off) every
 * admin gets NEEDS_HOST_TITLE and the night still goes ahead for the coaches. Never throws.
 */
export async function runPracticeNightReminders(now = new Date()): Promise<number> {
  try {
    const nights = await prisma.practiceNight.findMany({ where: { cancelledAt: null, reminderSentAt: null, startsAt: { gt: now, lte: new Date(now.getTime() + 24 * 3600_000) } }, take: 50 })
    let sent = 0
    for (const n of nights) {
      if (!reminderDue(n, now)) continue
      const claim = await prisma.practiceNight.updateMany({ where: { id: n.id, reminderSentAt: null, cancelledAt: null }, data: { reminderSentAt: now } })
      if (claim.count !== 1) continue
      const hostIssue = n.hostUserId ? await checkHost(n.hostUserId) : 'No host'
      if (hostIssue) await tellAdmins(NEEDS_HOST_TITLE, `The practice night on ${fmtNight(n.startsAt, n.timeZone)} has nobody who can host it. Pick a new host on the practice nights page.`, n.id)
      else await tellHost('REMINDER', n.hostUserId!, n)
      const coming = await prisma.practiceNightInvite.findMany({ where: { nightId: n.id, cantMakeItAt: null, result: null }, select: { coachUserId: true } })
      const facts = await coachFacts(coming.map((c) => c.coachUserId), now)
      for (const c of coming) if (!facts.get(c.coachUserId)?.paused) await tellCoach('REMINDER', c.coachUserId, n)
      sent++
    }
    return sent
  } catch (e) {
    console.error('[PRACTICE] reminders failed', e)
    return 0
  }
}
