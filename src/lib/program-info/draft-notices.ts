/**
 * Program info workflow: tells the admins when a page is WRITTEN but not yet sent to its owner, run by
 * the 15-minute cron (/api/cron/discovery-reminders). Saving a draft never notifies the owner (an admin
 * checks it and presses "Send to <owner> to check"), so without this a finished page could sit unseen.
 *
 * - T9 "Ready to send": once per draft version, when nobody has edited it for DRAFT_SETTLE_MS (so a
 *   draft being typed in the editor doesn't fire), skipping the admin who saved it. Works the same for
 *   drafts saved in the app and by scripts/program-info/save-draft.ts.
 * - T10 "Still not sent": once per draft version, DRAFT_NUDGE_AFTER_MS after its T9.
 * Both only 9:00-19:00 US Central (inReminderHours). Each notice is claimed under an advisory lock and
 * logged as a DRAFT_NOTICE event ({ versionId, notice }), so two cron runs at once can't both send.
 * Server only. NOT 'use server'. The planner is pure and tested in draft-notices.test.ts.
 */
import type { Prisma } from '@prisma/client'
import prisma from '@/lib/prisma'
import { inReminderHours } from './reminders'
import { notifyProgramPage } from './notify'
import { teamQueue } from './server'

export const DRAFT_SETTLE_MS = 30 * 60_000
export const DRAFT_NUDGE_AFTER_MS = 2 * 86400_000
const LOCK_KEY = 4210979
const DAY_MS = 86400_000

export type DraftNoticeKind = 'ready' | 'waiting'

export interface DraftCandidate {
  pageId: string
  versionId: string
  /** Last edit of the draft version. */
  draftUpdatedAt: Date
  /** When this version's T9 went out (null = not yet). */
  readyNoticeAt: Date | null
  /** When this version's T10 went out (null = not yet). */
  waitingNoticeAt: Date | null
}

export interface DraftNoticePlan {
  ready: DraftCandidate[]
  waiting: DraftCandidate[]
}

/** What to send now. Pure. */
export function planDraftNotices(cands: DraftCandidate[], now: Date): DraftNoticePlan {
  const plan: DraftNoticePlan = { ready: [], waiting: [] }
  if (!inReminderHours(now)) return plan
  for (const c of cands) {
    if (!c.readyNoticeAt) {
      if (now.getTime() - c.draftUpdatedAt.getTime() >= DRAFT_SETTLE_MS) plan.ready.push(c)
    } else if (!c.waitingNoticeAt && now.getTime() - c.readyNoticeAt.getTime() >= DRAFT_NUDGE_AFTER_MS) {
      plan.waiting.push(c)
    }
  }
  return plan
}

/** Whole days a draft has been ready, counted from its T9 (at least 1). */
export function daysReady(readyNoticeAt: Date, now: Date): number {
  return Math.max(1, Math.floor((now.getTime() - readyNoticeAt.getTime()) / DAY_MS))
}

/** The slice of the Prisma transaction client the claim uses (a fake in tests). */
export interface DraftClaimDb {
  $executeRaw: (query: TemplateStringsArray, ...values: unknown[]) => Promise<unknown>
  programPageEvent: {
    findFirst: (args: { where: Prisma.ProgramPageEventWhereInput; select: { id: true } }) => Promise<{ id: string } | null>
    create: (args: { data: Prisma.ProgramPageEventUncheckedCreateInput }) => Promise<unknown>
  }
}

/** Inside a transaction: true when this run won the notice (and logged it). */
export async function claimDraftNotice(tx: DraftClaimDb, pageId: string, versionId: string, notice: DraftNoticeKind): Promise<boolean> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_KEY})`
  const done = await tx.programPageEvent.findFirst({
    where: { programId: pageId, kind: 'DRAFT_NOTICE', AND: [{ detail: { path: ['versionId'], equals: versionId } }, { detail: { path: ['notice'], equals: notice } }] },
    select: { id: true },
  })
  if (done) return false
  await tx.programPageEvent.create({ data: { programId: pageId, actorId: null, kind: 'DRAFT_NOTICE', detail: { versionId, notice } } })
  return true
}

function noticeOf(detail: unknown): { versionId: string; notice: DraftNoticeKind } | null {
  const d = detail as { versionId?: unknown; notice?: unknown } | null
  if (!d || typeof d.versionId !== 'string' || (d.notice !== 'ready' && d.notice !== 'waiting')) return null
  return { versionId: d.versionId, notice: d.notice }
}

/** One cron pass. Never throws for one page's failure. */
export async function runDraftNotices(now = new Date()): Promise<{ ready: number; waiting: number }> {
  if (!inReminderHours(now)) return { ready: 0, waiting: 0 }
  const q = await teamQueue(now)
  const ids = q.items.filter((i) => i.bucket === 'OUR_MOVE' && i.hasDraft && i.hasOwner).map((i) => i.id)
  if (ids.length === 0) return { ready: 0, waiting: 0 }

  const [drafts, notices, saves] = await Promise.all([
    prisma.programPageVersion.findMany({ where: { programId: { in: ids }, status: 'DRAFT' }, select: { id: true, programId: true, updatedAt: true } }),
    prisma.programPageEvent.findMany({ where: { programId: { in: ids }, kind: 'DRAFT_NOTICE' }, select: { detail: true, createdAt: true } }),
    prisma.programPageEvent.findMany({ where: { programId: { in: ids }, kind: 'DRAFT_SAVED' }, orderBy: { createdAt: 'desc' }, select: { programId: true, actorId: true } }),
  ])
  const sent = new Map<string, Date>()
  for (const n of notices) {
    const k = noticeOf(n.detail)
    if (k) sent.set(`${k.versionId}:${k.notice}`, n.createdAt)
  }
  const lastSaver = new Map<string, string | null>()
  for (const s of saves) if (!lastSaver.has(s.programId)) lastSaver.set(s.programId, s.actorId)

  const plan = planDraftNotices(drafts.map((d) => ({
    pageId: d.programId,
    versionId: d.id,
    draftUpdatedAt: d.updatedAt,
    readyNoticeAt: sent.get(`${d.id}:ready`) ?? null,
    waitingNoticeAt: sent.get(`${d.id}:waiting`) ?? null,
  })), now)

  let ready = 0, waiting = 0
  for (const c of plan.ready) {
    try {
      if (!(await prisma.$transaction((tx) => claimDraftNotice(tx as unknown as DraftClaimDb, c.pageId, c.versionId, 'ready')))) continue
      await notifyProgramPage('T9_DRAFT_READY', { programId: c.pageId, actorId: null, extra: { excludeUserId: lastSaver.get(c.pageId) ?? null } })
      ready++
    } catch (e) {
      console.error('[PROGRAM-INFO] draft ready notice failed', c.pageId, e)
    }
  }
  for (const c of plan.waiting) {
    try {
      if (!(await prisma.$transaction((tx) => claimDraftNotice(tx as unknown as DraftClaimDb, c.pageId, c.versionId, 'waiting')))) continue
      await notifyProgramPage('T10_DRAFT_WAITING', { programId: c.pageId, actorId: null, extra: { daysWaiting: daysReady(c.readyNoticeAt as Date, now) } })
      waiting++
    } catch (e) {
      console.error('[PROGRAM-INFO] draft waiting notice failed', c.pageId, e)
    }
  }
  return { ready, waiting }
}
