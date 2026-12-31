/**
 * "Is the live database on this build's schema?" The container starts even when its startup
 * `prisma db push` fails, so /api/health asks the database directly with tiny read-only queries that
 * touch what recent releases added. Answer is only 'ok' or 'behind': never error text, table names,
 * counts or data. Cached for a minute (one run at a time), so the route can't be used to load the DB.
 *
 * Adding to it: when a release adds a table, column or enum value, add one probe below that would
 * fail on the old schema (select the new column, filter on the new enum value, read the new table).
 */
import { prisma } from '@/lib/prisma'

export type SchemaStatus = 'ok' | 'behind'
export type Probe = () => Promise<unknown>

/** What this build's schema needs. Each is LIMIT 1 and read-only. */
export const SCHEMA_PROBES: Probe[] = [
  // ae63c06 (leadership course): LMSCourse.cast + sayAs, LMSModule.dimensions, lms_quiz_progress,
  // LMSContentType.LESSON_QUIZ, NotificationType.LEARNING.
  () => prisma.lMSCourse.findFirst({ select: { id: true, cast: true, sayAs: true } }),
  () => prisma.lMSModule.findFirst({ select: { id: true, dimensions: true } }),
  () => prisma.lMSQuizProgress.findFirst({ select: { id: true } }),
  () => prisma.lMSContentBlock.findFirst({ where: { type: 'LESSON_QUIZ' }, select: { id: true } }),
  () => prisma.adminNotification.findFirst({ where: { type: 'LEARNING' }, select: { id: true } }),
  // Parent consent (bfaf21e): ambassador_parent_consents, read by every ambassador sign-in, and
  // NotificationType.PARENT_CONSENT.
  () => prisma.ambassadorParentConsent.findFirst({ select: { id: true, tokenHash: true, requestedAt: true, givenAt: true, declinedAt: true } }),
  // A request closed because they're 18 or over (QA 2026-12-27), read by every ambassador sign-in.
  () => prisma.ambassadorParentConsent.findFirst({ select: { id: true, closedAt: true } }),
  () => prisma.adminNotification.findFirst({ where: { type: 'PARENT_CONSENT' }, select: { id: true } }),
  // Release A (privacy fixes): admin-only interview notes.
  () => prisma.ambassadorOnboardingProgress.findFirst({ select: { id: true, adminNotes: true } }),
  // Release B (parent approves the role): prospect_role_approvals, read by every Join page and login for
  // 17 and under, and User.invitePageOffAt, read by every /join/<slug>.
  () => prisma.prospectRoleApproval.findFirst({ select: { id: true, tokenHash: true, linkNonce: true, termsVersion: true, approvedAt: true, publicInvitePage: true, reminder2SentAt: true } }),
  () => prisma.user.findFirst({ select: { id: true, invitePageOffAt: true } }),
  // Coach path release 1: coach_paths (read by every new ambassador login, group change and under-18 booking),
  // its two enums (filtered on) and NotificationType.COACH_PATH.
  () => prisma.coachPath.findFirst({ where: { bgStatus: 'CLEAR', practiceStatus: 'DONE' }, select: { id: true, readyAt: true, readyOverrideAt: true, coachReadyPassedAt: true, ref2At: true, bgDate: true } }),
  // After-meeting check-in (Release 3), and when the second adult was set.
  () => prisma.ambassadorGroup.findFirst({ select: { id: true, secondAdultSince: true } }),
  () => prisma.meetingCheckIn.findFirst({ select: { id: true, sessionId: true, userId: true, groupId: true, asRole: true, answer: true, secondAdultThere: true, answeredAt: true, handledAt: true, handledById: true } }),
  // Coach approved notice + final check bell (QA 2026-12-27).
  () => prisma.coachPath.findFirst({ where: { approvedNoticeAt: null }, select: { id: true, approvedNoticeAt: true, finalCheckAskedAt: true } }),
  // Pause a coach (Release 3).
  () => prisma.coachPath.findFirst({ where: { pausedAt: null }, select: { id: true, pausedAt: true, pausedById: true, pauseReason: true } }),
  () => prisma.adminNotification.findFirst({ where: { type: 'COACH_PATH' }, select: { id: true } }),
  // Deleting hides, never erases; earlier text kept on edit (QA 2026-12-27).
  () => prisma.channelPost.findFirst({ where: { deletedAt: null }, select: { id: true, deletedAt: true, deletedById: true } }),
  () => prisma.postAttachment.findFirst({ where: { deletedAt: null }, select: { id: true, deletedAt: true, deletedById: true } }),
  () => prisma.collaborationChannel.findFirst({ where: { archivedAt: null }, select: { id: true, archivedAt: true, archivedById: true } }),
  () => prisma.postEdit.findFirst({ select: { id: true, postId: true, replyId: true, previousContent: true, editedById: true, editedAt: true } }),
  // Coach path release 2: the coach join link reminder, read by the cron job.
  () => prisma.prospect.findFirst({ where: { joinReminderSentAt: null }, select: { id: true, joinLinkSentAt: true, joinReminderSentAt: true } }),
  // Fee + discount codes: the four tables, the new payment columns and PaymentMethod.COVERED.
  () => prisma.discountCode.findFirst({ where: { kind: 'FULL', reason: 'STAFF' }, select: { id: true, givenToProspectId: true, maxUses: true } }),
  () => prisma.discountUse.findFirst({ where: { status: 'HELD' }, select: { id: true, heldUntil: true, amountDueCents: true } }),
  () => prisma.paymentAttempt.findFirst({ select: { id: true, clientRequestId: true, amountCents: true, discountUseId: true } }),
  () => prisma.discountCodeTry.findFirst({ select: { id: true } }),
  () => prisma.prospectPayment.findFirst({ where: { method: 'COVERED' }, select: { id: true, listPriceCents: true, discountCents: true, amountDueCents: true, dueAfterJoin: true, dueAt: true, feeReminderSentAt: true, refundedAt: true, refundedById: true, refundReason: true } }),
  () => prisma.ambassadorGroup.findFirst({ where: { secondAdultUserId: null }, select: { id: true, secondAdultUserId: true } }),
  // Package B: DiscoveryCall.calendarSequence, practice_nights, practice_night_invites, PracticeNightResult.
  () => prisma.discoveryCall.findFirst({ select: { id: true, calendarSequence: true } }),
  () => prisma.practiceNight.findFirst({ select: { id: true, startsAt: true, minutes: true, timeZone: true, place: true, hostUserId: true, cancelledAt: true, reminderSentAt: true, calendarSequence: true } }),
  () => prisma.practiceNightInvite.findFirst({ where: { result: 'SECOND_TRY' }, select: { id: true, nightId: true, coachUserId: true, resultAt: true, resultById: true, cantMakeItAt: true } }),
  // Release C: the three new checklist task types and the Ambassador checklist columns.
  () => prisma.ambassadorOnboardingTask.findFirst({ where: { type: { in: ['COACH_TALK', 'FIRST_MEETING', 'FIRST_LESSON'] } }, select: { id: true } }),
  () => prisma.ambassador.findFirst({ select: { id: true, coachSince: true, coachToldAt: true, noContactAlertAt: true, checklistBlockedAt: true, checklistCheckedAt: true } }),
  // Interest assessments stage 1: interest_versions (+ enums InterestKind, InterestVersionStatus), interest_tallies.
  () => prisma.interestVersion.findFirst({ where: { kind: 'COACH', status: 'RETIRED' }, select: { id: true, revision: true } }),
  () => prisma.interestTally.findFirst({ where: { kind: 'YOUNG' }, select: { id: true, inviterKey: true } }),
]

