/**
 * Release C: the ambassador's three steps (server side; rules in core.ts). Not 'use server': nothing here is an
 * endpoint. The only action is markCoachTalked in src/lib/actions/ambassador-checklist.ts.
 *
 * Writes happen only where something happens (a message, the register, a finished lesson, "We've talked"), on the
 * ambassador's own checklist page, and in small batches in the journey cron. Admin pages and lists only READ
 * (checklistView / checklistViews work the steps out for display and never write).
 *
 * Everything is a no-op while RELEASE_C_ON is false.
 */
import { Prisma } from '@prisma/client'
import prisma from '@/lib/prisma'
import { sendEmail } from '@/lib/email'
import { sendPushToUser } from '@/lib/push'
import { appUrl, esc, layout, P } from '@/lib/get-involved/emails'
import { approvalBlocked } from '@/lib/ambassador-consent/core'
import { approvalAgeRefusal } from '@/lib/ambassador-age/core'
import { isMinor } from '@/lib/messaging/guardians'
import { RELEASE_C_ON } from '@/lib/release-c-switch'
import {
  CHECKLIST_TYPES, DAY_MS, NO_CONTACT_DAYS, activationDecision, messageLink, allDone, isQuiet, mergeFacts, noContactDue, noFacts, talkedByMessages,
  type StepFacts, type StepType,
} from './core'

export const START_ACTION = 'AMBASSADOR_CHECKLIST_START'
export const AUTO_APPROVED_ACTION = 'AMBASSADOR_AUTO_APPROVED'
export const COACH_TALKED_ACTION = 'AMBASSADOR_COACH_TALKED'
export const BATCH = 25
export { messageLink }

const gl = globalThis as unknown as { __ntChecklistStart?: Date; __ntChecklistTasks?: Record<StepType, string> }

/** When Release C started: an insert-only audit row written on first use. People created before it are filled in quietly. */
export async function checklistStart(): Promise<Date> {
  if (gl.__ntChecklistStart) return gl.__ntChecklistStart
  const first = () => prisma.auditLog.findFirst({ where: { action: START_ACTION }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } })
  let row = await first()
  if (!row) {
    await prisma.auditLog.create({ data: { action: START_ACTION, entityType: 'Ambassador', details: 'Ambassador three-step checklist: bells and the 3-day alert only for people who join after this moment.' } })
    row = await first()
  }
  gl.__ntChecklistStart = row!.createdAt
  return row!.createdAt
}

/**
 * The three task rows, made once if missing: INACTIVE and NOT REQUIRED, so everything that reads active tasks
 * (the old checklist after an undo, the menu, the config page) never sees them. Picked by type here.
 */
