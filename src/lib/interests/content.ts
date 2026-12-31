/**
 * Interest assessments: the shape of one version's content (every word an admin can change) and small helpers.
 * Browser-safe. Starting content: ./seeds/young.json and ./seeds/coach.json (made from the sample's data.js).
 * Text shown anywhere comes from here, never written into components (Pervis edits all of it).
 */
import youngSeed from './seeds/young.json'
import coachSeed from './seeds/coach.json'

export type InterestKindKey = 'young' | 'coach'
export const KIND_DB = { young: 'YOUNG', coach: 'COACH' } as const
export const kindFromDb = (k: string): InterestKindKey => (k === 'COACH' ? 'coach' : 'young')

export interface Strength { id: string; name: string; headline: string; close: string; high: { next: string; step: string } }
export interface Answer {
  id: string
  text: string
  // scored
  points?: number
  proof?: string
  next?: string
  step?: string
  // want
  strength?: string
  own?: boolean
  // theme
  scene?: string
  label?: string
  drawing?: string
  ask?: string
  // about (coach "who comes to you")
  started?: string
  // block
  line?: string
  doubt?: { quote: string; reply: string }
}
export type QuestionType = 'theme' | 'age' | 'about' | 'want' | 'scored' | 'block' | 'text'
export interface Question {
  id: string
  type: QuestionType
  strength?: string
  text: string
  answers?: Answer[]
  hint?: string
  label?: string
  maxLength?: number
  optional?: boolean
}

export interface InterestContent {
  schema: number
  kind: InterestKindKey
  title: string
  intro: string
  fine: string
  levels: string[]
  strengths: Strength[]
  questions: Question[]
  own: { label: string; hint: string; eyebrow: string; close: string; maxLength: number }
  results: Record<'eyebrow' | 'when' | 'startedHeading' | 'nothingYet' | 'levelsHeading' | 'pickedNote' | 'suggestedNote' | 'ownNextHeading' | 'help' | 'nextHeading' | 'stepHeading' | 'footer', string>
  invite: {
    heading: string
    text: string
    price?: string
    takes?: { button: string; items: string[] }
    ownProgram?: string
    question: string
    options: Record<'book' | 'write' | 'writeTeam' | 'week' | 'no', string>
    week: string[]
    notNow: string
    under16?: { heading: string; text: string }
    over24?: { heading: string; text: string; button: string }
  }
  contact: Record<string, unknown> & {
    notThisPerson: string
    adultTick?: string
    underAge?: string
    teen?: { button: string; intro: string; [k: string]: string }
  }
  messages: Record<string, string>
  /** seePage and skip are the typed last question's buttons: only there when the content has one. */
  ui: Record<'back' | 'progress' | 'ownContinue' | 'copy' | 'copied' | 'copyFailed' | 'startOver' | 'doubtHeading' | 'coachLabel' | 'ambassadorLabel' | 'notConnected' | 'heroAlt' | 'sceneAlt' | 'photoAlt', string> & { seePage?: string; skip?: string }
}

export const SEEDS: Record<InterestKindKey, InterestContent> = {
  young: youngSeed as unknown as InterestContent,
  coach: coachSeed as unknown as InterestContent,
}

/** "{name}" style words in a text, filled from `words`; an unknown word stays as written. */
export function fill(text: string, words: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in words ? words[k] : m))
}

/** The visitor's answers: question id -> answer id, plus the own-words sentence and the optional last answer. */
export interface InterestAnswers {
  picks: Record<string, string>
  own?: string
  text?: string
}

/** Plain text only, one line, trimmed and cut to `max` characters (emoji count as one). */
export function cleanLine(s: unknown, max: number): string {
  if (typeof s !== 'string') return ''
  const one = s.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
  return Array.from(one).slice(0, max).join('')
}

/** Very light shape check of stored content: enough that the pages and buildResult never crash on it. */
export function contentProblems(c: unknown): string[] {
  const out: string[] = []
  const x = c as Partial<InterestContent> | null
  if (!x || typeof x !== 'object') return ['No content.']
  if (!Array.isArray(x.questions) || !x.questions.length) out.push('No questions.')
  if (!Array.isArray(x.strengths) || x.strengths.length !== 3) out.push('There must be three strengths.')
  if (!Array.isArray(x.levels) || x.levels.length !== 3) out.push('There must be three level names.')
  for (const k of ['title', 'intro', 'fine'] as const) if (typeof x[k] !== 'string' || !x[k]!.trim()) out.push(`The ${k} is empty.`)
  for (const k of ['own', 'results', 'invite', 'contact', 'messages', 'ui'] as const) if (!x[k] || typeof x[k] !== 'object') out.push(`The ${k} part is missing.`)
  if (out.length) return out
  const strengthIds = new Set(x.strengths!.map((s) => s.id))
  for (const s of x.strengths!) {
    if (!s.name?.trim() || !s.headline?.trim() || !s.close?.trim() || !s.high?.next?.trim() || !s.high?.step?.trim()) out.push(`The strength "${s.id}" has an empty text.`)
  }
  const types = x.questions!.map((q) => q.type)
  for (const t of ['theme', 'want', 'block'] as const) if (types.filter((y) => y === t).length !== 1) out.push(`There must be exactly one ${t} question.`)
  // The typed question is optional (versions before Jan 2027 have one); if it's there, it is the last one.
  const typedCount = types.filter((y) => y === 'text').length
  if (typedCount > 1) out.push('There can be at most one typed question.')
  else if (typedCount === 1 && types[types.length - 1] !== 'text') out.push('The typed question must be the last one.')
  if (x.kind === 'young' && types.filter((y) => y === 'age').length !== 1) out.push('There must be one age question.')
  for (const q of x.questions!) {
    if (!q.text?.trim()) out.push(`Question "${q.id}" has no text.`)
    if (q.type === 'text') continue
    if (!Array.isArray(q.answers) || q.answers.length < 2) { out.push(`Question "${q.id}" needs answers.`); continue }
    for (const a of q.answers) if (!a.text?.trim()) out.push(`An answer in "${q.id}" has no text.`)
    if (q.type === 'scored') {
      if (!q.strength || !strengthIds.has(q.strength)) out.push(`Question "${q.id}" has an unknown strength.`)
      const pts = q.answers.map((a) => a.points).sort().join()
      if (pts !== '1,2,3') out.push(`Question "${q.id}" needs one low, one medium and one high answer.`)
      for (const a of q.answers) if ((a.points ?? 0) < 3 && !(a.next?.trim() && a.step?.trim())) out.push(`The answer "${a.text}" needs a next line and a step.`)
    }
    if (q.type === 'want') for (const a of q.answers) if (!a.own && (!a.strength || !strengthIds.has(a.strength))) out.push(`The answer "${a.text}" has an unknown strength.`)
    if (q.type === 'theme') for (const a of q.answers) if (!a.scene?.trim() || !a.label?.trim()) out.push(`The answer "${a.text}" needs a scene and a label.`)
    // A doubt is shown as its quote with our reply: never one without the other.
    for (const a of q.answers) if (a.doubt !== undefined && !(typeof a.doubt?.quote === 'string' && a.doubt.quote.trim() && typeof a.doubt?.reply === 'string' && a.doubt.reply.trim())) out.push(`The answer "${a.text}" needs both the doubt and our reply.`)
  }
  for (const s of x.strengths!) if (x.questions!.filter((q) => q.type === 'scored' && q.strength === s.id).length !== 2) out.push(`The strength "${s.id}" needs exactly two scored questions.`)
  return out
}
