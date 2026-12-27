/**
 * Coach path, Release 2: what the COACH sees (three boxes and one next step). Pure, tested in boxes.test.ts.
 *
 * Pervis: "we need to simplify the process so coaches won't burn-out! Let's make it simple and fun!"
 * - The coach never ticks a box. Staff do (Meet us, Practice night) or the app does (Coach Ready).
 * - The only thing the coach does themselves is the Coach Ready course, so it is the only button.
 *   When the next step is ours, the coach gets a plain line saying we're on it, never a dead button.
 * - A background check that is not clear shows only neutral words asking them to get in touch.
 */
import { meetUsDone, readyNow, type CoachPathFacts } from './core'

export type BoxState = 'DONE' | 'YOURS' | 'OURS' | 'SOON'

export interface CoachBox {
  key: 'MEET_US' | 'COACH_READY' | 'PRACTICE'
  title: string
  state: BoxState
  /** One short friendly line under the title. */
  line: string
}

export type NextStep =
  | { kind: 'READY'; line: string }
  | { kind: 'HOLD'; line: string }
  | { kind: 'BUTTON'; label: string; href: string; line: string }
  | { kind: 'OURS'; line: string }

export interface CoachView {
  /** Empty on hold: a not-clear check shows no boxes at all, only the neutral line. */
  boxes: CoachBox[]
  next: NextStep
  doneCount: number
}

export const HOLD_LINE = 'Please get in touch with the team about your next step.'

export interface CourseInfo {
  /** The Coach Ready course an admin picked, if it is open to coaches right now (published, for coaches, has quiz questions). */
  openCourseId: string | null
  /** The coach has started it (enrolled). */
  started: boolean
}

export function coachView(p: CoachPathFacts, course: CourseInfo): CoachView {
  if (p.bgStatus === 'NOT_CLEAR') return { boxes: [], next: { kind: 'HOLD', line: HOLD_LINE }, doneCount: 0 }

  const meet = meetUsDone(p)
  const passed = !!p.coachReadyPassedAt
  const practiced = p.practiceStatus === 'DONE'
  const override = !!p.readyOverrideAt && p.bgStatus === 'CLEAR'

  const meetBox: CoachBox = {
    key: 'MEET_US',
    title: 'Meet us',
    state: meet || override ? 'DONE' : 'OURS',
    line: meet || override ? 'Done. Thanks for getting to know us.' : meetUsLine(p),
  }
  const courseBox: CoachBox = {
    key: 'COACH_READY',
    title: 'Coach Ready',
    state: passed || override ? 'DONE' : course.openCourseId ? 'YOURS' : 'SOON',
    line: passed || override
      ? 'Done. Every answer right. Nice work.'
      : course.openCourseId
        ? '8 short rounds. Go at your own pace, and try again as often as you like.'
        : 'Coming soon. It will open here when it is ready.',
  }
  const practiceBox: CoachBox = {
    key: 'PRACTICE',
    title: 'Practice night',
    state: practiced || override ? 'DONE' : 'OURS',
    line: practiced || override
      ? 'Done. You are ready for a real group.'
      : p.practiceStatus === 'SECOND_TRY'
        ? "Let's do another one together. Most coaches enjoy the second go even more. We'll set the date with you."
        : "A relaxed practice run with our team. We'll set the date with you.",
  }
  const boxes = [meetBox, courseBox, practiceBox]
  const doneCount = boxes.filter((b) => b.state === 'DONE').length

  if (readyNow(p)) return { boxes, doneCount, next: { kind: 'READY', line: "You're Ready. You can welcome new young people now." } }

  // The coach's own step comes first, so they always have something to do when there is something.
  if (courseBox.state === 'YOURS' && course.openCourseId) {
    return {
      boxes, doneCount,
      next: { kind: 'BUTTON', label: course.started ? 'Carry on with Coach Ready' : 'Start Coach Ready', href: `/coach/learning/${course.openCourseId}`, line: 'Your next step' },
    }
  }
  if (meetBox.state === 'OURS') return { boxes, doneCount, next: { kind: 'OURS', line: "We're on it. Nothing for you to do right now." } }
  if (practiceBox.state === 'OURS') return { boxes, doneCount, next: { kind: 'OURS', line: "We'll be in touch to set your practice night. Nothing for you to do right now." } }
  // Only Coach Ready is left and it hasn't opened yet. No promise of an email: nothing sends one.
  return { boxes, doneCount, next: { kind: 'OURS', line: "That's everything you can do for now. Coach Ready opens here soon." } }
}

