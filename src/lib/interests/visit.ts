/**
 * Interest assessments: rules for one visit in the browser (browser-safe, tested in visit.test.ts).
 * - what content a visitor is sent (only what the page uses);
 * - answering (a changed "want" answer drops the own-words sentence);
 * - the under-18 lock (rule 4), kept for the tab apart from the answers, through Start over and a new version;
 * - who replies, as the visitor is told (rules 3 and 7);
 * - the browser Back button (one history entry per screen, nothing in the address).
 */
import type { InterestAnswers, InterestContent, InterestKindKey } from './content'
import { buildResult, type AgeBand } from './result'

/** The content the public page needs, nothing more: no message drafts and none of the stage 3 form words. */
export function visitorContent(c: InterestContent): InterestContent {
  const teen = c.contact.teen ? { button: c.contact.teen.button, intro: c.contact.teen.intro } : undefined
  const contact: InterestContent['contact'] = { notThisPerson: c.contact.notThisPerson }
  if (c.contact.adultTick) contact.adultTick = c.contact.adultTick
  if (c.contact.underAge) contact.underAge = c.contact.underAge
  if (teen) contact.teen = teen
  return {
    schema: c.schema, kind: c.kind, title: c.title, intro: c.intro, fine: c.fine, levels: c.levels,
    strengths: c.strengths, questions: c.questions, own: c.own, results: c.results, invite: c.invite,
    contact, messages: {}, ui: c.ui,
  }
}

/** One answer chosen. Choosing a "want" answer other than "in my own words" drops the sentence (section 4). */
export function applyAnswer(c: InterestContent, a: InterestAnswers, questionId: string, answerId: string): InterestAnswers {
  const q = c.questions.find((x) => x.id === questionId)
  const next: InterestAnswers = { ...a, picks: { ...a.picks, [questionId]: answerId } }
  if (q?.type === 'want' && !q.answers?.find((x) => x.id === answerId)?.own) delete next.own
  return next
}

// ---------- rule 4: under 16 and 16-17 stay that way for this tab ----------

export type AgeLock = '' | 'u16' | 'teen'
export const ageLockKey = (kind: InterestKindKey, preview: boolean) => `nt-interest-age-${preview ? 'preview-' : ''}${kind}`

/** The age band the invitation uses: once under 16 or 16-17 was seen in this tab, a later answer can't open the adult path. */
export function inviteAge(lock: AgeLock, band: AgeBand | null): AgeBand | null {
  if (lock === 'u16' || band === 'u16') return 'u16'
  if (lock === 'teen') return 'teen'
  return band
}
/** The lock after an invitation was shown for `age` (never loosened). */
export function nextLock(lock: AgeLock, age: AgeBand | null): AgeLock {
  if (lock === 'u16' || age === 'u16') return 'u16'
  if (lock === 'teen' || age === 'teen') return 'teen'
  return ''
}
type Store = Pick<Storage, 'getItem' | 'setItem'>
export function readAgeLock(store: Store | null, key: string): AgeLock {
  try {
    const v = store?.getItem(key)
    return v === 'u16' || v === 'teen' ? v : ''
  } catch {
    return ''
  }
}
export function writeAgeLock(store: Store | null, key: string, lock: AgeLock) {
  if (!lock) return
  try { store?.setItem(key, lock) } catch { /* storage off */ }
}

// ---------- rules 3 and 7: who replies ----------

/** "Someone on our team will reply, not <name>." In the invitation only; always for 16-17 (the team talks with the parent). */
export function showNotThisPerson(o: { kind: InterestKindKey; age: AgeBand | null; replyBy: 'COACH' | 'TEAM' }): boolean {
  return o.replyBy === 'TEAM' || (o.kind === 'young' && (o.age === 'teen' || o.age === 'u16'))
}

// ---------- the browser Back button ----------

/**
 * What each history entry of the page holds: which visit it belongs to, the screen, and how many entries this page
 * has pushed since its first one (`ntPos`). Start over goes back exactly `ntPos` entries, so one more Back leaves.
 * Not the step: "Fill in" in the preview jumps from the first screen to the results with a single entry.
 */
export interface FlowState { ntFlow: string; ntStep: number; ntPos: number }
export function flowPos(state: unknown, key: string): number {
  const st = state as Partial<FlowState> | null
  return st && st.ntFlow === key && typeof st.ntPos === 'number' && Number.isInteger(st.ntPos) && st.ntPos > 0 ? st.ntPos : 0
}

export type Screen = { at: 'start' | 'quiz' | 'result'; i: number }
/** Screen -> history step: 0 the first screen, 1.. each later question, questions.length the results. */
export function stepOf(s: Screen, total: number): number {
  return s.at === 'start' ? 0 : s.at === 'result' ? total : Math.min(Math.max(s.i, 1), total - 1)
}
/** History step -> the screen to show. Never further than the answers allow (a step past them shows the first unanswered). */
export function screenForStep(c: InterestContent, a: InterestAnswers, step: number): Screen {
  const total = c.questions.length
  const want = Math.max(0, Math.min(step, total))
  if (want === total && buildResult(c, a)) return { at: 'result', i: total - 1 }
  for (let i = 0; i < Math.min(want, total - 1); i++) {
    const q = c.questions[i]
    const picked = q.answers?.find((x) => x.id === a.picks[q.id])
    const stop = q.type !== 'text' && (!picked || (q.type === 'want' && picked.own && !a.own?.trim()))
    if (stop) return i === 0 ? { at: 'start', i: 0 } : { at: 'quiz', i }
  }
  if (want === 0) return { at: 'start', i: 0 }
  return { at: 'quiz', i: Math.min(want, total - 1) }
}