export async function checklistTaskIds(): Promise<Record<StepType, string>> {
  if (gl.__ntChecklistTasks) return gl.__ntChecklistTasks
  const ids = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('ambassador-checklist-tasks'))`
    const found = await tx.ambassadorOnboardingTask.findMany({ where: { type: { in: [...CHECKLIST_TYPES] } }, orderBy: { createdAt: 'asc' }, select: { id: true, type: true } })
    const out: Partial<Record<StepType, string>> = {}
    for (const t of found) if (!out[t.type as StepType]) out[t.type as StepType] = t.id
    const LABELS: Record<StepType, string> = { COACH_TALK: 'Talk to your coach', FIRST_MEETING: 'First group meeting', FIRST_LESSON: 'First lesson' }
    const made: string[] = []
    for (let i = 0; i < CHECKLIST_TYPES.length; i++) {
      const type = CHECKLIST_TYPES[i]
      if (out[type]) continue
      const row = await tx.ambassadorOnboardingTask.create({ data: { type, label: LABELS[type], isActive: false, isRequired: false, sortOrder: 100 + i }, select: { id: true } })
      out[type] = row.id
      made.push(type)
    }
    if (made.length) await tx.auditLog.create({ data: { action: 'AMBASSADOR_CHECKLIST_TASKS_ADDED', entityType: 'AmbassadorOnboardingTask', details: `Added ${made.join(', ')} (inactive, not required).` } })
    return out as Record<StepType, string>
  })
  gl.__ntChecklistTasks = ids
  return ids
}

// ---------- facts (reads only) ----------

type AmbRow = { id: string; userId: string | null; coachUserId: string | null }

/** What the data shows today, for each ambassador. Reads only. */
export async function seenFacts(rows: AmbRow[]): Promise<Map<string, StepFacts>> {
  const out = new Map<string, StepFacts>()
  for (const r of rows) out.set(r.id, noFacts())
  if (!rows.length) return out
  const ids = rows.map((r) => r.id)
  const userIds = rows.map((r) => r.userId).filter((x): x is string => !!x)
  const [present, lessons] = await Promise.all([
    prisma.groupAttendance.findMany({ where: { ambassadorId: { in: ids }, status: 'PRESENT' }, distinct: ['ambassadorId'], select: { ambassadorId: true } }),
    userIds.length ? prisma.lMSEnrollment.findMany({ where: { userId: { in: userIds }, lessonProgress: { some: { status: 'COMPLETED' } } }, distinct: ['userId'], select: { userId: true } }) : [],
  ])
  const presentSet = new Set(present.map((p) => p.ambassadorId))
  const lessonSet = new Set(lessons.map((l) => l.userId))
  for (const r of rows) {
    const f = out.get(r.id)!
    f.FIRST_MEETING = presentSet.has(r.id)
    f.FIRST_LESSON = !!r.userId && lessonSet.has(r.userId)
    if (r.userId && r.coachUserId) f.COACH_TALK = await talkedInMessages(r.userId, r.coachUserId)
  }
  return out
}

/** Both people typed in a direct-message conversation they're both in (posts or replies; only their own messages count). */
async function talkedInMessages(ambUserId: string, coachUserId: string): Promise<boolean> {
  const where = { type: 'DIRECT_MESSAGE' as const, AND: [{ members: { some: { userId: ambUserId } } }, { members: { some: { userId: coachUserId } } }] }
  const authors = [ambUserId, coachUserId]
  const [posts, replies] = await Promise.all([
    prisma.channelPost.findMany({ where: { channel: where, authorId: { in: authors } }, distinct: ['authorId'], select: { authorId: true } }),
    prisma.channelPostReply.findMany({ where: { post: { channel: where }, authorId: { in: authors } }, distinct: ['authorId'], select: { authorId: true } }),
  ])
  return talkedByMessages([...posts, ...replies].map((p) => p.authorId), coachUserId, ambUserId)
}

async function savedFacts(ambassadorIds: string[]): Promise<Map<string, Partial<StepFacts>>> {
  const tasks = await checklistTaskIds()
  const byTask = new Map(Object.entries(tasks).map(([type, id]) => [id, type as StepType]))
  const rows = await prisma.ambassadorOnboardingProgress.findMany({ where: { ambassadorId: { in: ambassadorIds }, taskId: { in: Object.values(tasks) }, status: 'APPROVED' }, select: { ambassadorId: true, taskId: true } })
  const out = new Map<string, Partial<StepFacts>>()
  for (const r of rows) {
    const t = byTask.get(r.taskId)
    if (!t) continue
    out.set(r.ambassadorId, { ...(out.get(r.ambassadorId) ?? {}), [t]: true })
  }
  return out
}

const AMB_SELECT = {
  id: true, userId: true, firstName: true, lastName: true, status: true, createdAt: true, coachId: true,
  coachSince: true, coachToldAt: true, noContactAlertAt: true, checklistBlockedAt: true,
  dateOfBirth: true, parentalConsentGiven: true, parentUserId: true, parentFirstName: true, parentLastName: true, parentEmail: true, parentPhone: true,
  parentConsent: { select: { givenAt: true, declinedAt: true, closedAt: true } },
  user: { select: { journeyProspect: { select: { ageRange: true, invitedById: true } } } },
  coach: { select: { userId: true, firstName: true, lastName: true, coachPath: { select: { pausedAt: true } } } },
} satisfies Prisma.AmbassadorSelect
type Amb = Prisma.AmbassadorGetPayload<{ select: typeof AMB_SELECT }>

/** The same checks as an admin approving (updateAmbassadorStatus): parent consent, a known age, a parent's yes for under-18s. */
export function activationRefusal(a: Amb): string | null {
  const name = a.firstName || 'This ambassador'
  return approvalBlocked(a.parentConsent, name) ?? approvalAgeRefusal(
    { dateOfBirth: a.dateOfBirth, ageBand: a.user?.journeyProspect?.ageRange ?? null, parentAgreed: a.parentalConsentGiven || !!a.parentConsent?.givenAt },
    name,
  )
}

export interface ChecklistView {
  facts: StepFacts
  /** Why finishing hasn't made them active (all three done, still Getting started), for admins. */
  blockedReason: string | null
  minor: boolean
}

/** For display only (admin record, coach page, lists): saved ticks + what the data shows. NEVER writes, except the one-time task rows. */
export async function checklistViews(ambassadorIds: string[]): Promise<Map<string, ChecklistView>> {
  const out = new Map<string, ChecklistView>()
  if (!RELEASE_C_ON || !ambassadorIds.length) return out
  const ambs = await prisma.ambassador.findMany({ where: { id: { in: ambassadorIds } }, select: AMB_SELECT })
  const [saved, seen] = await Promise.all([savedFacts(ambassadorIds), seenFacts(ambs.map((a) => ({ id: a.id, userId: a.userId, coachUserId: a.coach.userId })))])
  for (const a of ambs) {
    const facts = mergeFacts(saved.get(a.id) ?? {}, seen.get(a.id) ?? noFacts())
    const blockedReason = a.status === 'PENDING' && allDone(facts) ? activationRefusal(a) : null
    out.set(a.id, { facts, blockedReason, minor: isMinor({ ...a, userId: a.userId ?? '' }) })
  }
  return out
}

export async function checklistView(ambassadorId: string): Promise<ChecklistView | null> {
  return (await checklistViews([ambassadorId])).get(ambassadorId) ?? null
}

// ---------- writes ----------

async function tickSteps(ambassadorId: string, types: StepType[], by?: { userId: string; note?: string }) {
  if (!types.length) return
  const tasks = await checklistTaskIds()
  const now = new Date()
  for (const t of types) {
    try {
      await prisma.ambassadorOnboardingProgress.upsert({
        where: { ambassadorId_taskId: { ambassadorId, taskId: tasks[t] } },
        create: { ambassadorId, taskId: tasks[t], status: 'APPROVED', completedAt: now, reviewedBy: by?.userId ?? null, notes: by?.note ?? null },
        update: { status: 'APPROVED', completedAt: now, ...(by ? { reviewedBy: by.userId, notes: by.note ?? null } : {}) },
      })
    } catch (e) {
      // Two events at the same moment: the other one made the row. Fine.
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e
    }
  }
}

/**
 * Save what's done and, when all three are done, make a PENDING ambassador active (or note why not).
 * Quiet for people created before the start row: an audit row, no bells. Never throws.
 */
export async function saveChecklist(ambassadorId: string): Promise<void> {
  if (!RELEASE_C_ON) return
  try {
    const a = await prisma.ambassador.findUnique({ where: { id: ambassadorId }, select: AMB_SELECT })
    if (!a) return
    const [saved, seen] = await Promise.all([savedFacts([a.id]), seenFacts([{ id: a.id, userId: a.userId, coachUserId: a.coach.userId }])])
    const had = saved.get(a.id) ?? {}
    const facts = mergeFacts(had, seen.get(a.id) ?? noFacts())
    await tickSteps(a.id, CHECKLIST_TYPES.filter((t) => facts[t] && !had[t]))
    await settleStatus(a, facts)
  } catch (e) {
    console.error('[CHECKLIST] save failed', e)
  }
}

async function settleStatus(a: Amb, facts: StepFacts) {
  const decision = activationDecision(a.status, facts, activationRefusal(a))
  if (decision.kind === 'NONE') return
  const quiet = isQuiet(a.createdAt, await checklistStart())
  const name = `${a.firstName} ${a.lastName}`.trim()
  if (decision.kind === 'APPROVE') {
    // Guarded on the status read: of two events at the same moment, only one changes it.
    const won = await prisma.$transaction(async (tx) => {
      const r = await tx.ambassador.updateMany({ where: { id: a.id, status: 'PENDING' }, data: { status: 'APPROVED' } })
      if (r.count !== 1) return false
      await tx.auditLog.create({ data: { action: AUTO_APPROVED_ACTION, entityType: 'Ambassador', entityId: a.id, details: `Finished the three steps; became Active${quiet ? ' (joined before the checklist started: no notices)' : ''}.` } })
      return true
    })
    if (!won || quiet) return
    const msg = `${name} finished their three steps and is now Active.`
    await bell(adminIds(), 'Ambassador is now Active', msg, a.id)
    if (a.coach.userId && !a.coach.coachPath?.pausedAt) await bell(Promise.resolve([a.coach.userId]), `${a.firstName} is now Active`, msg, a.id, `/coach/ambassadors/${a.id}`)
    return
  }
  // BLOCKED: the reason is shown on the admin record (worked out there). New joiners get one bell, once.
  if (quiet) return
  const claimed = await prisma.ambassador.updateMany({ where: { id: a.id, checklistBlockedAt: null }, data: { checklistBlockedAt: new Date() } })
  if (claimed.count === 1) await bell(adminIds(), `${name} finished the three steps but isn't Active yet`, decision.reason, a.id)
}

