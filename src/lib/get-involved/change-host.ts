/**
 * "Change host" on a booked discovery call (Package B, QA 2026-12-30). Pure rules, tested in change-host.test.ts.
 * Who may be picked (eligibleHosts already applies the age rule: 17 and under = admins and Ready, unpaused coaches):
 * - Busy with another call at that time: shown, can't be picked.
 * - No meeting link: shown as "No meeting link yet", can't be picked (nobody gets a call email without a link).
 * - A day off, or outside their weekly times: can be picked with the tick "I've checked with them".
 * - Free: can be picked.
 */
import { TZDate } from '@date-fns/tz'
import { dayKey, type BusyBlock, type HostWindow } from './core'

export type HostFit = 'FREE' | 'DAY_OFF' | 'OUTSIDE_TIMES' | 'BUSY_CALL' | 'NO_LINK'

export interface HostToCheck {
  userId: string
  timezone: string
  meetingUrl: string | null
  availability: readonly HostWindow[]
  blockedDays: readonly string[]
}

/** How a host fits the call's time. Busy with a call beats everything; no link next; then day off, outside times. */
export function hostFit(call: { startsAt: Date; endsAt: Date }, h: HostToCheck, busy: readonly BusyBlock[]): HostFit {
  const s = call.startsAt.getTime(), e = call.endsAt.getTime()
  if (busy.some((b) => b.hostId === h.userId && b.startsAt.getTime() < e && b.endsAt.getTime() > s)) return 'BUSY_CALL'
  if (!h.meetingUrl || !/^https:\/\//i.test(h.meetingUrl.trim())) return 'NO_LINK'
  const z = new TZDate(s, h.timezone)
  if (h.blockedDays.includes(dayKey(z.getFullYear(), z.getMonth(), z.getDate()))) return 'DAY_OFF'
  const startMin = z.getHours() * 60 + z.getMinutes()
  const endMin = startMin + Math.round((e - s) / 60_000)
  const inside = h.availability.some((w) => w.dayOfWeek === z.getDay() && w.startMinute <= startMin && endMin <= w.endMinute)
  return inside ? 'FREE' : 'OUTSIDE_TIMES'
}

export const FIT_LINE: Record<HostFit, string> = {
  FREE: 'Free at that time',
  DAY_OFF: 'Day off',
  OUTSIDE_TIMES: 'Outside their times',
  BUSY_CALL: 'Busy: another call',
  NO_LINK: 'No meeting link yet',
}

/** Busy with a call or no link: never. Day off / outside times: only with the tick. */
export function canPickHost(fit: HostFit, checked: boolean): boolean {
  if (fit === 'FREE') return true
  if (fit === 'DAY_OFF' || fit === 'OUTSIDE_TIMES') return checked
  return false
}

export const needsCheck = (fit: HostFit) => fit === 'DAY_OFF' || fit === 'OUTSIDE_TIMES'

const ORDER: Record<HostFit, number> = { FREE: 0, DAY_OFF: 1, OUTSIDE_TIMES: 1, BUSY_CALL: 2, NO_LINK: 3 }

/** Free first, then the ones that need the tick, then the ones that can't be picked; by name inside each. */
export function sortHosts<T extends { fit: HostFit; name: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => ORDER[a.fit] - ORDER[b.fit] || a.name.localeCompare(b.name))
}

/** Calls whose host can be changed: booked and not started. */
export function canChangeHost(call: { status: string; startsAt: Date }, now: Date): boolean {
  return call.status === 'BOOKED' && call.startsAt.getTime() > now.getTime()
}
