/** Release B: emails about the parent's approval of a 17-and-under's role. See ./index.ts for the rules. */
import { Mail, P, SMALL, esc, layout } from '../emails'

/** To the parent: the private link (first send, "send again", and the day 2 / day 7 reminders). */
export function roleApprovalRequestEmail(p: {
  parentFirst: string
  childFirst: string
  roleLabel: string
  hostName: string | null
  url: string
  reminder?: 1 | 2 | null
}): Mail {
  const hi = p.parentFirst ? `Hi ${esc(p.parentFirst)},` : 'Hello,'
  const lead = p.reminder === 2
    ? `${esc(p.childFirst)} is still waiting for your okay before they can join as a ${esc(p.roleLabel)}. This is our last reminder.`
    : p.reminder === 1
      ? `A quick reminder: ${esc(p.childFirst)} needs your okay before they can join as a ${esc(p.roleLabel)}.`
      : `${esc(p.childFirst)} would like to join NowTransformed as a <strong>${esc(p.roleLabel)}</strong>${p.hostName ? `, as you talked about with ${esc(p.hostName)}` : ''}. Before we make their login, we need your okay.`
  return {
    subject: p.reminder ? `Reminder: ${p.childFirst} needs your okay` : `Your okay for ${p.childFirst} to join as a ${p.roleLabel}`,
    html: layout(
      `<p style="${P}">${hi}</p>
       <p style="${P}">${lead}</p>
       <p style="${P}">The page tells you what the role involves and shows the terms. You can say yes or no there.</p>
       <p style="${SMALL}">The link works for 14 days and is only for you. Opening it doesn't agree to anything.</p>`,
      { label: 'Read and decide', url: p.url },
    ),
  }
}

/** To the young person after their parent said yes. */
export function teenRoleApprovedEmail(p: { firstName: string; parentFirst: string; url: string }): Mail {
  return {
    subject: `${p.parentFirst || 'Your parent'} said yes, ${p.firstName}!`,
    html: layout(
      `<p style="${P}">Hi ${esc(p.firstName)}, great news: ${p.parentFirst ? esc(p.parentFirst) : 'your parent or guardian'} said yes to your role. Carry on where you left off. When you get to the last step, you'll read the terms and agree to them yourself too.</p>`,
      { label: 'Carry on', url: p.url },
    ),
  }
}

/** To the young person after their parent said no. Kind, and nothing is deleted. */
export function teenRoleDeclinedEmail(p: { firstName: string; hostName: string | null }): Mail {
  return {
    subject: `About your NowTransformed role, ${p.firstName}`,
    html: layout(
      `<p style="${P}">Hi ${esc(p.firstName)}, your parent or guardian has decided not to say yes to this role for now. That's their call to make, and it's okay.</p>
       <p style="${P}">Thank you for the time you've put in so far. We haven't deleted anything. If things change, they can talk to ${p.hostName ? esc(p.hostName) : 'our team'}.</p>`,
    ),
  }
}

/** To the call's host when the parent said no (admins get a bell notice). First name only. */
export function hostRoleDeclinedEmail(p: { hostFirst: string; childFirst: string; roleLabel: string; recordUrl: string }): Mail {
  return {
    subject: `${p.childFirst}'s parent said no to the ${p.roleLabel} role`,
    html: layout(
      `<p style="${P}">Hi ${esc(p.hostFirst)}, ${esc(p.childFirst)}'s parent or guardian said no to the ${esc(p.roleLabel)} role. No login will be made. We've told ${esc(p.childFirst)} kindly, and nothing has been deleted.</p>`,
      { label: 'Open the call record', url: p.recordUrl },
      '',
      { audience: 'team' },
    ),
  }
}
