/**
 * LESSON_QUIZ blocks: a few questions at the end of a lesson, there to help it stick, not to grade.
 * Unlimited tries, no score needed; the quiz is finished once every question has been answered right
 * (or its answer shown). Pure functions shared by the server actions, the import and the UI. Unit tested.
 */
import { z } from 'zod'

export interface QuizOption {
  id: string
  text: string
  /** Why someone might pick this, and what it misses (or why it's right). */
  why: string
  correct: boolean
}

export interface QuizQuestion {
  id: string
  text: string
  options: QuizOption[]
  /** One or two sentences to remember. */
  why: string
  /** Exact heading in the lesson to look at again. */
  lookBack: string | null
}

export interface LessonQuizContent {
  questions: QuizQuestion[]
}

export const MAX_QUESTIONS = 10

const optionSchema = z.object({
  id: z.string().min(1).max(40),
  text: z.string().trim().min(1, 'Each answer needs words').max(500),
  why: z.string().trim().max(1000).default(''),
  correct: z.boolean(),
})

export const quizQuestionSchema = z
  .object({
    id: z.string().min(1).max(40),
    text: z.string().trim().min(1, 'Each question needs words').max(1000),
    options: z.array(optionSchema).min(2, 'A question needs at least two answers').max(8),
    why: z.string().trim().max(1000).default(''),
    lookBack: z.string().trim().max(200).nullable().default(null),
  })
  .refine((q) => q.options.some((o) => o.correct), { message: 'Mark at least one right answer' })
  .refine((q) => new Set(q.options.map((o) => o.id)).size === q.options.length, { message: 'Answer ids must be unique' })

export const lessonQuizSchema = z.object({
  questions: z
    .array(quizQuestionSchema)
    .min(1, 'Add at least one question')
    .max(MAX_QUESTIONS)
    .refine((qs) => new Set(qs.map((q) => q.id)).size === qs.length, { message: 'Question ids must be unique' }),
})

/** Reads stored JSON; bad questions are dropped instead of throwing. */
export function readQuizContent(raw: unknown): LessonQuizContent {
  const parsed = lessonQuizSchema.safeParse(raw)
  if (parsed.success) return parsed.data
  const r = (raw && typeof raw === 'object' ? raw : {}) as { questions?: unknown }
  const questions = Array.isArray(r.questions)
    ? r.questions.flatMap((q) => {
        const one = quizQuestionSchema.safeParse(q)
        return one.success ? [one.data] : []
      })
    : []
  return { questions }
}

/** Two or more right answers = "choose all that apply". */
export const isMulti = (q: QuizQuestion) => q.options.filter((o) => o.correct).length > 1

/** Right only when the picks are exactly the right answers. */
export function isRightPick(q: QuizQuestion, picked: string[]): boolean {
  const right = new Set(q.options.filter((o) => o.correct).map((o) => o.id))
  const mine = new Set(picked.filter((id) => q.options.some((o) => o.id === id)))
  if (mine.size !== right.size) return false
  return Array.from(mine).every((id) => right.has(id))
}

// ---------------------------------------------------------------------------------------------
// One learner's progress
// ---------------------------------------------------------------------------------------------

export interface QuestionState {
  /** Right on the very first try ever (null = never tried). Never changes once set. */
  firstTry: boolean | null
  /** Ever answered right. */
  best: boolean
  /** Every try, all rounds. */
  tries: number
  /** Right on the first try this round (null = not tried this round). */
  roundFirst: boolean | null
  /** Done this round: answered right, or the answer was shown. */
  roundDone: boolean
  /** The answer was shown this round (counts as done, not as right). */
  revealed: boolean
  /** Wrong tries this round. */
  roundMisses: number
  /** Last picks this round. */
  picked: string[]
}

export interface QuizState {
  /** 1 = the first time through. */
  round: number
  questions: Record<string, QuestionState>
  /** First time every question was done. */
  finishedAt: string | null
  /** Finished rounds. */
  rounds: number
}

