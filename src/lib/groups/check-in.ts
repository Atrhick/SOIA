/**
 * After-meeting check-in (Release 3), pure rules and words. Shared by the card, the action and the admin pages.
 * One tap: Great / Okay / Need help. For groups with someone under 18, also "Was a second adult there?".
 * The coach and the second adult answer separately; neither sees the other's answer. Never affects Ready.
 */
export const CHECK_IN_ANSWERS = ['GREAT', 'OKAY', 'NEED_HELP'] as const
export type CheckInAnswer = (typeof CHECK_IN_ANSWERS)[number]
export type CheckInRole = 'COACH' | 'SECOND_ADULT'

export const ANSWER_LABEL: Record<CheckInAnswer, string> = { GREAT: 'Great', OKAY: 'Okay', NEED_HELP: 'Need help' }

/** The card shows for 7 days after the meeting ends; nothing runs on a timer. */
export const CHECK_IN_DAYS = 7
export const CHECK_IN_WINDOW_MS = CHECK_IN_DAYS * 24 * 60 * 60 * 1000

export const CHECK_IN_QUESTION = 'How did the meeting go?'
export const EMERGENCY_LINE = 'If anyone is in danger, call your local emergency number now. This button is not for emergencies.'
export const SECOND_ADULT_QUESTION: Record<CheckInRole, string> = {
  COACH: 'Was a second adult there the whole time?',
  SECOND_ADULT: 'Were you there the whole time?',
}
export const CHECK_IN_THANKS: Record<CheckInAnswer, string> = {
  GREAT: 'Thanks. Glad it went well.',
  OKAY: 'Thanks for letting us know.',
  NEED_HELP: "Thanks. We've told the admin team, and someone will get in touch.",
}
export const CHECK_IN_CLOSED = 'This check-in has closed.'
export const CHECK_IN_ALREADY = "You've already answered for this meeting."
export const CHECK_IN_NEEDS_SECOND_ADULT = 'Please answer the second-adult question too.'
export const VIEWING_AS_READ_ONLY = "You're viewing as someone else, so you can't answer for them."

/** Open while the meeting has ended, not cancelled, and ended less than 7 days ago. */
export function checkInOpen(s: { endsAt: Date; cancelled: boolean }, now: Date = new Date()): boolean {
  const ended = s.endsAt.getTime()
  return !s.cancelled && ended <= now.getTime() && now.getTime() - ended < CHECK_IN_WINDOW_MS
}

/** The admins' bell words. No young people's names: only the adult, the group and the date. */
export function needHelpLine(adult: string, group: string, when: string): string {
  return `${adult} asked for help after ${group}'s meeting on ${when}.`
}
export function noSecondAdultLine(adult: string, role: CheckInRole, group: string, when: string): string {
  return role === 'COACH'
    ? `${adult} says a second adult wasn't there the whole time at ${group}'s meeting on ${when}.`
    : `${adult}, the second adult, says they weren't there the whole time at ${group}'s meeting on ${when}.`
}
