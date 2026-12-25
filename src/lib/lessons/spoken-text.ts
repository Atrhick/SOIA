/**
 * What the device voice actually says, and how to map back to the page text. Pure, browser-safe.
 *
 * The page keeps its spelling ("NowTRANSFORMED", "16-24", "yes/no", a name). The voice gets a
 * spoken version ("Now Transformed", "16 to 24", "yes or no", "wan jeeroo"). Because the two have
 * different lengths, toSpoken also returns a map from a character in the spoken text to the
 * character it came from in the page text, so word highlighting still lands on the right word.
 *
 * "Say it like this" (course.md `## Say it like this`, one `- Word: how to say it` per line) fixes
 * a name or word for the voice only.
 */

export interface SayAs {
  word: string
  say: string
}

export interface Spoken {
  text: string
  /** Character in `text` -> character in the page text it came from. */
  toPage: (spokenIndex: number) => number
}

const isLetter = (c: string | undefined) => !!c && /[A-Za-z\u00C0-\u024F]/.test(c)
const isDigit = (c: string | undefined) => !!c && c >= '0' && c <= '9'
const isWordChar = (c: string | undefined) => isLetter(c) || isDigit(c) || c === "'" || c === '’'

/**
 * A rule matches at one position of the page text (sticky regex) and says what to speak instead.
 * `ok` can look at the characters around the match (for word edges).
 */
interface Rule {
  re: RegExp
  say: (m: RegExpExecArray) => string
  ok?: (text: string, start: number, end: number) => boolean
}

const isApostrophe = (c: string | undefined) => c === "'" || c === '’'
/** The word may end here: at a non-word character, or before a possessive 's / ’s or a bare ’ (the 's stays spoken). */
const endsWord = (text: string, end: number) =>
  !isWordChar(text[end]) ||
  (isApostrophe(text[end]) && ((/[sS]/.test(text[end + 1] ?? '') && !isWordChar(text[end + 2])) || !isWordChar(text[end + 1])))
