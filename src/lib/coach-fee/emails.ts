/**
 * Coach fee emails (the coach is signed up by now, so no prospect footer links). Every value goes through esc().
 */
import { Mail, P, SMALL, appUrl, esc, layout } from '@/lib/get-involved/emails'
import { REFUND_RULE_LINE, dollars } from '@/lib/discounts/core'

/** Fee / Discount / Paid lines, shared by the coach receipt and the Join login email. */
export function receiptLinesHtml(r: { listCents: number; discountCents: number; paidCents: number; covered: boolean }): string {
  const row = (label: string, value: string, strong = false) =>
    `<tr><td style="padding:4px 0;color:#374151">${esc(label)}</td><td style="padding:4px 0;text-align:right;${strong ? 'font-weight:700;color:#111827' : 'color:#374151'}">${esc(value)}</td></tr>`
  return `<table role="presentation" style="width:100%;border-collapse:collapse;margin:8px 0 16px;font-size:15px">
    ${row('Fee', dollars(r.listCents))}
    ${r.discountCents > 0 ? row('Discount', `-${dollars(r.discountCents)}`) : ''}
    ${row(r.covered ? 'To pay' : 'Paid', dollars(r.paidCents), true)}
  </table>`
}

export function coachFeeReceiptEmail(p: { firstName: string; roleLabel: string; listCents: number; discountCents: number; paidCents: number }): Mail {
  const covered = p.paidCents === 0
  return {
    subject: covered ? `Your ${p.roleLabel} fee is covered` : `Receipt: your ${p.roleLabel} fee`,
    html: layout(
      `<p style="${P}">Hi ${esc(p.firstName)}, ${covered ? `your ${esc(p.roleLabel)} fee is covered, so there's nothing to pay.` : `thank you. We've received your ${esc(p.roleLabel)} fee.`}</p>
       ${receiptLinesHtml({ ...p, covered })}
       ${covered ? '' : `<p style="${SMALL}">${esc(REFUND_RULE_LINE)}</p>`}`,
      { label: 'Open my coach path', url: appUrl('/coach/onboarding') },
      '',
      { audience: 'team' },
    ),
  }
}

export function coachFeeReminderEmail(p: { firstName: string; roleLabel: string; dueCents: number; online: boolean }): Mail {
  return {
    subject: `${p.firstName}, your ${p.roleLabel} fee`,
    html: layout(
      `<p style="${P}">Hi ${esc(p.firstName)}, a quick reminder that your ${esc(p.roleLabel)} fee of <strong>${esc(dollars(p.dueCents))}</strong> is still open.</p>
       <p style="${P}">${p.online ? 'You can pay it from your coach path whenever you are ready.' : 'Our team will contact you about payment. If you have a discount code, you can add it on your coach path.'}</p>
       <p style="${SMALL}">${esc(REFUND_RULE_LINE)}</p>`,
      { label: 'Open my coach path', url: appUrl('/coach/onboarding') },
      `<p style="${SMALL}">This is the only reminder we'll send about it.</p>`,
      { audience: 'team' },
    ),
  }
}