const blankQuestion = (): QuestionState => ({ firstTry: null, best: false, tries: 0, roundFirst: null, roundDone: false, revealed: false, roundMisses: 0, picked: [] })

export function emptyQuizState(content: LessonQuizContent): QuizState {
  return { round: 1, questions: Object.fromEntries(content.questions.map((q) => [q.id, blankQuestion()])), finishedAt: null, rounds: 0 }
}

/** Reads stored state, fitting it to the current questions (questions edited since keep what still applies). */
export function readQuizState(content: LessonQuizContent, raw: unknown): QuizState {
  const base = emptyQuizState(content)
  if (!raw || typeof raw !== 'object') return base
  const r = raw as Partial<QuizState>
  const round = Number.isInteger(r.round) && (r.round as number) > 0 ? (r.round as number) : 1
  const rounds = Number.isInteger(r.rounds) && (r.rounds as number) >= 0 ? (r.rounds as number) : 0
  const questions: Record<string, QuestionState> = {}
  for (const q of content.questions) {
    const s = (r.questions && typeof r.questions === 'object' ? (r.questions as Record<string, unknown>)[q.id] : null) as Partial<QuestionState> | null
    if (!s || typeof s !== 'object') {
      questions[q.id] = blankQuestion()
      continue
    }
    questions[q.id] = {
      firstTry: typeof s.firstTry === 'boolean' ? s.firstTry : null,
      best: s.best === true,
      tries: Number.isInteger(s.tries) ? Math.max(0, s.tries as number) : 0,
      roundFirst: typeof s.roundFirst === 'boolean' ? s.roundFirst : null,
      roundDone: s.roundDone === true,
      revealed: s.revealed === true,
      roundMisses: Number.isInteger(s.roundMisses) ? Math.max(0, s.roundMisses as number) : 0,
      picked: Array.isArray(s.picked) ? s.picked.filter((id): id is string => typeof id === 'string' && q.options.some((o) => o.id === id)) : [],
    }
  }
  return { round, rounds, questions, finishedAt: typeof r.finishedAt === 'string' ? r.finishedAt : null }
}

export const roundComplete = (content: LessonQuizContent, state: QuizState) =>
  content.questions.length > 0 && content.questions.every((q) => state.questions[q.id]?.roundDone)

/** The question to show: the first one not done this round (-1 when the round is complete). */
export const currentQuestionIndex = (content: LessonQuizContent, state: QuizState) =>
  content.questions.findIndex((q) => !state.questions[q.id]?.roundDone)

function finishIfDone(content: LessonQuizContent, s: QuizState, now: Date): QuizState {
  if (!roundComplete(content, s)) return s
  return { ...s, rounds: s.rounds + 1, finishedAt: s.finishedAt ?? now.toISOString() }
}

/** Records one try. Trying a question already done this round changes nothing. */
export function applyAnswer(content: LessonQuizContent, state: QuizState, questionId: string, picked: string[], now = new Date()): { state: QuizState; right: boolean | null } {
  const q = content.questions.find((x) => x.id === questionId)
  const prev = state.questions[questionId]
  if (!q || !prev || prev.roundDone) return { state, right: null }
  const clean = Array.from(new Set(picked.filter((id) => q.options.some((o) => o.id === id))))
  if (!clean.length) return { state, right: null }
  const right = isRightPick(q, clean)
  const next: QuestionState = {
    ...prev,
    firstTry: prev.firstTry ?? right,
    best: prev.best || right,
    tries: prev.tries + 1,
    roundFirst: prev.roundFirst ?? right,
    roundDone: right,
    roundMisses: prev.roundMisses + (right ? 0 : 1),
    picked: clean,
  }
  return { state: finishIfDone(content, { ...state, questions: { ...state.questions, [questionId]: next } }, now), right }
}

