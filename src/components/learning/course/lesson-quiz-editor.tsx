'use client'

import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react'
import { MAX_QUESTIONS, type QuizOption, type QuizQuestion } from '@/lib/lms/lesson-quiz'

const blankOption = (qid: string, n: number, correct = false): QuizOption => ({ id: `${qid}o${n}`, text: '', why: '', correct })
const blankQuestion = (n: number): QuizQuestion => {
  const id = `q${n}`
  return { id, text: '', options: [blankOption(id, 1, true), blankOption(id, 2), blankOption(id, 3)], why: '', lookBack: null }
}

export const newQuizContent = () => ({ questions: [blankQuestion(1)] }) as unknown as Record<string, unknown>

/** Reads what's in the form, half-typed questions included (the server checks them on save). */
function readRaw(value: Record<string, unknown>): QuizQuestion[] {
  const raw = (value as { questions?: unknown }).questions
  if (!Array.isArray(raw)) return []
  return raw.map((q, i) => {
    const r = (q && typeof q === 'object' ? q : {}) as Partial<QuizQuestion>
    const id = typeof r.id === 'string' && r.id ? r.id : `q${i + 1}`
    return {
      id,
      text: typeof r.text === 'string' ? r.text : '',
      why: typeof r.why === 'string' ? r.why : '',
      lookBack: typeof r.lookBack === 'string' ? r.lookBack : null,
      options: Array.isArray(r.options)
        ? r.options.map((o, j) => {
            const x = (o && typeof o === 'object' ? o : {}) as Partial<QuizOption>
            return { id: typeof x.id === 'string' && x.id ? x.id : `${id}o${j + 1}`, text: x.text ?? '', why: x.why ?? '', correct: x.correct === true }
          })
        : [],
    }
  })
}

const field = 'w-full rounded border px-3 py-2 text-sm'

/** Admin editor for a LESSON_QUIZ block: questions, answers with reasons, the line to remember and where to look back. */
export function LessonQuizEditor({ value, onChange }: { value: Record<string, unknown>; onChange: (v: Record<string, unknown>) => void }) {
  const questions = readRaw(value)
  const emit = (qs: QuizQuestion[]) => onChange({ questions: qs } as unknown as Record<string, unknown>)
  const setQ = (i: number, patch: Partial<QuizQuestion>) => emit(questions.map((q, j) => (j === i ? { ...q, ...patch } : q)))
  const setO = (i: number, k: number, patch: Partial<QuizOption>) => setQ(i, { options: questions[i].options.map((o, j) => (j === k ? { ...o, ...patch } : o)) })
  const nextQ = () => {
    let n = questions.length + 1
    while (questions.some((q) => q.id === `q${n}`)) n++
    return blankQuestion(n)
  }
  const nextOption = (q: QuizQuestion) => {
    let n = q.options.length + 1
    while (q.options.some((o) => o.id === `${q.id}o${n}`)) n++
    return blankOption(q.id, n)
  }
  const move = (i: number, d: -1 | 1) => {
    const j = i + d
    if (j < 0 || j >= questions.length) return
    const next = [...questions]
    ;[next[i], next[j]] = [next[j], next[i]]
    emit(next)
  }

  return (
    <div className="space-y-3">
      <p className="text-xs text-gray-600">
        A short quiz at the end of the lesson to help it stick: 3 to 5 questions works best. Tick one right answer for &ldquo;choose one&rdquo;, or two or more for
        &ldquo;choose all that apply&rdquo;. Learners see the reason under the answer they pick.
      </p>
      {questions.map((q, i) => {
        const right = q.options.filter((o) => o.correct).length
        return (
          <fieldset key={q.id} className="space-y-2 rounded border bg-white p-3">
            <legend className="sr-only">Question {i + 1}</legend>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-medium text-gray-700">
                Question {i + 1} · {right > 1 ? 'Choose all that apply' : 'Choose one'}
              </span>
              <span className="flex items-center gap-1">
                <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move question ${i + 1} up`} className="rounded p-2 hover:bg-gray-100 disabled:opacity-30">
                  <ArrowUp className="h-4 w-4" />
                </button>
                <button type="button" onClick={() => move(i, 1)} disabled={i === questions.length - 1} aria-label={`Move question ${i + 1} down`} className="rounded p-2 hover:bg-gray-100 disabled:opacity-30">
                  <ArrowDown className="h-4 w-4" />
                </button>
                <button type="button" onClick={() => emit(questions.filter((_, j) => j !== i))} aria-label={`Delete question ${i + 1}`} className="rounded p-2 text-red-600 hover:bg-red-50">
                  <Trash2 className="h-4 w-4" />
                </button>
              </span>
            </div>
            <input aria-label={`Question ${i + 1}`} placeholder="Question" value={q.text} onChange={(e) => setQ(i, { text: e.target.value })} className={field} />
            <div className="space-y-2">
              {q.options.map((o, k) => (
                <div key={o.id} className="rounded border border-gray-200 p-2">
                  <div className="flex items-center gap-2">
                    <label className="flex shrink-0 items-center gap-1 text-xs text-gray-700">
                      <input type="checkbox" checked={o.correct} onChange={(e) => setO(i, k, { correct: e.target.checked })} className="h-4 w-4" />
                      Right
                    </label>
                    <input aria-label={`Question ${i + 1}, answer ${k + 1}`} placeholder={`Answer ${k + 1}`} value={o.text} onChange={(e) => setO(i, k, { text: e.target.value })} className={field} />
                    <button
                      type="button"
                      onClick={() => setQ(i, { options: q.options.filter((_, j) => j !== k) })}
                      disabled={q.options.length <= 2}
                      aria-label={`Delete answer ${k + 1}`}
                      className="shrink-0 rounded p-2 text-red-600 hover:bg-red-50 disabled:opacity-30"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                  <input
                    aria-label={`Reason for answer ${k + 1}`}
                    placeholder={o.correct ? 'Why it’s right' : 'Why someone might pick it, and what it misses'}
                    value={o.why}
                    onChange={(e) => setO(i, k, { why: e.target.value })}
                    className={`${field} mt-2`}
                  />
                </div>
              ))}
              {q.options.length < 8 && (
                <button type="button" onClick={() => setQ(i, { options: [...q.options, nextOption(q)] })} className="flex items-center gap-1 text-sm text-blue-700 hover:underline">
                  <Plus className="h-4 w-4" /> Add an answer
                </button>
              )}
            </div>
            <input aria-label={`Question ${i + 1}: line to remember`} placeholder="Why: one or two sentences to remember" value={q.why} onChange={(e) => setQ(i, { why: e.target.value })} className={field} />
            <input
              aria-label={`Question ${i + 1}: heading to look back at`}
              placeholder="Look back: the exact heading in this lesson"
              value={q.lookBack ?? ''}
              onChange={(e) => setQ(i, { lookBack: e.target.value || null })}
              className={field}
            />
            {right === 0 && <p className="text-xs font-medium text-red-700">Tick at least one right answer.</p>}
          </fieldset>
        )
      })}
      {questions.length < MAX_QUESTIONS && (
        <button type="button" onClick={() => emit([...questions, nextQ()])} className="flex items-center gap-1 rounded border border-dashed px-3 py-2 text-sm text-blue-700 hover:bg-blue-50">
          <Plus className="h-4 w-4" /> Add a question
        </button>
      )}
    </div>
  )
}