/** "We've talked": the coach of that ambassador or an admin (checked in the action). Records who pressed it. */
export async function recordCoachTalked(ambassadorId: string, byUserId: string, minor: boolean): Promise<void> {
  await tickSteps(ambassadorId, ['COACH_TALK'], { userId: byUserId, note: minor ? 'Talked, with their parent included.' : 'Talked.' })
  await prisma.auditLog.create({ data: { action: COACH_TALKED_ACTION, entityType: 'Ambassador', entityId: ambassadorId, userId: byUserId, details: minor ? "We've talked, with their parent included" : "We've talked" } }).catch(() => null)
  await saveChecklist(ambassadorId)
}

// ---------- event hooks (never throw) ----------

/** After a direct message: every ambassador in that conversation. */
export async function afterDirectMessage(channelId: string): Promise<void> {
  if (!RELEASE_C_ON) return
  try {
    const ch = await prisma.collaborationChannel.findUnique({ where: { id: channelId }, select: { type: true, members: { select: { userId: true } } } })
    if (ch?.type !== 'DIRECT_MESSAGE') return
    const ambs = await prisma.ambassador.findMany({ where: { userId: { in: ch.members.map((m) => m.userId) } }, select: { id: true } })
    for (const a of ambs) await saveChecklist(a.id)
  } catch (e) {
    console.error('[CHECKLIST] message hook failed', e)
  }
}