/** Wrong tries before "Show me the answer" is offered. */
/**
 * The question on screen. After an answer (feedback) or "Show me the answer" (revealed) the
 * state has already moved on, but the screen must keep showing the question just answered,
 * with its own options. Returns -1 when the round is over.
 */
export function displayedQuestionIndex(
  content: LessonQuizContent,
  state: QuizState,
  hold: { feedbackId?: string | null; revealedId?: string | null } = {}
): number {
  const held = hold.revealedId ?? hold.feedbackId
  if (held) {
    const i = content.questions.findIndex((q) => q.id === held)
    if (i >= 0) return i
  }
  return currentQuestionIndex(content, state)
}

export const REVEAL_AFTER = 2

/** "Show me the answer": the question counts as done this round, not as right. */
export function revealAnswer(content: LessonQuizContent, state: QuizState, questionId: string, now = new Date()): QuizState {
  const prev = state.questions[questionId]
  if (!prev || prev.roundDone || prev.roundMisses < REVEAL_AFTER) return state
  const next: QuestionState = { ...prev, roundDone: true, revealed: true, roundFirst: prev.roundFirst ?? false, firstTry: prev.firstTry ?? false }
  return finishIfDone(content, { ...state, questions: { ...state.questions, [questionId]: next } }, now)
}

/** "Try it again": a fresh round. First-try and best results are kept. */
export function startRetake(content: LessonQuizContent, state: QuizState): QuizState {
  if (!roundComplete(content, state)) return state
  const questions: Record<string, QuestionState> = {}
  for (const q of content.questions) {
    const s = state.questions[q.id] ?? blankQuestion()
    questions[q.id] = { ...s, roundFirst: null, roundDone: false, revealed: false, roundMisses: 0, picked: [] }
  }
  return { ...state, round: state.round + 1, questions }
}

export interface QuizSummary {
  total: number
  /** Right first time this round. */
  rightFirstTime: number
  /** Questions to look at again (not right first time this round). */
  review: QuizQuestion[]
}

export function roundSummary(content: LessonQuizContent, state: QuizState): QuizSummary {
  const review = content.questions.filter((q) => state.questions[q.id]?.roundFirst !== true)
  return { total: content.questions.length, rightFirstTime: content.questions.length - review.length, review }
}

/** For coaches: right on the very first try ever. */
export const firstTryCorrect = (content: LessonQuizContent, state: QuizState) => content.questions.filter((q) => state.questions[q.id]?.firstTry === true).length

// ---------------------------------------------------------------------------------------------
// Answer order: as written the first time, shuffled on a retake (same order on every device that round)
// ---------------------------------------------------------------------------------------------

