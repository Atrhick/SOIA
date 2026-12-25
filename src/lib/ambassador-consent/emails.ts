/** Emails for parent consent (pure: { subject, html }). Every value from a person is escaped. */
import { appUrl, esc, layout, P, SMALL } from '@/lib/get-involved/emails'
import { CONSENT_LINK_DAYS } from './core'

const team = { audience: 'team' as const }

/** To the parent: the private link. Never the young person's password or login details. */
export function parentConsentRequestEmail(i: { parentFirst: string; childFirst: string; coachName: string | null; token: string }) {
  const url = appUrl(`/parent-consent/${i.token}`)
  const body = `
    <p style="${P}">Hi ${esc(i.parentFirst || 'there')},</p>
    <p style="${P}">${esc(i.childFirst)} has been signed up as a NowTransformed youth ambassador${i.coachName ? `, with ${esc(i.coachName)} as their coach` : ''}. NowTransformed is a youth leadership development program.</p>
    <p style="${P}">Because ${esc(i.childFirst)} is under 18, we need your okay first. ${esc(i.childFirst)} can't sign in until you confirm.</p>`
  const after = `
    <p style="${SMALL}">The link is just for you and works for ${CONSENT_LINK_DAYS} days. On the page you can say yes or no. If you didn't expect this email, you can ignore it and nothing will change.</p>`
  return { subject: `Your okay for ${i.childFirst} to join NowTransformed`, html: layout(body, { label: 'Review and give consent', url }, after, team) }
}

/** To the young person, once the parent has said yes. */
export function canSignInEmail(i: { firstName: string }) {
  const body = `
    <p style="${P}">Hi ${esc(i.firstName)},</p>
    <p style="${P}">Good news: your parent or guardian has given their okay, so your NowTransformed account is ready. You can sign in now with the email and password you were given.</p>`
  return { subject: 'You can sign in to NowTransformed now', html: layout(body, { label: 'Sign in', url: appUrl('/ambassador-login') }, '', team) }
}
