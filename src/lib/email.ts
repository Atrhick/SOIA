/**
 * Email sending utility, backed by Resend.
 *
 * Configuration (see .env):
 *   RESEND_API_KEY  - required to send. Without it nothing is sent.
 *   EMAIL_FROM      - sender, e.g. "NowTransformed <noreply@yourdomain.com>".
 *                     Must be on a domain verified at resend.com/domains.
 *                     Falls back to Resend's shared testing sender, which can
 *                     only deliver to the Resend account owner's own address.
 *
 * Uses the REST API directly rather than the `resend` package - one less
 * dependency, and the call is a single POST.
 */

const RESEND_ENDPOINT = 'https://api.resend.com/emails'
const FALLBACK_FROM = 'NowTransformed <onboarding@resend.dev>'

interface EmailPayload {
  to: string
  subject: string
  html: string
  /** Display name shown as the sender, e.g. "Maria via NowTransformed". The address stays EMAIL_FROM's. */
  fromName?: string
  /** Where replies go, e.g. the member who sent the invitation. */
  replyTo?: string
}

/** "Maria Lopez" + "NowTransformed <noreply@x.org>" -> "Maria Lopez <noreply@x.org>". Strips characters that would break the header. */
export function withDisplayName(from: string, name: string | undefined): string {
  const clean = (name ?? '').replace(/[\r\n<>"]/g, '').trim().slice(0, 80)
  if (!clean) return from
  const m = from.match(/<([^>]+)>/)
  const address = m ? m[1] : from.trim()
  return `"${clean}" <${address}>`
}

const EMAIL_RE = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/

export interface SendResult {
  sent: boolean
  id?: string
  error?: string
}

/**
 * Sends an email. Never throws - callers (password reset, notifications) must
 * not fail because a provider is down or misconfigured. Check the return value
 * if the caller needs to know.
 */
export async function sendEmail({ to, subject, html, fromName, replyTo }: EmailPayload): Promise<SendResult> {
  const apiKey = process.env.RESEND_API_KEY
  const from = withDisplayName(process.env.EMAIL_FROM?.trim() || FALLBACK_FROM, fromName)
  const reply = replyTo && EMAIL_RE.test(replyTo.trim()) ? replyTo.trim() : undefined

  // Keep the console trace in development so links are readable without
  // needing a mailbox.
  if (process.env.NODE_ENV !== 'production') {
    const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
    console.info(`[EMAIL] To: ${to} | From: ${from}${reply ? ` | Reply-To: ${reply}` : ''} | Subject: ${subject}`)
    console.info(`[EMAIL] Body: ${text}`)
  }

  // Local testing: with EMAIL_CAPTURE_DIR set (never in production), each email is written to that
  // folder as an .html file instead of being sent.
  const captureDir = process.env.NODE_ENV !== 'production' ? process.env.EMAIL_CAPTURE_DIR?.trim() : undefined
  if (captureDir) return captureEmail(captureDir, { to, from, reply, subject, html })

  if (!apiKey) {
    console.warn(`[EMAIL] RESEND_API_KEY is not set. Email to ${to} was not sent.`)
    return { sent: false, error: 'RESEND_API_KEY not configured' }
  }

  try {
    const response = await fetch(RESEND_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from, to: [to], subject, html, ...(reply ? { reply_to: reply } : {}) }),
    })

    if (!response.ok) {
      // Resend returns a JSON body describing the problem. Log it, but never
      // let it surface the API key.
      const detail = await response.text()
      console.error(`[EMAIL] Resend rejected the message (${response.status}): ${detail.slice(0, 300)}`)
      return { sent: false, error: `Resend responded ${response.status}` }
    }

    const data = (await response.json()) as { id?: string }
    return { sent: true, id: data.id }
  } catch (error) {
    console.error('[EMAIL] Failed to reach Resend:', error)
    return { sent: false, error: 'Could not reach the email provider' }
  }
}

/** "2026-12-08T22-41-05-123Z_qa-coach@x.test_Your new task.html": safe on Windows and macOS. */
export function captureFileName(at: Date, to: string, subject: string): string {
  const clean = (s: string, max: number) =>
    s.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, max) || 'none'
  return `${at.toISOString().replace(/[:.]/g, '-')}_${clean(to, 80)}_${clean(subject, 80)}.html`
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

async function captureEmail(
  dir: string,
  m: { to: string; from: string; reply?: string; subject: string; html: string }
): Promise<SendResult> {
  try {
    const { mkdir, writeFile } = await import('fs/promises')
    const { join } = await import('path')
    await mkdir(dir, { recursive: true })
    const name = captureFileName(new Date(), m.to, m.subject)
    const head = [`To: ${m.to}`, `From: ${m.from}`, m.reply ? `Reply-To: ${m.reply}` : null, `Subject: ${m.subject}`]
      .filter(Boolean)
      .map((l) => escapeHtml(l as string))
      .join('<br>')
    await writeFile(
      join(dir, name),
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(m.subject)}</title></head><body>` +
        `<pre style="font:13px monospace;background:#f3f4f6;padding:12px">${head}</pre>${m.html}</body></html>`,
      'utf8'
    )
    console.info(`[EMAIL] Captured to ${join(dir, name)} (not sent)`)
    return { sent: true, id: `captured:${name}` }
  } catch (error) {
    console.error('[EMAIL] Could not write the captured email:', error)
    return { sent: false, error: 'Could not write the captured email' }
  }
}

/**
 * Welcome email for a newly created account.
 *
 * Deliberately carries a one-time set-your-password link rather than a
 * generated password - the plaintext never leaves the server, the link
 * expires, and it cannot be reused.
 */
export function buildWelcomeEmail(
  firstName: string,
  roleLabel: string,
  setupUrl: string,
  expiresInDays: number
): string {
  const greeting = firstName?.trim() ? `Hi ${firstName.trim()},` : 'Hi,'
  return `
    <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto; padding: 24px;">
      <h2 style="color: #1a1a1a;">Welcome to NowTransformed</h2>
      <p style="color: #555;">${greeting}</p>
      <p style="color: #555;">
        Your ${roleLabel} account has been created. Choose a password to get started.
      </p>
      <a href="${setupUrl}"
         style="display: inline-block; margin: 24px 0; padding: 12px 24px;
                background: #4f46e5; color: #fff; text-decoration: none;
                border-radius: 8px; font-weight: 600;">
        Set Your Password
      </a>
      <p style="color: #999; font-size: 13px;">
        This link works once and expires in ${expiresInDays} days. If it expires,
        use "Forgot password" on the sign-in page to get a new one.
      </p>
      <p style="color: #bbb; font-size: 12px;">
        Or copy this link: ${setupUrl}
      </p>
    </div>
  `
}

export function buildPasswordResetEmail(resetUrl: string, expiresInMinutes: number): string {
  return `
    <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto; padding: 24px;">
      <h2 style="color: #1a1a1a;">Reset Your Password</h2>
      <p style="color: #555;">
        You requested a password reset. Click the button below to choose a new password.
        This link expires in <strong>${expiresInMinutes} minutes</strong>.
      </p>
      <a href="${resetUrl}"
         style="display: inline-block; margin: 24px 0; padding: 12px 24px;
                background: #4f46e5; color: #fff; text-decoration: none;
                border-radius: 8px; font-weight: 600;">
        Reset Password
      </a>
      <p style="color: #999; font-size: 13px;">
        If you didn't request this, you can safely ignore this email.
        Your password will not change.
      </p>
      <p style="color: #bbb; font-size: 12px;">
        Or copy this link: ${resetUrl}
      </p>
    </div>
  `
}
