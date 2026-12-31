/**
 * Interest assessments: the results page from the answers. ONE pure function, used by the visitor's page, the admin
 * preview and (stage 3) the coach's card. Rules: BUILD-PLAN.md section 4 (tested in result.test.ts).
 *
 * - Level per strength: sum of its two answers. 2-3 low, 4 medium, 5-6 high.
 * - The advice on what to work on next (`next`): the lower answer of the picked strength (tie: the earlier question); when that is a high
 *   answer, the strength's own `high` lines.
 * - "You've already started": up to three proof lines. First the picked strength's highest line (tie: the earlier
 *   question), then the others by points, then question order. Coach set: the "comes to you" line first, then two.
 *   The answer the advice comes from (when it scored under 3) is left out, as long as two other lines remain.
 *   No lines: `nothingYet`.
 * - Own words: the strength with the lowest result is suggested (tie: the first in the list) and stands in for
 *   "picked" everywhere; the page leads with their sentence and heads the advice with `ownNextHeading`.
 */
import { fill, type Answer, type InterestAnswers, type InterestContent, type Question } from './content'

export type AgeBand = 'u16' | 'teen' | 'adult' | 'older'

export interface InterestResult {
  /** The strength the advice is about: the one they picked, or the suggested one for own words. */
  picked: string
  /** Their own sentence when they chose "in my own words". */
  ownWords: string | null
  eyebrow: string
  headline: string
  when: string
  scene: string
  closing: string
  drawing: string
  startedHeading: string
  quote: { label: string; text: string } | null
  proofs: string[]
  nothingYet: string | null
  levelsHeading: string
  levels: { id: string; name: string; level: 0 | 1 | 2; label: string; note: string | null }[]
  nextHeading: string
  next: string
  stepHeading: string
  step: string
  doubt: { heading: string; reply: string } | null
  ageBand: AgeBand | null
  /** Theme label and the coach's first-message question, for the card (stage 3). */
  themeLabel: string
  ask: string
}

const chosen = (q: Question, a: InterestAnswers): Answer | undefined => q.answers?.find((x) => x.id === a.picks[q.id])

/** Every question answered that must be (the last, typed one is optional; own words need a sentence). */
export function answersComplete(c: InterestContent, a: InterestAnswers): boolean {
  for (const q of c.questions) {
    if (q.type === 'text') continue
    const x = chosen(q, a)
    if (!x) return false
    if (q.type === 'want' && x.own && !(a.own ?? '').trim()) return false
  }
  return true
}

export const levelOf = (sum: number): 0 | 1 | 2 => (sum >= 5 ? 2 : sum === 4 ? 1 : 0)

export function buildResult(c: InterestContent, a: InterestAnswers): InterestResult | null {
  if (!answersComplete(c, a)) return null
  const q = (type: Question['type']) => c.questions.find((x) => x.type === type)
  const theme = chosen(q('theme')!, a)!
  const wantQ = q('want')!
  const want = chosen(wantQ, a)!
  const block = chosen(q('block')!, a)!
  const aboutQ = q('about')
  const about = aboutQ ? chosen(aboutQ, a) : undefined
  const ageQ = q('age')
  const age = ageQ ? (chosen(ageQ, a)?.id as AgeBand | undefined) ?? null : null

  // Scored answers in question order.
  const scored = c.questions
    .filter((x) => x.type === 'scored')
    .map((x, order) => ({ strength: x.strength!, order, ans: chosen(x, a)! }))
  const sums = new Map(c.strengths.map((s) => [s.id, 0]))
  for (const s of scored) sums.set(s.strength, (sums.get(s.strength) ?? 0) + (s.ans.points ?? 0))

  const ownWords = want.own ? (a.own ?? '').trim() : null
  // Own words: the strength with the lowest result; a tie goes to the first in the list.
  const picked = want.own
    ? c.strengths.reduce((best, s) => ((sums.get(s.id) ?? 0) < (sums.get(best.id) ?? 0) ? s : best), c.strengths[0]).id
    : want.strength!
  const strength = c.strengths.find((s) => s.id === picked)!

  // The next line: the lower answer of the picked strength; a tie goes to the earlier question (stable sort).
  const mine = scored.filter((s) => s.strength === picked).sort((x, y) => (x.ans.points ?? 0) - (y.ans.points ?? 0))
  const low = mine[0]?.ans
  const nx = !low || (low.points ?? 0) >= 3 ? strength.high : { next: low.next ?? '', step: low.step ?? '' }

  // Proofs: by points (high first), ties in question order; the picked strength's best goes first.
  // The answer the advice builds on (the low one, under 3 points) isn't praised too: left out while at least two
  // other proofs remain.
  const all = scored.filter((s) => (s.ans.proof ?? '').trim()).sort((x, y) => (y.ans.points ?? 0) - (x.ans.points ?? 0) || x.order - y.order)
  const lowEntry = low && (low.points ?? 0) < 3 ? mine[0] : undefined
  const others = lowEntry ? all.filter((s) => s !== lowEntry) : all
  const lines = others.length >= 2 ? others : all
  const top = lines.find((s) => s.strength === picked)
  const ordered = top ? [top, ...lines.filter((s) => s !== top)] : lines
  const opening = (about?.started ?? '').trim()
  const proofs = [...(opening ? [opening] : []), ...ordered.slice(0, opening ? 2 : 3).map((s) => s.ans.proof!.trim())]

  const textQ = q('text')
  const typed = (a.text ?? '').trim()
  const still = (block.line ?? '').trim()
  const close = want.own ? c.own.close : strength.close

  return {
    picked,
    ownWords,
    eyebrow: want.own ? c.own.eyebrow : c.results.eyebrow,
    headline: want.own ? `“${ownWords}”` : strength.headline,
    when: c.results.when,
    scene: theme.scene ?? '',
    closing: [close, still].filter(Boolean).join(' '),
    drawing: theme.drawing ?? '',
    startedHeading: c.results.startedHeading,
    quote: typed && textQ ? { label: textQ.label ?? '', text: typed } : null,
    proofs,
    nothingYet: proofs.length ? null : c.results.nothingYet,
    levelsHeading: c.results.levelsHeading,
    levels: c.strengths.map((s) => {
      const level = levelOf(sums.get(s.id) ?? 0)
      return { id: s.id, name: s.name, level, label: c.levels[level], note: s.id === picked ? (want.own ? c.results.suggestedNote : c.results.pickedNote) : null }
    }),
    nextHeading: want.own ? c.results.ownNextHeading : c.results.nextHeading,
    next: nx.next,
    stepHeading: c.results.stepHeading,
    step: nx.step,
    doubt: block.doubt ? { heading: fill(c.ui.doubtHeading, { quote: block.doubt.quote }), reply: block.doubt.reply } : null,
    ageBand: age,
    themeLabel: theme.label ?? '',
    ask: theme.ask ?? '',
  }
}
