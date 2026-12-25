/**
 * Updating an existing course from edited markdown files, without losing what learners did.
 *
 * Pure: takes what is in the database and what the files now say, and works out which week,
 * lesson and block each new one IS (so learners' answers, quiz progress and completion stay
 * attached), which are new, and which would go. The server applies the plan.
 *
 * Matching, at every level, in this order:
 *   1. the same title (ignoring case and punctuation),
 *   2. a title that changed a little (most words the same),
 *   3. the same place, when both the old and the new one are otherwise unmatched.
 * Blocks only match blocks of the same type. Exercises match by title then place; quizzes and
 * text by place. Inside a matched block, ids are carried over so stored answers still fit:
 * exercise prompts by wording then place; quiz questions by wording (a question reworded a
 * little keeps its progress; a removed question just goes); quiz answers by wording.
 */
import type { ExerciseContent, ExercisePrompt } from './exercise'
import type { LessonQuizContent, QuizQuestion } from './lesson-quiz'
import type { ImportedBlock, ImportedCourse } from './markdown-import'

export interface ExistingBlock {
  id: string
  type: string
  title: string | null
  content: unknown
  /** Learners with answers, quiz progress or progress on this block. */
  learnerData: number
}
export interface ExistingLesson {
  id: string
  title: string
  /** Learners who started or finished this lesson. */
  learnerData: number
  blocks: ExistingBlock[]
}
export interface ExistingModule {
  id: string
  title: string
  lessons: ExistingLesson[]
}

export interface BlockPlan {
  /** Existing block id to update, or null to create. */
  id: string | null
  type: ImportedBlock['type']
  title: string | null
  content: unknown
  sortOrder: number
  changed: boolean
}
export interface LessonPlan {
  id: string | null
  title: string
  estimatedDuration: number
  sortOrder: number
  blocks: BlockPlan[]
}
export interface ModulePlan {
  id: string | null
  title: string
  description: string | null
  dimensions: string[]
  sortOrder: number
  lessons: LessonPlan[]
}
export interface Removal {
  kind: 'week' | 'lesson' | 'block'
  id: string
  where: string
  /** Learners who would lose something. */
  learnerData: number
}
export interface SyncPlan {
  modules: ModulePlan[]
  removals: Removal[]
  notes: string[]
  counts: {
    weeks: { kept: number; added: number; removed: number }
    lessons: { kept: number; added: number; removed: number }
    blocks: { kept: number; changed: number; added: number; removed: number }
    quizQuestions: { kept: number; added: number; removed: number }
  }
}

// ---- Text likeness ------------------------------------------------------------------------------

