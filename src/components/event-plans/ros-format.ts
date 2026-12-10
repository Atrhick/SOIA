// Run of show: small display helpers shared by the page (client) and the printed copy (server). Pure.
import type { RosDTO } from '@/lib/event-plans/ros-server'
import { fmtDay } from './overview-format'

/** "Version 3 · draft · locks Thu 22 Apr · after that, changes go through Shirley Smith" or "Version 3 · locked Thu 22 Apr". */
export function rosStateText(ros: Pick<RosDTO, 'version' | 'locked' | 'lockedOn' | 'lockDay' | 'eventLead'>): string {
  if (ros.locked) return `Version ${ros.version} · locked ${fmtDay(ros.lockedOn ?? ros.lockDay)}`
  return `Version ${ros.version} · draft · locks ${fmtDay(ros.lockDay)} · after that, changes go through ${ros.eventLead.name}`
}

/** Day label for a row: on every row off the event day, and on the first row of the event day. */
export function showDayFor(rows: { day: string }[], i: number, eventDay: string): boolean {
  return rows[i].day !== eventDay || i === 0 || rows[i - 1].day !== rows[i].day
}
