/**
 * Coach roles after the discovery call (coach path, Release 2): no assessment questions and no orientation video.
 * One email with the link to Join (terms, password, and whatever Join asks for the role).
 */
import { Mail, P, SMALL, esc, layout } from '../emails'

export function coachJoinEmail(p: { firstName: string; roleLabel: string; url: string; prospectId?: string | null }): Mail {
  return {
    subject: `Great talking with you, ${p.firstName}: your next step`,
    html: layout(
      `<p style="${P}">Hi ${esc(p.firstName)}, thank you for the conversation today. We're glad you'd like to join us as a <strong>${esc(p.roleLabel)}</strong>.</p>
       <p style="${P}">Your next step is to read the terms and choose your password. It takes about 5 minutes.</p>
       <p style="${P}">Once you're in, you'll see your three coach steps: Meet us, Coach Ready and a practice night. We'll walk you through each one.</p>`,
      { label: 'Read the terms and join', url: p.url },
      `<p style="${SMALL}">This link works for 14 days. If it expires, open it anyway and we'll send you a fresh one.</p>`,
      { prospectId: p.prospectId },
    ),
  }
}