const wordEdges = (text: string, start: number, end: number) => !isWordChar(text[start - 1]) && endsWord(text, end)

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Adds the sticky flag (the project's TypeScript target rejects `y` in a literal). */
const sticky = (re: RegExp) => new RegExp(re.source, re.flags + 'y')

const BASE_RULES: Rule[] = [
  // The brand: voices spell out the capitals.
  { re: sticky(/now\s?transformed/i), say: () => 'Now Transformed', ok: wordEdges },
  { re: sticky(/24\s?\/\s?7/), say: () => 'day and night', ok: wordEdges },
  { re: sticky(/e\.\s?g\.,?/i), say: () => 'for example,', ok: (t, s) => !isWordChar(t[s - 1]) },
  { re: sticky(/i\.\s?e\.,?/i), say: () => 'that is,', ok: (t, s) => !isWordChar(t[s - 1]) },
  { re: sticky(/etc\./i), say: () => 'and so on.', ok: (t, s) => !isWordChar(t[s - 1]) },
  { re: sticky(/vs\.?/i), say: () => 'versus', ok: (t, s, e) => !isWordChar(t[s - 1]) && !isLetter(t[e]) },
  // A web address: say just the site ("a.com"), never the path.
  // (Punctuation after the address, like a full stop, is left in place.)
  { re: sticky(/https?:\/\/(?:www\.)?([^\s/?#]+?)(?:[/?#]\S*?)?(?=[.,;:!?)]*(?:\s|$))/i), say: (m) => m[1] },
  // Number ranges: 16-24, 16 – 24 (not dates, phone numbers like 555-1234 or 3-part runs).
  {
    re: sticky(/(\d{1,4})\s?[-–—]\s?(\d{1,4})/),
    say: (m) => `${m[1]} to ${m[2]}`,
    ok: (t, s, e) => {
      const m = t.slice(s, e).match(/^(\d+)\s?[-–—]\s?(\d+)$/)
      const phone = !!m && m[1].length === 3 && m[2].length === 4
      return !phone && !isDigit(t[s - 1]) && t[s - 1] !== '-' && !isDigit(t[e]) && !/^[-–—/]\d/.test(t.slice(e, e + 2))
    },
  },
  { re: sticky(/and\s?\/\s?or/i), say: () => 'and or', ok: wordEdges },
  // A long dash gives no pause in Windows voices: speak it as a comma.
  { re: sticky(/\s+[—–]\s+|—/), say: () => ', ' },
  // A slash between words: "yes/no" -> "yes or no".
  { re: sticky(/\s?\/\s?/), say: () => ' or ', ok: (t, s, e) => isLetter(t[s - 1]) && isLetter(t[e]) },
  // Arrows and leftover marks are never spoken.
  { re: sticky(/->|=>|<-|[→←↑↓⇒⇐➜➔]/), say: () => ' ' },
  { re: sticky(/_{2,}|[*#`~|\\]+/), say: () => ' ' },
]

/** Turns page text into what the voice says, with a map back to the page. */
export function toSpoken(page: string, sayAs: SayAs[] = []): Spoken {
  const custom: Rule[] = [...sayAs]
    .filter((s) => s.word.trim() && s.say.trim())
    .sort((a, b) => b.word.length - a.word.length)
    .map((s) => ({ re: new RegExp(escapeRe(s.word.trim()), 'iy'), say: () => s.say.trim(), ok: wordEdges }))
  const rules = [...custom, ...BASE_RULES]
  // Every spoken character remembers the page character it came from.
  const chars: string[] = []
  const from: number[] = []
  let i = 0
  while (i < page.length) {
    let hit: { len: number; say: string } | null = null
    for (const r of rules) {
      r.re.lastIndex = i
      const m = r.re.exec(page)
      if (!m || !m[0].length) continue
      if (r.ok && !r.ok(page, i, i + m[0].length)) continue
      hit = { len: m[0].length, say: r.say(m) }
      break
    }
    if (hit) {
      for (const c of hit.say) {
        chars.push(c)
        from.push(i)
      }
      i += hit.len
    } else {
      chars.push(page[i])
      from.push(i)
      i++
    }
  }
  // Tidy what the rules leave: no double spaces, no space before punctuation, no doubled commas,
  // nothing at the start but words.
  const text: string[] = []
  const map: number[] = []
  for (let k = 0; k < chars.length; k++) {
    const c = chars[k]
    const prev = text[text.length - 1]
    if (/\s/.test(c)) {
      let n = k + 1
      while (n < chars.length && /\s/.test(chars[n])) n++
      if (!text.length || prev === ' ' || n >= chars.length || /[,.;:!?]/.test(chars[n])) continue
      text.push(' ')
      map.push(from[k])
      continue
    }
    if (c === ',' && (!text.length || prev === ',' || /[.;:!?]/.test(prev ?? ''))) continue
    text.push(c)
    map.push(from[k])
  }
  return {
    text: text.join(''),
    toPage: (n: number) => (map.length ? map[Math.max(0, Math.min(map.length - 1, n))] : 0),
  }
}

/** Reads `- Word: how to say it` lines. */
export function parseSayLines(lines: string[]): { sayAs: SayAs[]; problems: string[] } {
  const sayAs: SayAs[] = []
  const problems: string[] = []
  for (const raw of lines) {
    const line = raw.trim()
    if (!line) continue
    const m = line.match(/^[-*+]\s+(.+?)\s*:\s*(.+?)\s*$/)
    if (!m) {
      problems.push(`"${line.slice(0, 60)}" should look like "- Wanjiru: wan jeeroo".`)
      continue
    }
    const word = m[1].replace(/[*_`]/g, '').trim()
    if (sayAs.some((s) => s.word.toLowerCase() === word.toLowerCase())) {
      problems.push(`"${word}" is listed twice; the first one is used.`)
      continue
    }
    sayAs.push({ word, say: m[2] })
  }
  return { sayAs, problems }
}

/** Reads the stored list (LMSCourse.sayAs), dropping anything malformed. */
export function readSayAs(raw: unknown): SayAs[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((x): x is SayAs => !!x && typeof x === 'object' && typeof (x as SayAs).word === 'string' && typeof (x as SayAs).say === 'string')
    .map((x) => ({ word: x.word.slice(0, 80), say: x.say.slice(0, 120) }))
    .slice(0, 200)
}
