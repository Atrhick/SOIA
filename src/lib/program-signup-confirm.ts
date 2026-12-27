/** Signing of the parent's "tap to continue" link (server only). Tested in program-signup-age.test.ts. */
import { createHmac, timingSafeEqual } from 'crypto'

function secret(): string {
  return process.env.NEXTAUTH_SECRET || 'dev-only-secret'
}

/** The code in the parent's link: "<leadId>.<signature>" (HMAC of the lead id and its private token). */
export function confirmCode(leadId: string, leadToken: string): string {
  const sig = createHmac('sha256', secret()).update(`program-lead-confirm:${leadId}:${leadToken}`).digest('hex').slice(0, 40)
  return `${leadId}.${sig}`
}

export function leadIdFromCode(code: string): string | null {
  const m = /^([a-z0-9]{10,40})\.([a-f0-9]{40})$/.exec(code)
  return m ? m[1] : null
}

export function codeMatches(code: string, leadId: string, leadToken: string): boolean {
  const want = Buffer.from(confirmCode(leadId, leadToken))
  const got = Buffer.from(code)
  return want.length === got.length && timingSafeEqual(want, got)
}