export async function afterAttendance(ambassadorId: string, status: string): Promise<void> {
  if (RELEASE_C_ON && status === 'PRESENT') await saveChecklist(ambassadorId)
}

export async function afterLessonComplete(userId: string): Promise<void> {
  if (!RELEASE_C_ON) return
  try {
    const a = await prisma.ambassador.findUnique({ where: { userId }, select: { id: true } })
    if (a) await saveChecklist(a.id)
  } catch (e) {
    console.error('[CHECKLIST] lesson hook failed', e)
  }
}

// ---------- the coach is always told ----------

/**
 * Call wherever an ambassador gets a coach (created with one, or the coach changed). Restarts the 3-day clock and
 * clears the alert (and, on a change, the coach notice), then tells the coach once. Outside any transaction. Never
 * throws. `byUserId` = who did it: when that's the coach, there's nothing to tell them.
 */
export async function coachAssigned(ambassadorId: string, opts: { coachChanged?: boolean; byUserId?: string | null } = {}): Promise<void> {
  if (!RELEASE_C_ON) return
  try {
    const a = await prisma.ambassador.update({
      where: { id: ambassadorId },
      data: { coachSince: new Date(), noContactAlertAt: null, checklistBlockedAt: null, ...(opts.coachChanged ? { coachToldAt: null } : {}) },
      select: { coach: { select: { userId: true } } },
    })
    // The coach set this up themselves: nothing to tell them (the notice counts as given).
    if (opts.byUserId && a.coach.userId === opts.byUserId) {
      await prisma.ambassador.updateMany({ where: { id: ambassadorId, coachToldAt: null }, data: { coachToldAt: new Date() } })
      return
    }
    await tellCoachNewAmbassador(ambassadorId)
  } catch (e) {
    console.error('[CHECKLIST] coach assigned failed', e)
  }
}

export function coachJoinedEmail(p: { coachFirst: string; ambassadorFirst: string; messageUrl: string }) {
  return {
    subject: `${p.ambassadorFirst} just joined you as an ambassador`,
    html: layout(
      `<p style="${P}">Hi ${esc(p.coachFirst)}, ${esc(p.ambassadorFirst)} just joined you as an ambassador.</p>
       <p style="${P}">Their first step is to talk to you. Say hello in Messages today.</p>`,
      { label: `Say hello to ${p.ambassadorFirst}`, url: p.messageUrl },
      '',
      { audience: 'team' },
    ),
  }
}


/**
 * One notice per coach link (claimed with coachToldAt): a bell, a push and an email with no contact details.
 * The coach who also invited them already gets "joined your team" (E13, which now carries the same "say hello"
 * button), so they get the bell and push but no second email. A paused coach isn't told; the admins are.
 */
