/**
 * Ambassador age rules for approving and editing (QA 2026-12-27). Pure, tested in core.test.ts.
 * Age comes from the date of birth; with none, from the Get Involved age band (Prospect.ageRange), which is kept on
 * purpose (we don't ask those people for a date of birth just for this). No date of birth and no band = unknown.
 * isMinor() itself is unchanged: an unknown age still reads as an adult until staff clear the "No date of birth" list.
 */
import { ageOn } from '@/lib/messaging/guardians'
import type { ConsentState } from '@/lib/ambassador-consent/core'

export type AgeBand = 'UNDER_18' | 'AGE_18_24' | 'AGE_25_55' | 'AGE_56_PLUS'

export const AGE_BAND_LABEL: Record<AgeBand, string> = {
  UNDER_18: 'Under 18',
  AGE_18_24: '18 to 24',
  AGE_25_55: '25 to 55',
  AGE_56_PLUS: '56 and over',
}
export const ageGroupLine = (band: AgeBand) => `Age group: ${AGE_BAND_LABEL[band]}`

/** YYYY-MM-DD that is a real calendar day (2001-02-31 is refused, not rolled over to March). */
export function validYmd(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const d = new Date(`${s}T12:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

export type ApprovalFacts = {
  dateOfBirth: Date | null
  ageBand: AgeBand | null
  /** Ambassador.parentalConsentGiven, or a consent row with givenAt. */
  parentAgreed: boolean
}

/** Why an ambassador can't be approved yet, or null. */
export function approvalAgeRefusal(f: ApprovalFacts, name: string, now = new Date()): string | null {
  const minor = f.dateOfBirth ? ageOn(f.dateOfBirth, now) < 18 : f.ageBand ? f.ageBand === 'UNDER_18' : null
  if (minor === null) return `Add ${name}'s date of birth first, with Edit, so we know their age.`
  if (minor && !f.parentAgreed) return `${name} is under 18, and no parent has agreed yet. Add their parent with Edit to send the consent request, then approve once the parent says yes.`
  return null
}

/** Whether an edit moves someone across 18. wasMinor = isMinor() before the edit (date of birth or parent details). */
export function ageCrossing(wasMinor: boolean, newDob: Date, now = new Date()): 'TO_MINOR' | 'TO_ADULT' | null {
  const nowMinor = ageOn(newDob, now) < 18
  if (nowMinor === wasMinor) return null
  return nowMinor ? 'TO_MINOR' : 'TO_ADULT'
}

export function ageCrossingQuestion(name: string, direction: 'TO_MINOR' | 'TO_ADULT', from: string | null, to: string): string {
  const change = from ? `date of birth ${from} to ${to}` : `date of birth ${to}`
  return direction === 'TO_ADULT'
    ? `This makes ${name} 18 or over (${change}). They'll be treated as an adult: no parent step and the adult message rules. Confirm to save.`
    : `This makes ${name} under 18 (${change}). Their parent will be asked to agree, and until they do, ${name} can't sign in. Confirm to save.`
}

/**
 * Whether Edit shows the parent fields (and asks the parent on save) for someone under 18 with no parent's answer:
 * no parent email on file, or no request yet (or only a closed one). A waiting or expired request has "Send again"
 * on the list instead; a yes or a no is an answer.
 */
export function parentAskNeeded(f: { minor: boolean; parentalConsentGiven: boolean; parentEmail: string | null; consent: ConsentState | null }): boolean {
  if (!f.minor || f.parentalConsentGiven) return false
  if (f.consent === 'GIVEN' || f.consent === 'DECLINED') return false
  return !f.parentEmail?.trim() || f.consent === null || f.consent === 'CLOSED'
}
