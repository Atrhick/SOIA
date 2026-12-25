/**
 * Splits spoken text into sentences for the device-voice player. Browsers cut off or stall on long
 * utterances (Chrome stops some voices after about 15 seconds), so the player speaks one sentence at
 * a time, and very long sentences are split again at a comma, semicolon or dash. Pure, unit tested.
 */

/** Words that end with a full stop but don't end a sentence. Compared lower-case, without the stop. */
const ABBREVIATIONS = new Set([
  'mr', 'mrs', 'ms', 'dr', 'prof', 'sr', 'jr', 'st', 'mt', 'vs', 'etc', 'e.g', 'i.e', 'a.m', 'p.m', 'u.s', 'u.k',
  'no', 'fig', 'approx', 'dept', 'est', 'inc', 'ltd', 'co', 'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep',
  'sept', 'oct', 'nov', 'dec',
])

/** Past this, a sentence is split again at a natural break. */
export const MAX_SENTENCE_CHARS = 220

const CLOSERS = `"'”’)]`

/** Sentences of one paragraph, in order. Never returns empty strings; '' gives []. */
export function splitSentences(text: string): string[] {
  const s = text.replace(/\s+/g, ' ').trim()
  if (!s) return []
  const out: string[] = []
  let start = 0
  let i = 0
  while (i < s.length) {
    const ch = s[i]
    if (ch === '.' || ch === '!' || ch === '?' || ch === '…') {
      // Take the whole run: "?!", "...", then any closing quotes or brackets.
      let j = i + 1
      while (j < s.length && '.!?…'.includes(s[j])) j++
      while (j < s.length && CLOSERS.includes(s[j])) j++
      const atEnd = j >= s.length
      const nextIsSpace = s[j] === ' '
      if (atEnd || nextIsSpace) {
        if (ch === '.' && j === i + 1 && !atEnd && !endsSentence(s, start, i)) {
          i = j
          continue
        }
        out.push(s.slice(start, j).trim())
        start = j
      }
      i = j
      continue
    }
    i++
  }
  if (start < s.length && s.slice(start).trim()) out.push(s.slice(start).trim())
  return out.flatMap((x) => splitLong(x)).filter(Boolean)
}

/** Whether the "." at `dot` ends a sentence (not "Dr.", "e.g.", "3.5", or a lone initial like "J."). */
function endsSentence(s: string, from: number, dot: number): boolean {
  const before = s.slice(from, dot)
  const word = before.split(' ').pop() ?? ''
  const bare = word.replace(/^[("'“‘[]+/, '').toLowerCase()
  if (ABBREVIATIONS.has(bare)) return false
  if (/^[a-z]$/i.test(bare) && /^[A-Z]$/.test(word.replace(/^[("'“‘[]+/, ''))) return false // an initial
  // The next word starting lower-case usually means the sentence goes on ("approx. ten").
  const next = s.slice(dot + 1).trimStart()
  if (next && /^[a-z]/.test(next) && bare.length <= 4) return false
  return true
}

/** Splits a sentence over MAX_SENTENCE_CHARS at the break nearest the middle; repeats as needed. */
export function splitLong(sentence: string, max = MAX_SENTENCE_CHARS): string[] {
  const t = sentence.trim()
  if (t.length <= max) return t ? [t] : []
  const breaks: number[] = []
  const re = /[,;:—–] |\s-\s/g
  let m: RegExpExecArray | null
  while ((m = re.exec(t))) breaks.push(m.index + m[0].length - 1)
  let cut = -1
  const mid = t.length / 2
  for (const b of breaks) if (b > 40 && t.length - b > 40 && (cut < 0 || Math.abs(b - mid) < Math.abs(cut - mid))) cut = b
  if (cut < 0) {
    // No natural break: cut at the space nearest the middle.
    const left = t.lastIndexOf(' ', Math.floor(mid))
    cut = left > 0 ? left : t.indexOf(' ', Math.floor(mid))
    if (cut < 0) return [t]
  }
  return [...splitLong(t.slice(0, cut), max), ...splitLong(t.slice(cut), max)]
}

/** About 150 spoken words a minute at normal speed. */
export const WORDS_PER_MINUTE = 150

export function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length
}

/** Estimated seconds to say `text` at speed 1. */
export function estimateSeconds(text: string): number {
  return (wordCount(text) / WORDS_PER_MINUTE) * 60
}

/** "About 6 min" / "Under a minute". */
export function aboutMinutes(seconds: number): string {
  if (!(seconds > 0)) return 'Under a minute'
  const m = Math.round(seconds / 60)
  return m < 1 ? 'Under a minute' : `About ${m} min`
}