export const normalize = (s: string | null | undefined) =>
  (s ?? '')
    .toLowerCase()
    .replace(/[*_`]/g, '')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

/** 0..1: how many words two texts share (Dice coefficient on word sets). */
export function likeness(a: string | null | undefined, b: string | null | undefined): number {
  const A = new Set(normalize(a).split(' ').filter(Boolean))
  const B = new Set(normalize(b).split(' ').filter(Boolean))
  if (!A.size && !B.size) return 1
  if (!A.size || !B.size) return 0
  let both = 0
  A.forEach((w) => {
    if (B.has(w)) both++
  })
  return (2 * both) / (A.size + B.size)
}

/** Titles count as "changed a little" at this likeness or above. */
export const TITLE_LIKENESS = 0.6
/** Quiz questions and prompts count as the same at this likeness or above. */
export const TEXT_LIKENESS = 0.5

/**
 * Pairs new items with old ones. Returns, for each new item, the index of its old item or -1.
 * `byPlace` allows step 3 (same place when both are unmatched).
 */
export function matchItems<O, N>(
  olds: O[],
  news: N[],
  oldKey: (o: O) => string,
  newKey: (n: N) => string,
  opts: { threshold?: number; byPlace?: boolean } = {}
): number[] {
  const threshold = opts.threshold ?? TITLE_LIKENESS
  const out = news.map(() => -1)
  const used = new Set<number>()
  // 1. Same text.
  news.forEach((n, ni) => {
    const k = normalize(newKey(n))
    const oi = olds.findIndex((o, i) => !used.has(i) && normalize(oldKey(o)) === k)
    if (oi >= 0) {
      out[ni] = oi
      used.add(oi)
    }
  })
  // 2. Similar text, best pairs first.
  const pairs: { ni: number; oi: number; score: number }[] = []
  news.forEach((n, ni) => {
    if (out[ni] >= 0) return
    olds.forEach((o, oi) => {
      if (used.has(oi)) return
      const score = likeness(oldKey(o), newKey(n))
      if (score >= threshold) pairs.push({ ni, oi, score })
    })
  })
  pairs.sort((a, b) => b.score - a.score || Math.abs(a.ni - a.oi) - Math.abs(b.ni - b.oi))
  for (const p of pairs) {
    if (out[p.ni] >= 0 || used.has(p.oi)) continue
    out[p.ni] = p.oi
    used.add(p.oi)
  }
  // 3. Same place.
  if (opts.byPlace) {
    news.forEach((_, ni) => {
      if (out[ni] < 0 && ni < olds.length && !used.has(ni)) {
        out[ni] = ni
        used.add(ni)
      }
    })
  }
  return out
}

// ---- Carrying ids over inside a block -----------------------------------------------------------

/** Gives new exercise prompts the ids of the old prompts they match, so stored answers still fit. */
export function carryExerciseIds(oldContent: unknown, next: ExerciseContent): ExerciseContent {
  const old = (oldContent as ExerciseContent | null)?.prompts ?? []
  const match = matchItems(
    old,
    next.prompts,
    (p) => p.label,
    (p) => p.label,
    { threshold: TEXT_LIKENESS, byPlace: true }
  )
  const taken = new Set<string>()
  const prompts: ExercisePrompt[] = next.prompts.map((p, i) => {
    const o = match[i] >= 0 ? old[match[i]] : null
    // A prompt that changed kind (written <-> choice) can't keep the old answer.
    if (o && o.kind === p.kind) {
      taken.add(o.id)
      return { ...p, id: o.id }
    }
    return { ...p, id: '' }
  })
  return { ...next, prompts: fillIds(prompts, new Set([...old.map((p) => p.id), ...Array.from(taken)]), 'p') }
}

/** Gives new quiz questions (and their answers) the ids of the old ones they match. */
export function carryQuizIds(oldContent: unknown, next: LessonQuizContent): { content: LessonQuizContent; kept: number; added: number; removed: number } {
  const old: QuizQuestion[] = (oldContent as LessonQuizContent | null)?.questions ?? []
  const match = matchItems(
    old,
    next.questions,
    (q) => q.text,
    (q) => q.text,
    { threshold: TEXT_LIKENESS }
  )
  const usedQ = new Set(old.map((q) => q.id))
  let kept = 0
  const questions = next.questions.map((q, i) => {
    const o = match[i] >= 0 ? old[match[i]] : null
    if (!o) return { ...q, id: '' }
    kept++
    const om = matchItems(
      o.options,
      q.options,
      (x) => x.text,
      (x) => x.text,
      { threshold: TEXT_LIKENESS }
    )
    const usedO = new Set(o.options.map((x) => x.id))
    const options = q.options.map((x, k) => (om[k] >= 0 ? { ...x, id: o.options[om[k]].id } : { ...x, id: '' }))
    return { ...q, id: o.id, options: fillIds(options, usedO, `${o.id}o`) }
  })
  // New questions get a fresh id, and their answers ids under it.
  const isNew = questions.map((q) => !q.id)
  const final = fillIds(questions, usedQ, 'q').map((q, i) =>
    isNew[i] ? { ...q, options: fillIds(q.options.map((x) => ({ ...x, id: '' })), new Set<string>(), `${q.id}o`) } : q
  )
  return { content: { ...next, questions: final }, kept, added: next.questions.length - kept, removed: old.length - kept }
}

/** Fills empty ids with `${prefix}${n}`, skipping any already used. */
function fillIds<T extends { id: string }>(items: T[], used: Set<string>, prefix: string): T[] {
  const all = new Set([...Array.from(used), ...items.map((x) => x.id).filter(Boolean)])
  let n = 1
  return items.map((x) => {
    if (x.id) return x
    while (all.has(`${prefix}${n}`)) n++
    const id = `${prefix}${n}`
    all.add(id)
    return { ...x, id }
  })
}

// ---- The plan -----------------------------------------------------------------------------------

/** Same JSON value, ignoring key order (Postgres jsonb stores keys in its own order). */
const stable = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(stable)
    : v && typeof v === 'object'
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>)
            .filter(([, x]) => x !== undefined)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([k, x]) => [k, stable(x)])
        )
      : v
export const sameJson = (a: unknown, b: unknown) => JSON.stringify(stable(a)) === JSON.stringify(stable(b))
const same = sameJson
const quizQuestionsIn = (blocks: ExistingBlock[]) =>
  blocks.reduce((a, b) => a + (b.type === 'LESSON_QUIZ' ? ((b.content as LessonQuizContent | null)?.questions ?? []).length : 0), 0)

function planBlocks(old: ExistingBlock[], next: ImportedBlock[], where: string, plan: SyncPlan): BlockPlan[] {
  const out: BlockPlan[] = next.map((b, i) => ({ id: null, type: b.type, title: b.title, content: b.content, sortOrder: i + 1, changed: true }))
  const usedOld = new Set<string>()
  for (const type of ['TEXT', 'EXERCISE', 'LESSON_QUIZ'] as const) {
    const olds = old.filter((b) => b.type === type)
    const newIdx = next.map((b, i) => (b.type === type ? i : -1)).filter((i) => i >= 0)
    const match =
      type === 'EXERCISE'
        ? matchItems(
            olds,
            newIdx.map((i) => next[i]),
            (b) => b.title ?? '',
            (b) => b.title ?? '',
            { byPlace: true }
          )
        : newIdx.map((_, k) => (k < olds.length ? k : -1))
    newIdx.forEach((ni, k) => {
      const o = match[k] >= 0 ? olds[match[k]] : null
      const b = next[ni]
      if (!o) return
      usedOld.add(o.id)
      let content: unknown = b.content
      if (b.type === 'EXERCISE') content = carryExerciseIds(o.content, b.content)
      if (b.type === 'LESSON_QUIZ') {
        const r = carryQuizIds(o.content, b.content)
        content = r.content
        plan.counts.quizQuestions.kept += r.kept
        plan.counts.quizQuestions.added += r.added
        plan.counts.quizQuestions.removed += r.removed
        if (r.removed && o.learnerData) plan.notes.push(`${where}: ${r.removed} quiz question(s) removed; learners' progress on the others is kept.`)
      }
      out[ni] = { ...out[ni], id: o.id, content, changed: !same(o.content, content) || o.title !== b.title }
    })
    if (type === 'LESSON_QUIZ')
      newIdx.forEach((ni, k) => {
        if (match[k] < 0) plan.counts.quizQuestions.added += (next[ni].content as LessonQuizContent).questions.length
      })
  }
  for (const o of old) {
    if (usedOld.has(o.id)) continue
    const label = o.type === 'EXERCISE' ? `exercise "${o.title ?? 'untitled'}"` : o.type === 'LESSON_QUIZ' ? 'quiz' : `${o.type.toLowerCase()} block`
    plan.removals.push({ kind: 'block', id: o.id, where: `${where} > ${label}`, learnerData: o.learnerData })
    if (o.type === 'LESSON_QUIZ') plan.counts.quizQuestions.removed += ((o.content as LessonQuizContent | null)?.questions ?? []).length
  }
  for (const b of out) {
    if (b.id) {
      plan.counts.blocks.kept++
      if (b.changed) plan.counts.blocks.changed++
    } else plan.counts.blocks.added++
  }
  plan.counts.blocks.removed += old.filter((o) => !usedOld.has(o.id)).length
  return out
}

