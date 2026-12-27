/** Pause (Release 3): what a paused coach sees instead of a young person's or parent's contact details. */
export const CONTACT_HIDDEN_LINE = 'Contact details are hidden while your coaching is paused.'

const CONTACT_FIELDS = [
  'email', 'phone', 'phoneCountryCode', 'address1', 'address2', 'postalCode',
  'parentEmail', 'parentPhone', 'parentPhoneCountryCode',
  'instagramUrl', 'facebookUrl', 'twitterUrl', 'tiktokUrl', 'linkedinUrl', 'youtubeUrl', 'websiteUrl',
] as const

/** A copy with every contact field emptied, so nothing reaches the browser. */
export function withoutContact<T extends object>(row: T): T {
  const out = { ...row } as Record<string, unknown>
  for (const k of CONTACT_FIELDS) if (k in out) out[k] = null
  return out as T
}
