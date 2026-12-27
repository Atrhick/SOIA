/**
 * Whether a role's terms can be accepted, and what's still missing (pure, browser-safe; tested in terms-check.test.ts).
 * The same rule as the Join page and acceptTermsAndJoin: empty terms, or any [placeholder] text, block every role.
 */
const PLACEHOLDER = /\[[^\]\n]{2,}\]/g

export function termsNotReady(body: string | null | undefined): boolean {
  const t = String(body ?? '')
  return !t.trim() || new RegExp(PLACEHOLDER.source).test(t)
}

/** Each different [placeholder] in the terms, in the order they first appear. */
export function placeholdersIn(body: string | null | undefined): string[] {
  return Array.from(new Set(String(body ?? '').match(PLACEHOLDER) ?? []))
}

/** Role Settings: why the role is "Not ready", naming the text still to write (null when ready). */
export function termsNotReadyLine(body: string | null | undefined, roleLabel: string, max = 6): string | null {
  if (!termsNotReady(body)) return null
  if (!String(body ?? '').trim()) return `Not ready: the ${roleLabel} terms are empty, so nobody can join as ${roleLabel} until they're written and saved.`
  const all = placeholdersIn(body)
  const shown = all.slice(0, max).join(', ')
  const more = all.length > max ? `, and ${all.length - max} more` : ''
  return `Not ready: nobody can join as ${roleLabel} until these terms are finished. Still to write: ${shown}${more}. Replace each one with the real text and save.`
}
