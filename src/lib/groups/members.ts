// Pure: who sits in an ambassador group's chat. Tested in members.test.ts.
import { isMinor } from '@/lib/messaging/guardians'

export type AmbLite = {
  id: string
  userId: string | null
  parentUserId: string | null
  dateOfBirth: Date | null
  parentFirstName: string | null
  parentLastName: string | null
  parentEmail: string | null
  parentPhone: string | null
}

/**
 * User ids who belong in the group chat: coach (+ second adult) + ambassadors + parents of under-18s. "Under 18" is
 * isMinor() (guardians.ts): with no date of birth, parent details on file count, as in messaging.
 */
export function chatUserIds(coachUserId: string, ambassadors: AmbLite[], now = new Date(), secondAdultUserId: string | null = null): string[] {
  const ids = new Set<string>([coachUserId])
  // The second adult (second-adult.ts) is in the chat too: chat, calendar and meeting link only.
  if (secondAdultUserId) ids.add(secondAdultUserId)
  for (const a of ambassadors) {
    if (a.userId) ids.add(a.userId)
    if (a.parentUserId && isMinor({ ...a, userId: a.userId ?? '' }, now)) ids.add(a.parentUserId)
  }
  return Array.from(ids)
}
