/**
 * Three-step coach path (Pervis approved 2026-12-25, "A"): pure rules, tested in core.test.ts.
 *
 * A coach is Ready only when the background check is CLEAR and either all three steps are done
 * (Meet us, Coach Ready, Practice night) or an admin gave a written override (which also needs CLEAR).
 * Only Ready coaches may take young people (new ambassadors, new group members, under-18 calls).
 * Nobody is Ready automatically: coaches who were ACTIVE_COACH before are "catching up" (they keep the
 * young people they already have, and get no new ones until they are Ready).
 */

export type BgStatus = 'NOT_RECORDED' | 'PENDING' | 'CLEAR' | 'NOT_CLEAR'
export type PracticeStatus = 'NOT_YET' | 'DONE' | 'SECOND_TRY'

export interface CoachPathFacts {
  callKeptAt: Date | null
  ref1At: Date | null
  ref2At: Date | null
  bgStatus: BgStatus
  coachReadyPassedAt: Date | null
  practiceStatus: PracticeStatus
  readyOverrideAt: Date | null
}

export const EMPTY_PATH: CoachPathFacts = {
  callKeptAt: null, ref1At: null, ref2At: null, bgStatus: 'NOT_RECORDED', coachReadyPassedAt: null, practiceStatus: 'NOT_YET', readyOverrideAt: null,
}

/**
 * Meet us: the call kept and both references recorded. The background check is no longer part of it: it is the
 * final check after Practice night (Pervis 2026-12-27, "the last point of being turned down before they pay").
 */
export const meetUsDone = (p: CoachPathFacts) => !!p.callKeptAt && !!p.ref1At && !!p.ref2At

/** The three coach steps done (Meet us, Coach Ready, Practice night). Ready also needs the CLEAR final check. */
export const threeStepsDone = (p: CoachPathFacts) => meetUsDone(p) && !!p.coachReadyPassedAt && p.practiceStatus === 'DONE'

/** All three steps done and only the final check is missing (not NOT_CLEAR): staff's "waiting for the final check" list. */
export const waitingForFinalCheck = (p: CoachPathFacts) => threeStepsDone(p) && (p.bgStatus === 'NOT_RECORDED' || p.bgStatus === 'PENDING')

/** Ready right now, from the facts. A CLEAR check is always required, override or not. */
export function readyNow(p: CoachPathFacts): boolean {
  if (p.bgStatus !== 'CLEAR') return false
  if (p.readyOverrideAt) return true
  return threeStepsDone(p)
}

/** What is still missing, in plain words, for the admin list. Empty when Ready. */
export function stillToDo(p: CoachPathFacts): string[] {
  if (readyNow(p)) return []
  const out: string[] = []
  if (!p.callKeptAt) out.push('Call kept')
  if (!p.ref1At || !p.ref2At) out.push(!p.ref1At && !p.ref2At ? 'Two references' : 'One more reference')
  if (!p.coachReadyPassedAt) out.push('Coach Ready course')
  if (p.practiceStatus !== 'DONE') out.push(p.practiceStatus === 'SECOND_TRY' ? 'Practice night (second try)' : 'Practice night')
  // The final check comes last (it can still be recorded at any time; NOT_CLEAR always stops everything).
  if (p.bgStatus !== 'CLEAR') out.push(p.bgStatus === 'NOT_CLEAR' ? 'Final check not clear' : p.bgStatus === 'PENDING' ? 'Final check (background check) pending' : 'Final check (background check)')
  return out
}

export type CoachState = 'READY' | 'CATCHING_UP' | 'NEW'

/**
 * READY: may take young people. CATCHING_UP: not Ready, but was an active coach before the path, or
 * already has young people or groups (keeps them, gets no new ones). NEW: not Ready, nothing yet.
 */
export function coachState(c: { ready: boolean; legacyActive: boolean; ambassadors: number; activeGroups: number }): CoachState {
  if (c.ready) return 'READY'
  return c.legacyActive || c.ambassadors > 0 || c.activeGroups > 0 ? 'CATCHING_UP' : 'NEW'
}

export const STATE_LABEL: Record<CoachState, string> = { READY: 'Ready', CATCHING_UP: 'Existing coach, catching up', NEW: 'New coach' }

export const BG_LABEL: Record<BgStatus, string> = { NOT_RECORDED: 'Not recorded', PENDING: 'Pending', CLEAR: 'Clear', NOT_CLEAR: 'Not clear' }
export const PRACTICE_LABEL: Record<PracticeStatus, string> = { NOT_YET: 'Not yet', DONE: 'Done', SECOND_TRY: 'Second try' }

/** The admin override: refused without a CLEAR check, and needs a real reason. */
export const OVERRIDE_REASON_MIN = 10
export function overrideProblem(p: CoachPathFacts, reason: string): string | null {
  if (p.bgStatus !== 'CLEAR') return 'Record a clear background check first. Nobody can be made Ready without one.'
  if (reason.trim().length < OVERRIDE_REASON_MIN) return `Say why in a sentence (at least ${OVERRIDE_REASON_MIN} characters). It is kept in the audit log.`
  return null
}

/** Shown wherever a not-Ready coach tries to take someone new. */
export const COACH_NOT_READY = "This coach isn't Ready yet, so they can't take new young people. They keep the ones they already have."
/** Groups refused after a NOT_CLEAR background check. Coach-facing words stay neutral. */
export const GROUPS_ON_HOLD_COACH = 'Your groups are on hold for now. Please get in touch with the team.'
export const GROUPS_ON_HOLD_ADMIN = "This coach's background check isn't clear, so they can't start a group or add members."
export const YOU_ARE_NOT_READY = "You can take new young people once your three coach steps are done. You keep everyone you already have."

/**
 * Sort for the admin list: catching-up coaches with under-18s first (most under-18s first), then other
 * catching-up coaches, then new, then Ready; by name inside each.
 */
export function sortForAdmin<T extends { name: string; state: CoachState; under18: number }>(rows: T[]): T[] {
  const rank = (r: T) => (r.state === 'CATCHING_UP' ? (r.under18 > 0 ? 0 : 1) : r.state === 'NEW' ? 2 : 3)
  return [...rows].sort((a, b) => rank(a) - rank(b) || b.under18 - a.under18 || a.name.localeCompare(b.name))
}

/**
 * Old coach checklist steps taken off the list by the coach path (the two-ambassador rule). Their rows and
 * any past completions stay in the database; lists and counts just leave them out.
 */
export const RETIRED_COACH_TASKS = ['recruit-two-ambassadors', 'have-2-approved-ambassadors']
/** Prisma filter for the coach checklist: active and not retired. */
export const LIVE_COACH_TASK_WHERE = { isActive: true, id: { notIn: RETIRED_COACH_TASKS } }