export async function tellCoachNewAmbassador(ambassadorId: string): Promise<void> {
  const a = await prisma.ambassador.findUnique({ where: { id: ambassadorId }, select: AMB_SELECT })
  if (!a?.coach.userId) return
  const claimed = await prisma.ambassador.updateMany({ where: { id: a.id, coachToldAt: null }, data: { coachToldAt: new Date() } })
  if (claimed.count !== 1) return
  const coachName = `${a.coach.firstName} ${a.coach.lastName}`.trim() || 'their coach'
  if (a.coach.coachPath?.pausedAt) {
    await bell(adminIds(), 'New ambassador with a paused coach', `${a.firstName} was placed with ${coachName}, whose coaching is paused. Please get in touch with ${a.firstName} or place them with another coach.`, a.id)
    return
  }
  const coachUser = await prisma.user.findUnique({ where: { id: a.coach.userId }, select: { email: true, status: true } })
  if (!coachUser || coachUser.status !== 'ACTIVE') return
  const title = `${a.firstName} just joined you as an ambassador`
  const url = a.userId ? messageLink('coach', a.userId) : `/coach/ambassadors/${a.id}`
  await bell(Promise.resolve([a.coach.userId]), title, 'Say hello in Messages.', a.id, url)
  await sendPushToUser(a.coach.userId, { title, body: 'Say hello in Messages.', url, tag: `amb-joined-${a.id}` }).catch(() => 0)
  const inviterIsCoach = a.user?.journeyProspect?.invitedById === a.coach.userId
  if (inviterIsCoach) return
  await sendEmail({ to: coachUser.email, ...coachJoinedEmail({ coachFirst: a.coach.firstName || 'there', ambassadorFirst: a.firstName, messageUrl: appUrl(url) }) }).catch((e) => console.error('[CHECKLIST] coach email failed', e))
}

// ---------- the journey cron ----------

/** Small batches: fill in steps for Getting started ambassadors (oldest checked first), then the 3-day alerts. */
export async function runAmbassadorChecklist(now = new Date()): Promise<{ checked: number; alerts: number }> {
  if (!RELEASE_C_ON) return { checked: 0, alerts: 0 }
  const start = await checklistStart()
  const batch = await prisma.ambassador.findMany({ where: { status: 'PENDING' }, orderBy: [{ checklistCheckedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }], take: BATCH, select: { id: true } })
  for (const b of batch) {
    await prisma.ambassador.update({ where: { id: b.id }, data: { checklistCheckedAt: now } })
    await saveChecklist(b.id)
  }
  const due = await prisma.ambassador.findMany({
    where: { status: { in: ['PENDING', 'APPROVED'] }, createdAt: { gte: start }, noContactAlertAt: null, coachSince: { not: null, lte: new Date(now.getTime() - NO_CONTACT_DAYS * DAY_MS) } },
    take: BATCH,
    select: { id: true, status: true, createdAt: true, coachSince: true, noContactAlertAt: true, firstName: true, lastName: true },
  })
  let alerts = 0
  if (due.length) {
    const views = await checklistViews(due.map((d) => d.id))
    for (const d of due) {
      if (!noContactDue(d, !!views.get(d.id)?.facts.COACH_TALK, start, now)) continue
      const claimed = await prisma.ambassador.updateMany({ where: { id: d.id, noContactAlertAt: null, coachSince: d.coachSince }, data: { noContactAlertAt: now } })
      if (claimed.count !== 1) continue
      await bell(adminIds(), 'No contact from their coach yet', `${`${d.firstName} ${d.lastName}`.trim()} has had no contact from their coach for ${NO_CONTACT_DAYS} days.`, d.id)
      alerts++
    }
  }
  return { checked: batch.length, alerts }
}

// ---------- bells ----------

const adminIds = async () => (await prisma.user.findMany({ where: { role: 'ADMIN', status: 'ACTIVE' }, select: { id: true } })).map((u) => u.id)

async function bell(ids: Promise<string[]>, title: string, message: string, ambassadorId: string, actionUrl = '/admin/ambassadors'): Promise<void> {
  try {
    const to = await ids
    if (to.length) await prisma.adminNotification.createMany({ data: to.map((userId) => ({ userId, type: 'ACCOUNT_CREATED' as const, title, message, entityType: 'Ambassador', entityId: ambassadorId, actionUrl })) })
  } catch (e) {
    console.error('[CHECKLIST] bell failed', e)
  }
}
