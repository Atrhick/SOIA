/** The parent's "tap to continue" email for a child sign-up on a program page. Pure; every value through esc(). */
import { P, SMALL, esc, layout } from '@/lib/get-involved/emails'

const names = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)

export function parentConfirmEmail(p: { childFirstNames: string[]; programName: string; confirmUrl: string; days: number }): { subject: string; html: string } {
  const who = names(p.childFirstNames.map((n) => n.trim()).filter(Boolean)) || 'your child'
  return {
    subject: `Please confirm: ${who} for ${p.programName}`,
    html: layout(
      `<p style="${P}">Someone signed up ${esc(who)} for ${esc(p.programName)}. If this was you, tap here to continue.</p>
       <p style="${SMALL}">The link works for ${p.days} days. If this wasn't you, ignore this email and nothing more will happen.</p>`,
      { label: 'Yes, this was me. Continue', url: p.confirmUrl },
      '',
      { audience: 'team' },
    ),
  }
}
