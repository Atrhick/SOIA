/**
 * Practice night emails (Package B). Times in the reader's own zone, US date style ("Thu, Jan 14, 7 pm CT").
 * Team emails (no stop/delete footer). Every value goes through esc().
 */
import { esc, layout, P, SMALL, type Mail } from '@/lib/get-involved/emails'
import { fmtNight, isLink } from './practice-nights'

export type CoachNightKind = 'INVITED' | 'MOVED' | 'CHANGED' | 'CANCELLED' | 'REMOVED' | 'REMINDER'
export type HostNightKind = 'HOSTING' | 'CHANGED' | 'CANCELLED' | 'NOT_HOSTING' | 'REMINDER'

export interface NightMailFacts {
  firstName: string
  startsAt: Date
  zone: string
  place: string
  hostName: string
  pageUrl: string
  calendarUrl: string
  /** For HOSTING / host REMINDER: who's coming. */
  coming?: string[]
}

function whereLine(place: string) {
  return isLink(place) ? `<a href="${esc(place)}" style="color:#0369a1">Join link</a>` : esc(place)
}

function box(f: NightMailFacts) {
  return `<div style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:12px;padding:14px 16px;margin:0 0 14px">
    <div style="font-weight:700;color:#111827;font-size:15px">${esc(fmtNight(f.startsAt, f.zone))}</div>
    <div style="${SMALL};margin:4px 0 0">Practice night with ${esc(f.hostName)} · ${whereLine(f.place)}</div>
  </div>`
}

const calendarLine = (f: NightMailFacts) => `<p style="${SMALL}"><a href="${esc(f.calendarUrl)}" style="color:#0369a1">Add it to your calendar</a> (an updated file replaces the old one).</p>`

export function coachNightEmail(kind: CoachNightKind, f: NightMailFacts): Mail {
  const when = fmtNight(f.startsAt, f.zone)
  const hi = `Hi ${esc(f.firstName)},`
  if (kind === 'CANCELLED' || kind === 'REMOVED') {
    return {
      subject: kind === 'CANCELLED' ? `Practice night on ${when} is cancelled` : 'You’re off that practice night',
      html: layout(`<p style="${P}">${hi} ${kind === 'CANCELLED' ? `the practice night on <strong>${esc(when)}</strong> is cancelled.` : `you’re no longer on the practice night on <strong>${esc(when)}</strong>.`} We’ll invite you to another one. Nothing for you to do.</p>`, { label: 'Open my coach path', url: f.pageUrl }, '', { audience: 'team' }),
    }
  }
  const lead = kind === 'INVITED'
    ? 'you’re invited to a practice night. It’s a relaxed run-through with a small group. Come as you are.'
    : kind === 'MOVED'
      ? 'we’ve moved you to a different practice night. Here’s the new one.'
      : kind === 'CHANGED'
        ? 'your practice night has changed. Here are the new details.'
        : 'a quick reminder: your practice night is tomorrow.'
  const subject = kind === 'INVITED' ? `You’re invited: practice night, ${when}` : kind === 'MOVED' ? `Your practice night is now ${when}` : kind === 'CHANGED' ? `Practice night update: ${when}` : `Tomorrow: practice night, ${when}`
  return {
    subject,
    html: layout(`<p style="${P}">${hi} ${lead}</p>${box(f)}${calendarLine(f)}${kind === 'MOVED' ? `<p style="${SMALL}">If you added the old night to your calendar, please delete it.</p>` : ''}<p style="${SMALL}">Can’t make it? Tap “I can’t make it” on your coach path and we’ll find you another night.</p>`, { label: 'Open my coach path', url: f.pageUrl }, '', { audience: 'team' }),
  }
}

export function hostNightEmail(kind: HostNightKind, f: NightMailFacts): Mail {
  const when = fmtNight(f.startsAt, f.zone)
  const hi = `Hi ${esc(f.firstName)},`
  if (kind === 'CANCELLED' || kind === 'NOT_HOSTING') {
    return {
      subject: kind === 'CANCELLED' ? `Practice night on ${when} is cancelled` : `You’re no longer hosting the practice night on ${when}`,
      html: layout(`<p style="${P}">${hi} ${kind === 'CANCELLED' ? `the practice night on <strong>${esc(when)}</strong> is cancelled.` : `another host is taking the practice night on <strong>${esc(when)}</strong>.`} Nothing for you to do. Thank you.</p>`, undefined, '', { audience: 'team' }),
    }
  }
  const coming = f.coming && f.coming.length ? `<p style="${P}"><strong>Coming:</strong> ${f.coming.map(esc).join(', ')}</p>` : `<p style="${P}">Your practice night page shows who’s coming.</p>`
  const lead = kind === 'HOSTING' ? 'thank you for hosting a practice night.' : kind === 'CHANGED' ? 'the practice night you’re hosting has changed.' : 'a quick reminder: you’re hosting a practice night tomorrow.'
  const subject = kind === 'HOSTING' ? `You’re hosting a practice night, ${when}` : kind === 'CHANGED' ? `Practice night update: ${when}` : `Tomorrow: you’re hosting a practice night, ${when}`
  return {
    subject,
    html: layout(`<p style="${P}">${hi} ${lead}</p>${box(f)}${coming}<p style="${SMALL}">Afterwards, mark each coach Done or Second try on your practice night page (open for 7 days after).</p>${calendarLine(f)}`, { label: 'Open the practice night', url: f.pageUrl }, '', { audience: 'team' }),
  }
}