export function planCourseSync(existing: ExistingModule[], parsed: ImportedCourse): SyncPlan {
  const plan: SyncPlan = {
    modules: [],
    removals: [],
    notes: [],
    counts: {
      weeks: { kept: 0, added: 0, removed: 0 },
      lessons: { kept: 0, added: 0, removed: 0 },
      blocks: { kept: 0, changed: 0, added: 0, removed: 0 },
      quizQuestions: { kept: 0, added: 0, removed: 0 },
    },
  }
  const mMatch = matchItems(
    existing,
    parsed.modules,
    (m) => m.title,
    (m) => m.title,
    { byPlace: true }
  )
  const usedM = new Set<string>()
  parsed.modules.forEach((m, mi) => {
    const om = mMatch[mi] >= 0 ? existing[mMatch[mi]] : null
    if (om) {
      usedM.add(om.id)
      plan.counts.weeks.kept++
      if (normalize(om.title) !== normalize(m.title)) plan.notes.push(`Week renamed: "${om.title}" is now "${m.title}".`)
    } else plan.counts.weeks.added++
    const oldLessons = om?.lessons ?? []
    const lMatch = matchItems(
      oldLessons,
      m.lessons,
      (l) => l.title,
      (l) => l.title,
      { byPlace: true }
    )
    const usedL = new Set<string>()
    const lessons: LessonPlan[] = m.lessons.map((l, li) => {
      const ol = lMatch[li] >= 0 ? oldLessons[lMatch[li]] : null
      if (ol) {
        usedL.add(ol.id)
        plan.counts.lessons.kept++
        if (normalize(ol.title) !== normalize(l.title)) plan.notes.push(`${m.title}: lesson "${ol.title}" is now "${l.title}" (learners' work kept).`)
      } else plan.counts.lessons.added++
      return {
        id: ol?.id ?? null,
        title: l.title,
        estimatedDuration: l.estimatedDuration,
        sortOrder: li + 1,
        blocks: planBlocks(ol?.blocks ?? [], l.blocks, `${m.title} > ${l.title}`, plan),
      }
    })
    for (const ol of oldLessons) {
      if (usedL.has(ol.id)) continue
      plan.counts.lessons.removed++
      const data = Math.max(ol.learnerData, ...ol.blocks.map((b) => b.learnerData), 0)
      plan.removals.push({ kind: 'lesson', id: ol.id, where: `${m.title} > ${ol.title}`, learnerData: data })
      plan.counts.blocks.removed += ol.blocks.length
      plan.counts.quizQuestions.removed += quizQuestionsIn(ol.blocks)
    }
    plan.modules.push({ id: om?.id ?? null, title: m.title, description: m.description, dimensions: m.dimensions, sortOrder: mi + 1, lessons })
  })
  for (const om of existing) {
    if (usedM.has(om.id)) continue
    plan.counts.weeks.removed++
    plan.counts.lessons.removed += om.lessons.length
    plan.counts.blocks.removed += om.lessons.reduce((a, l) => a + l.blocks.length, 0)
    plan.counts.quizQuestions.removed += om.lessons.reduce((a, l) => a + quizQuestionsIn(l.blocks), 0)
    const data = Math.max(0, ...om.lessons.flatMap((l) => [l.learnerData, ...l.blocks.map((b) => b.learnerData)]))
    plan.removals.push({ kind: 'week', id: om.id, where: om.title, learnerData: data })
  }
  return plan
}

/** Removals that would delete something a learner did. */
export const riskyRemovals = (plan: SyncPlan) => plan.removals.filter((r) => r.learnerData > 0)
