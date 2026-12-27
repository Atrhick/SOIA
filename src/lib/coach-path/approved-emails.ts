/** "You're approved to coach" (QA 2026-12-27). Pure; every value through esc(). Tested in approved-notice.test.ts. */
import { P, esc, layout } from '@/lib/get-involved/emails'

export const APPROVED_SUBJECT = "You're approved to coach"
export const APPROVED_NO_FEE = 'You can welcome your first ambassadors now.'
export const feeLine = (amount: string) => `One last thing: your coach fee of ${amount}, paid once. After that, you can welcome your first ambassadors.`

/** First paragraph: an override coach may not have done all three steps, so it never claims they did. */
export function approvedIntro(firstName: string, override: boolean): string {
  const hi = firstName.trim() ? `Hi ${firstName.trim()}, you did it.` : 'You did it.'
  return override
    ? `${hi} Your background check is clear, and you're approved to coach.`
    : `${hi} All three steps are done, your background check is clear, and you're approved to coach.`
}

/** feeAmount: the open fee after any discount ("$99"), or null when there is no fee row or it is settled. */
export function approvedEmail(p: { firstName: string; override: boolean; feeAmount: string | null; url: string }): { subject: string; html: string } {
  return {
    subject: APPROVED_SUBJECT,
    html: layout(
      `<p style="${P}">${esc(approvedIntro(p.firstName, p.override))}</p>
       <p style="${P}">${esc(p.feeAmount ? feeLine(p.feeAmount) : APPROVED_NO_FEE)}</p>`,
      { label: 'Open my coach path', url: p.url },
      '',
      { audience: 'team' },
    ),
  }
}

export const finalCheckBell = (firstName: string) => `${firstName.trim() || 'A coach'} has finished all three steps. Send the background check permission form.`