function seeded(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const hash = (s: string) => {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0
}

export function optionOrder(q: QuizQuestion, round: number): QuizOption[] {
  if (round <= 1) return q.options
  const rnd = seeded(hash(`${q.id}:${round}`))
  const out = [...q.options]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  // Never the same order as written if it can be helped.
  if (out.every((o, i) => o.id === q.options[i].id) && out.length > 1) out.push(out.shift()!)
  return out
}

/** Anchor id for a lesson heading ("Look back" links point at it). Same rule as the lesson renderer. */
export function headingSlug(text: string): string {
  return (
    'h-' +
    text
      .toLowerCase()
      .replace(/[*_`#[\]()]/g, '')
      .replace(/['’]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80)
  )
}

/** A lesson a "Look back" can point at in another lesson. */
export interface LessonRef {
  id: string
  title: string
  /** The group (week) it's in, e.g. "Week 1: Self-Awareness" or "Getting started". */
  group: string
}

const plain = (s: string) =>
  s
    .toLowerCase()
    .replace(/[*_`]/g, '')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

/** "Week 1", "Getting started": does `part` name this group? ("Week 1" never matches "Week 10".) */
function namesGroup(part: string, group: string): boolean {
  const p = plain(part)
  const g = plain(group)
  return !!p && (g === p || g.startsWith(p + ' '))
}

/**
 * "Look back: Week 1, What other people see" points at a lesson in another group. Returns the
 * lesson, or null when the text is not in that form (then it names a heading in this lesson).
 * `unmatched` is true when the group was named but no lesson title in it matches.
 */
export function resolveLookBack(text: string, lessons: LessonRef[]): { lesson: LessonRef | null; unmatched: boolean } {
  const comma = text.indexOf(',')
  if (comma < 0) return { lesson: null, unmatched: false }
  const part = text.slice(0, comma)
  const title = text.slice(comma + 1)
  const inGroup = lessons.filter((l) => namesGroup(part, l.group))
  if (!inGroup.length) return { lesson: null, unmatched: false }
  const lesson = inGroup.find((l) => plain(l.title) === plain(title)) ?? null
  return { lesson, unmatched: !lesson }
}

// ---------------------------------------------------------------------------------------------
// The lesson-file format (Part D of the brief):
//
//   ### Quiz
//
//   1. Question text?
//   - [ ] An answer :: Why someone might think this, and what it misses.
//   - [x] The right answer :: Why it's right.
//   Why: One or two sentences to remember.
//   Look back: Exact heading in this lesson to review.
// ---------------------------------------------------------------------------------------------

const Q_LINE = /^\s*(\d+)[.)]\s+(.*\S)\s*$/
const OPT_LINE = /^\s*[-*+]\s+\[( |x|X)\]\s+(.*\S)\s*$/
const WHY_LINE = /^\s*why\s*:\s*(.*\S)\s*$/i
const LOOK_LINE = /^\s*look\s*back\s*:\s*(.*\S)\s*$/i

export function parseQuizMarkdown(body: string, warnings: string[] = [], where = ''): LessonQuizContent {
  const questions: QuizQuestion[] = []
  let q: QuizQuestion | null = null
  const close = () => {
    if (!q) return
    const label = `${where}: quiz question ${questions.length + 1} ("${q.text.slice(0, 50)}")`
    if (q.options.length < 2) warnings.push(`${label} needs at least two answers, so it was left out.`)
    else if (!q.options.some((o) => o.correct)) warnings.push(`${label} has no right answer marked [x], so it was left out.`)
    else {
      if (!q.why) warnings.push(`${label} has no "Why:" line.`)
      for (const o of q.options) if (!o.why) warnings.push(`${label}: the answer "${o.text.slice(0, 40)}" has no reason after "::".`)
      questions.push(q)
    }
    q = null
  }
  for (const raw of body.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trimEnd()
    if (!line.trim()) continue
    let m: RegExpMatchArray | null
    if ((m = line.match(Q_LINE))) {
      close()
      q = { id: `q${questions.length + 1}`, text: m[2], options: [], why: '', lookBack: null }
    } else if ((m = line.match(OPT_LINE)) && q) {
      const [text, why = ''] = m[2].split(/\s+::\s+|\s*::\s*$/)
      q.options.push({ id: `${q.id}o${q.options.length + 1}`, text: text.trim(), why: why.trim(), correct: m[1].toLowerCase() === 'x' })
    } else if ((m = line.match(WHY_LINE)) && q) q.why = m[1]
    else if ((m = line.match(LOOK_LINE)) && q) q.lookBack = m[1]
    else if (q && !q.options.length) q.text = `${q.text} ${line.trim()}` // question text over two lines
    else if (q) warnings.push(`${where}: quiz line not understood and skipped: "${line.trim().slice(0, 60)}"`)
  }
  close()
  if (questions.length > MAX_QUESTIONS) {
    warnings.push(`${where}: the quiz has ${questions.length} questions; only the first ${MAX_QUESTIONS} were kept.`)
    questions.length = MAX_QUESTIONS
  }
  return { questions }
}

export const QUIZ_HEADING = /^\s*quiz\b/i