export const CACHE_MS = 60_000
export const TIMEOUT_MS = 5_000

const withTimeout = <T>(p: Promise<T>, ms: number) =>
  new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms)
    p.then((v) => { clearTimeout(t); resolve(v) }, (e) => { clearTimeout(t); reject(e) })
  })

/** Runs every probe; any failure or a slow answer = 'behind'. Never throws. */
export async function runSchemaProbes(probes: Probe[], timeoutMs = TIMEOUT_MS): Promise<SchemaStatus> {
  try {
    await withTimeout(Promise.all(probes.map((p) => p())), timeoutMs)
    return 'ok'
  } catch {
    return 'behind'
  }
}

/** A cached checker: at most one run per CACHE_MS, shared by callers that arrive while it runs. */
export function makeSchemaChecker(probes: Probe[], opts: { cacheMs?: number; timeoutMs?: number; now?: () => number } = {}) {
  const cacheMs = opts.cacheMs ?? CACHE_MS
  const now = opts.now ?? Date.now
  let last: { status: SchemaStatus; at: number } | null = null
  let running: Promise<SchemaStatus> | null = null
  return async function check(): Promise<SchemaStatus> {
    if (last && now() - last.at < cacheMs) return last.status
    if (!running) {
      running = runSchemaProbes(probes, opts.timeoutMs).then((status) => {
        last = { status, at: now() }
        running = null
        return status
      })
    }
    return running
  }
}

export const checkSchema = makeSchemaChecker(SCHEMA_PROBES)
