import { Fragment, createElement, type ReactNode } from 'react'

/**
 * Keeps the app's fixed words ("sign-up", "check-in", "sign-out", "walk-up", "under-18s", "re-check-in") and "under 18" on one line
 * by wrapping each in `<span className="whitespace-nowrap">`. The text itself is untouched (plain "-" and a
 * normal space), so the page text, find-in-page and copy/paste match what was written. QA rejected the
 * invisible-character tricks (U+2011 is missing from Inter; U+2060 broke `innerText.includes('under-18')`).
 *
 * Use for display only: never in attributes (aria-label, placeholder, title, option values) or class names.
 */

// Built with RegExp because the tsconfig target is below ES6 (no `u` flag on a literal). No lookbehind: older
// iPhone Safari can't parse one, and this ships to the desk. Every match starts at a word start because the
// second branch consumes whole words, so "thunder 18" never matches.
const PART = "[\\p{L}\\p{N}][\\p{L}\\p{N}'’]*"
const UNDER_18 = `[Uu]nder\\s+18(?!\\p{N})[\\p{L}'’]*(?:-${PART})*`
const WORD = `${PART}(?:-${PART})*`
const pattern = () => new RegExp(`${UNDER_18}|${WORD}`, 'gu')

/**
 * Only the app's own fixed words are kept whole (QA E3, 2026-12-10). Anything else, including hyphenated words
 * people type (titles, notes, URLs), wraps normally, so a long typed token can never push a phone page sideways.
 */
const KEEP = /^(?:re-)?(?:sign-ups?|check-ins?|check-outs?|sign-outs?|walk-ups?|under-18s?|under\s+18s?)(?:['’]s)?$/i
const keepWhole = (word: string) => KEEP.test(word)

/** The text with every hyphenated word and "under 18" wrapped in a nowrap span. Plain text = the same string back. */
export function nb(text: string | null | undefined): ReactNode {
  if (!text) return text ?? null
  const out: ReactNode[] = []
  const re = pattern()
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    if (!keepWhole(m[0])) continue
    if (m.index > last) out.push(text.slice(last, m.index))
    out.push(createElement('span', { key: out.length, className: 'whitespace-nowrap' }, m[0]))
    last = m.index + m[0].length
  }
  if (!out.length) return text
  if (last < text.length) out.push(text.slice(last))
  // ONE wrapper span (QA E1/E2): inside a flex or inline-flex parent (buttons, pills, links with icons) the label
  // stays a single flex item, so the spaces around the kept words survive and gap never spaces them out.
  return createElement('span', null, ...out)
}

// createElement rather than JSX so the unit test (plain .ts under vitest) needs no JSX runtime set-up.
/** `<NoBreak>{text}</NoBreak>`: see `nb`. Anything that isn't a string is rendered as it is. */
export function NoBreak({ children }: { children?: ReactNode }) {
  return createElement(Fragment, null, typeof children === 'string' ? nb(children) : children)
}