/** What we (staff) still have to do in Meet us, in friendly words. Never says "pending" or "not clear". */
function meetUsLine(p: CoachPathFacts): string {
  const ours: string[] = []
  if (!p.callKeptAt) ours.push('arranging a short call with you')
  if (!p.ref1At || !p.ref2At) ours.push('speaking with your references')
  if (p.bgStatus !== 'CLEAR') ours.push('finishing your background check')
  if (!ours.length) return "We're wrapping this up."
  return `We're ${joinAnd(ours)}.`
}

const joinAnd = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)

/** For a coach who already has young people (catching up): friendly, no warnings. */
export function keepLine(ambassadors: number, groups: number): string | null {
  if (ambassadors <= 0 && groups <= 0) return null
  const parts: string[] = []
  if (ambassadors > 0) parts.push(`${ambassadors} ambassador${ambassadors === 1 ? '' : 's'}`)
  if (groups > 0) parts.push(`${groups} group${groups === 1 ? '' : 's'}`)
  return `You keep everyone you already have (${parts.join(' and ')}). Once your three steps are done, you can welcome new young people too.`
}

// ---------- Coach Ready passed ----------

/**
 * Coach Ready is passed when every question in every lesson quiz of the course has been answered right by
 * the coach themselves at least once (best === true; an answer shown after two misses doesn't count).
 * Needs at least one question in the course. Checked against the questions as they are now.
 */
export function coachReadyPassed(quizzes: { questionIds: string[]; best: Record<string, boolean> }[]): boolean {
  const total = quizzes.reduce((n, q) => n + q.questionIds.length, 0)
  if (total === 0) return false
  return quizzes.every((q) => q.questionIds.every((id) => q.best[id] === true))
}

/** Open to coaches: published, coaches allowed, and at least one quiz question (so a pass means something). */
export function courseOpenForCoaches(c: { status: string; allowedRoles: string[]; quizQuestions: number }): boolean {
  return c.status === 'PUBLISHED' && c.allowedRoles.includes('COACH') && c.quizQuestions > 0
}

// ---------- publish check: no [placeholder] text ----------

/**
 * Bracket text an author still has to fill in, such as "[name and phone]". Markdown links and pictures
 * ("[text](url)", "![alt](url)") and tick boxes ("[ ]", "[x]") don't count.
 */
export function placeholdersIn(text: string | null | undefined): string[] {
  const s = String(text ?? '')
  const out: string[] = []
  const re = /(!?)\[([^\]\n]{2,})\](\()?/g
  let m: RegExpExecArray | null
  while ((m = re.exec(s))) {
    if (m[3] === '(' || m[1] === '!') continue
    if (/^\s*[xX ]?\s*$/.test(m[2])) continue
    out.push(`[${m[2]}]`)
  }
  return out
}

/** Every piece of text in one content block that a learner reads. */
export function blockTexts(type: string, content: unknown): string[] {
  const c = (content && typeof content === 'object' ? content : {}) as Record<string, unknown>
  const str = (v: unknown) => (typeof v === 'string' ? v : '')
  const arr = (v: unknown) => (Array.isArray(v) ? (v as Record<string, unknown>[]) : [])
  if (type === 'TEXT') return [str(c.content)]
  if (type === 'EXERCISE') return [str(c.intro), ...arr(c.prompts).flatMap((p) => [str(p.label), ...arr(p.options).map((o) => (typeof o === 'string' ? o : str(o.text ?? o.label)))])]
  if (type === 'LESSON_QUIZ') return arr(c.questions).flatMap((q) => [str(q.text), str(q.why), ...arr(q.options).flatMap((o) => [str(o.text), str(o.why)])])
  return []
}

/** "Round 7, Your first meeting: [name and phone]" for each lesson that still has placeholder text. */
export function coursePlaceholderProblems(modules: { title: string; lessons: { title: string; blocks: { type: string; title: string | null; content: unknown }[] }[] }[]): string[] {
  const out: string[] = []
  for (const m of modules) {
    for (const l of m.lessons) {
      const found = new Set<string>([...placeholdersIn(l.title), ...l.blocks.flatMap((b) => [...placeholdersIn(b.title), ...blockTexts(b.type, b.content).flatMap(placeholdersIn)])])
      if (found.size) out.push(`${m.title}, ${l.title}: ${Array.from(found).slice(0, 3).join(', ')}`)
    }
  }
  return out
}
