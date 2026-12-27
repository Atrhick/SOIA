/**
 * Coach roles after the discovery call (coach path, Release 2): no assessment questions and no orientation video.
 * One email with the link to Join (terms, password, and whatever Join asks for the role).
 */
import { Mail, P, SMALL, esc, layout } from '../emails'

export function coachJoinEmail(p: { firstName: string; roleLabel: string; url: string; prospectId?: string | null }): Mail {
  return {
    subject: `Great talking with you, ${p.firstName}: your next step`,
    html: layout(
      `<p style="${P}">Hi ${esc(p.firstName)}, thank you for talking with us. We're glad you'd like to join us as a <strong>${esc(p.roleLabel)}</strong>.</p>
       <p style="${P}">Your next step is to read the terms and choose your password. It takes about 5 minutes.</p>
       <p style="${P}">Once you're in, you'll see your three coach steps: Meet us, Coach Ready and a practice night. We'll walk you through each one.</p>`,
      { label: 'Read the terms and join', url: p.url },
      `<p style="${SMALL}">This link works for 14 days. If it expires, open it anyway and we'll send you a fresh one.</p>`,
      { prospectId: p.prospectId },
    ),
  }
}

/** The one friendly reminder, COACH_JOIN_REMINDER_DAYS after the link went out. Same link (only its clock restarts). */
export function coachJoinReminderEmail(p: { firstName: string; roleLabel: string; url: string; prospectId?: string | null }): Mail {
  return {
    subject: `${p.firstName}, your place as a ${p.roleLabel} is waiting`,
    html: layout(
      `<p style="${P}">Hi ${esc(p.firstName)}, a quick reminder: your link to join us as a <strong>${esc(p.roleLabel)}</strong> is ready whenever you are.</p>
       <p style="${P}">Read the terms and choose your password. It takes about 5 minutes. Then you'll see your three coach steps.</p>`,
      { label: 'Read the terms and join', url: p.url },
      `<p style="${SMALL}">This is the only reminder we'll send. The link works for 14 days from today.</p>`,
      { prospectId: p.prospectId },
    ),
  }
}
