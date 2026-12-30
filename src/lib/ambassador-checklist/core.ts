/**
 * Release C: the ambassador's three steps (pure rules, tested in core.test.ts). The ambassador never ticks anything:
 * each step ticks from what really happened (server.ts works the facts out of the data).
 *   COACH_TALK     both the coach and the ambassador typed a direct message in a conversation they share, or the
 *                  coach (or an admin) pressed "We've talked"
 *   FIRST_MEETING  marked present at a weekly group meeting
 *   FIRST_LESSON   any lesson in any course completed
 */
export const CHECKLIST_TYPES = ['COACH_TALK', 'FIRST_MEETING', 'FIRST_LESSON'] as const
export type StepType = (typeof CHECKLIST_TYPES)[number]
export type StepFacts = Record<StepType, boolean>
export const CHECKLIST_TASK_LOCKED = 'This step is part of the ambassador first steps and is set in the app, not here.'

export const STEP_LABELS: Record<StepType, string> = {
  COACH_TALK: 'Talk to your coach',
  FIRST_MEETING: 'Go to your first group meeting',
  FIRST_LESSON: 'Finish your first lesson',
}

/** How each step ticks, in the ambassador's words. */
export const STEP_HOW: Record<StepType, string> = {
  COACH_TALK: 'This ticks once you and your coach have both sent a message, or your coach says you have talked.',
  FIRST_MEETING: 'This ticks when your coach marks you there.',
  FIRST_LESSON: 'This ticks when you finish any lesson.',
}

export const NO_GROUP_LINE = 'Your coach will invite you to a group.'
/** All three done but still Getting started (a check is holding them, e.g. no parent's yes): no reason shown to them. */
export const SETTING_UP_LINE = "We're finishing setting up your account. There's nothing more you need to do right now."
export const COACH_SETTING_UP_LINE = 'All three are done. Our team is finishing their account.'
/** Waiting on the team: all three done and still Getting started. */
export const settingUp = (status: string, f: StepFacts) => status === 'PENDING' && allDone(f)
/** The old onboarding list must never show the Release C rows, switch on or off (QA 2026-12-30: the undo leaked them). */
export const OLD_STEPS_PROGRESS_WHERE: { task: { type: { notIn: StepType[] } } } = { task: { type: { notIn: ['COACH_TALK', 'FIRST_MEETING', 'FIRST_LESSON'] } } }
export const FINISHED_LINE = "You've done all three. Next: keep going to your weekly group, and carry on with your lessons."
export const NO_COACH_LINE = "We're matching you with a coach."
export const COACH_AWAY_LINE = 'Your coach is away for now. If you need anything, use Get help.'

export const DAY_MS = 24 * 60 * 60 * 1000
export const NO_CONTACT_DAYS = 3

export const noFacts = (): StepFacts => ({ COACH_TALK: false, FIRST_MEETING: false, FIRST_LESSON: false })
export const doneCount = (f: StepFacts) => CHECKLIST_TYPES.filter((t) => f[t]).length
export const allDone = (f: StepFacts) => doneCount(f) === CHECKLIST_TYPES.length
export const nextStep = (f: StepFacts): StepType | null => CHECKLIST_TYPES.find((t) => !f[t]) ?? null

/** Saved ticks and what the data shows today; a saved tick is never taken back. */
export function mergeFacts(saved: Partial<StepFacts>, seen: StepFacts): StepFacts {
  return { COACH_TALK: !!saved.COACH_TALK || seen.COACH_TALK, FIRST_MEETING: !!saved.FIRST_MEETING || seen.FIRST_MEETING, FIRST_LESSON: !!saved.FIRST_LESSON || seen.FIRST_LESSON }
}

/** Talk to your coach from messages: both people typed at least one message (the parent's and anyone else's don't count). */
export function talkedByMessages(authorIds: Iterable<string>, coachUserId: string | null | undefined, ambassadorUserId: string | null | undefined): boolean {
  if (!coachUserId || !ambassadorUserId || coachUserId === ambassadorUserId) return false
  const s = new Set(authorIds)
  return s.has(coachUserId) && s.has(ambassadorUserId)
}

export type Activation = { kind: 'NONE' } | { kind: 'APPROVE' } | { kind: 'BLOCKED'; reason: string }

/**
 * Finishing the three steps makes a PENDING ambassador active, unless the same checks as an admin approving refuse
 * (approvalBlocked + approvalAgeRefusal: parent consent, a known age, a parent's yes for under-18s). Never touches
 * ON_HOLD, INACTIVE or COMPLETED, and never moves anyone backwards.
 */
export function activationDecision(status: string, facts: StepFacts, refusal: string | null): Activation {
  if (status !== 'PENDING' || !allDone(facts)) return { kind: 'NONE' }
  return refusal ? { kind: 'BLOCKED', reason: refusal } : { kind: 'APPROVE' }
}

/** People who joined before Release C started are filled in quietly: no bells, ever. */
export const isQuiet = (createdAt: Date, start: Date) => createdAt.getTime() < start.getTime()

/** Statuses that never get the 3-day alert (and never change by themselves). */
export const PARKED_STATUSES = ['ON_HOLD', 'INACTIVE', 'COMPLETED']

/**
 * Admins get one alert when Talk to your coach still isn't done 3 days after this coach was given the ambassador.
 * Only for people who joined after the start, never for On hold / Inactive / Completed, once per coach link.
 */
export function noContactDue(a: { status: string; createdAt: Date; coachSince: Date | null; noContactAlertAt: Date | null }, talked: boolean, start: Date, now = new Date()): boolean {
  if (talked || a.noContactAlertAt || !a.coachSince) return false
  if (PARKED_STATUSES.includes(a.status) || isQuiet(a.createdAt, start)) return false
  return now.getTime() - a.coachSince.getTime() >= NO_CONTACT_DAYS * DAY_MS
}

/** What an ambassador or parent sees for the account status. */
export function ambassadorStatusLabel(status: string): string {
  switch (status) {
    case 'PENDING': return 'Getting started'
    case 'APPROVED': return 'Active'
    case 'ON_HOLD': return 'On hold'
    case 'INACTIVE': return 'Inactive'
    case 'COMPLETED': return 'Finished'
    default: return 'Getting started'
  }
}

/** The coach's button: for 17 and under the parent must be in the conversation. */
export const coachTalkedLabel = (minor: boolean) => (minor ? "We've talked, with their parent included" : "We've talked")

/** The top card's line for the meeting step. */
export function meetingLine(next: { when: string } | null): string {
  return next ? `Your first group meeting: ${next.when}` : NO_GROUP_LINE
}

/** A messages link that opens the conversation with this person (the server applies the usual rules). */
export const messageLink = (role: 'coach' | 'ambassador', otherUserId: string) => `/${role}/collaboration/messages?to=${encodeURIComponent(otherUserId)}`
