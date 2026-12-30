/** E11 "Your login is ready" and the inviter's "joined your team" note. See ./index.ts for the rules. */
import { Mail, P, SMALL, esc, layout } from '../emails'
import { canInvite } from '../core'

export const FIRST_STEP_INVITE = "Your first step: share your own Get Involved link with one person today. That's One-A-Day."
export const FIRST_STEP_LOOK_AROUND = 'Your first step: sign in and have a look around.'

/**
 * The first-step line in E11. Only people who really have an invite link are told to share it: coaches
 * and ambassadors (canInvite) whose public invite page is on. Associates (service provider, business
 * affiliate, volunteer) have no link, and a 17-and-under whose parent didn't allow the public page has
 * User.invitePageOffAt set (Release B).
 */
export function firstStepLine(p: { userRole: string | null | undefined; invitePageOff: boolean }): string {
  return canInvite(p.userRole) && !p.invitePageOff ? FIRST_STEP_INVITE : FIRST_STEP_LOOK_AROUND
}

/** Release C: an ambassador's first step is the same everywhere (welcome page, this email, their home page). */
export function talkToCoachLine(coachFirst: string | null | undefined): string {
  return coachFirst?.trim()
    ? `Your first step: talk to your coach, ${coachFirst.trim()}. Sign in and tap "Message ${coachFirst.trim()}" at the top of your home page.`
    : "Your first step: sign in. We're matching you with a coach, and they'll say hello soon."
}

export function accountReadyEmail(p: {
  firstName: string
  roleLabel: string
  email: string
  signInUrl: string
  /** e.g. "Coach program, $99.00 (one time) · Nov 14, 2026"; null for free roles. */
  receipt: string | null
  prospectId?: string | null
  /** firstStepLine(...): the invite line only when they can share a link. */
  firstStep: string
}): Mail {
  return {
    subject: `Welcome to the NowTransformed team, ${p.firstName}`,
    html: layout(
      `<p style="${P}">Hi ${esc(p.firstName)}, you're officially a NowTransformed <strong>${esc(p.roleLabel)}</strong>. Welcome to the community.</p>
       <div style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:12px;padding:14px 16px;margin:0 0 14px">
         <div style="color:#111827;font-size:14px">Sign in with <strong>${esc(p.email)}</strong></div>
         ${p.receipt ? `<div style="${SMALL};margin:6px 0 0">Receipt: ${esc(p.receipt)}</div>` : ''}
       </div>
       <p style="${P}">${esc(p.firstStep)}</p>`,
      { label: 'Sign in', url: p.signInUrl },
      '',
      { prospectId: p.prospectId },
    ),
  }
}

export function inviterJoinedEmail(p: { inviterFirst: string; prospectName: string; roleLabel: string; teamUrl: string }): Mail {
  return {
    subject: `${p.prospectName} joined your team`,
    html: layout(
      `<p style="${P}">Great news, ${esc(p.inviterFirst)}: <strong>${esc(p.prospectName)}</strong> just joined NowTransformed as a ${esc(p.roleLabel)}. They're on your team now, and it counts on the One-A-Day leaderboard.</p>
       <p style="${P}">A quick welcome from you means a lot in the first week.</p>`,
      { label: 'See my team', url: p.teamUrl },
      '',
      { audience: 'team' },
    ),
  }
}
