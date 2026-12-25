'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowLeft, CheckCircle, ChevronRight, Circle, Loader2, MessageSquare, PenLine, Sparkles, Trash2, X } from 'lucide-react'
import { addExerciseComment, deleteExerciseComment, type getLearnerCourseWork } from '@/lib/actions/lms/exercises'
import { isPromptAnswered, MAX_COMMENT_CHARS } from '@/lib/lms/exercise'
import { InlineText } from './lesson-markdown'
import { isProofTitle } from '@/lib/lms/proof'
import {
  currentGroupIndex,
  groupSummary,
  hasAnswer,
  answeredCount,
  isQuickChoice,
  LATEST_SHOWN,
  latestAnswers,
  rankLatest,
  notAnsweredTitles,
  summaryLine,
} from '@/lib/lms/learner-review'

export type LearnerWork = NonNullable<Awaited<ReturnType<typeof getLearnerCourseWork>>['work']>
type Exercise = LearnerWork['modules'][number]['lessons'][number]['exercises'][number]

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

export function LearnerWorkView({ work, backHref, backLabel }: { work: LearnerWork; backHref: string; backLabel: string }) {
  const [error, setError] = useState<string | null>(null)
  const e = work.enrollment
  const exerciseTotal = work.modules.reduce((a, m) => a + m.lessons.reduce((b, l) => b + l.exercises.length, 0), 0)
  const answered = work.modules.reduce(
    (a, m) => a + m.lessons.reduce((b, l) => b + l.exercises.filter(hasAnswer).length, 0),
    0
  )

  const current = currentGroupIndex(work.modules)
  const latest = e ? rankLatest(latestAnswers(work.modules, new Date()), (x) => isProofTitle(x.title)) : []
  const [showAllLatest, setShowAllLatest] = useState(false)
  const latestShown = showAllLatest ? latest : latest.slice(0, LATEST_SHOWN)
  const proof = work.modules.flatMap((m) =>
    m.lessons.flatMap((l) => l.exercises.filter((x) => isProofTitle(x.title) && hasAnswer(x)).map((x) => ({ m, l, x })))
  )
  const openProof = () => {
    const d = document.getElementById('proof') as HTMLDetailsElement | null
    if (d) d.open = true
  }

  return (
    <div className="space-y-6">
      <Link href={backHref} className="inline-flex min-h-[44px] items-center gap-2 text-gray-700 hover:text-gray-900">
        <ArrowLeft className="h-4 w-4" /> {backLabel}
      </Link>

      <div className="rounded-xl border bg-white p-5">
        <p className="text-sm text-gray-600">{work.course.title}</p>
        <h1 className="text-2xl font-bold text-gray-900">{work.learner.name}</h1>
        {e ? (
          <div className="mt-3 space-y-2">
            <div
              className="h-2 w-full max-w-md overflow-hidden rounded-full bg-gray-200"
              role="progressbar"
              aria-label="Course progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={e.progressPercentage}
            >
              <div className={`h-full ${e.status === 'COMPLETED' ? 'bg-green-600' : 'bg-blue-600'}`} style={{ width: `${e.progressPercentage}%` }} />
            </div>
            <p className="text-sm text-gray-700">
              {e.completedLessons} of {e.totalLessons} {e.totalLessons === 1 ? 'lesson' : 'lessons'} · {answered} of {exerciseTotal} {exerciseTotal === 1 ? 'exercise' : 'exercises'} answered
              {e.lastAccessedAt ? ` · last opened ${when(e.lastAccessedAt)}` : ''}
              {e.completedAt ? ` · completed ${new Date(e.completedAt).toLocaleDateString()}` : ''}
            </p>
          </div>
        ) : (
          <p className="mt-2 text-gray-700">Has not joined this course yet.</p>
        )}
        {e && (
          <nav aria-label="On this page" className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <a href="#latest" className="inline-flex min-h-11 items-center font-medium text-primary-800 underline">
              Latest answers ({latest.length})
            </a>
            <a href="#proof" onClick={openProof} className="inline-flex min-h-11 items-center font-medium text-primary-800 underline">
              Proof I&rsquo;m becoming ({proof.length})
            </a>
            <a href="#weeks" className="inline-flex min-h-11 items-center font-medium text-primary-800 underline">
              Week by week
            </a>
          </nav>
        )}
        <p className="mt-3 text-xs text-gray-600">
          Answers are private: only {work.learner.name}, their coach and the NowTRANSFORMED team can see them.
        </p>
      </div>

      {error && (
        <div role="alert" className="flex items-start justify-between gap-3 rounded-lg border border-red-200 bg-red-50 p-3 text-red-800">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="flex h-8 w-8 items-center justify-center rounded hover:bg-red-100" aria-label="Dismiss">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {e && (
        <section id="latest" aria-labelledby="latest-h" className="scroll-mt-24 space-y-3">
          <div>
            <h2 id="latest-h" className="text-lg font-semibold text-gray-900">Latest answers</h2>
            <p className="text-sm text-gray-700">Answered or changed in the last 7 days. Proof and written answers first, newest first.</p>
          </div>
          {latest.length === 0 ? (
            <p className="rounded-xl border bg-white p-4 text-gray-700">
              Nothing new from {work.learner.name} this week. Their earlier answers are in the weeks below.
            </p>
          ) : (
            <>
              {latestShown.map(({ module: m, lesson: l, exercise: x }) => (
                <ExerciseItem key={x.id} idPrefix="latest" context={`${m.title} · ${l.title}`} exercise={x} work={work} onError={setError} />
              ))}
              {latest.length > latestShown.length && (
                <button
                  type="button"
                  onClick={() => setShowAllLatest(true)}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-gray-300 bg-white px-4 font-medium text-gray-900 hover:bg-gray-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                >
                  Show {latest.length - latestShown.length} more
                </button>
              )}
            </>
          )}
        </section>
      )}

      {e && (
        <details id="proof" className="group scroll-mt-24 rounded-xl border bg-white">
          <Summary title="Proof I’m becoming" line={proof.length ? `${proof.length} ${proof.length === 1 ? 'entry' : 'entries'}, week 1 first` : 'No entries yet'} />
          <div className="space-y-3 border-t p-4">
            {proof.length === 0 ? (
              <p className="text-gray-700">{work.learner.name} hasn&rsquo;t written a proof entry yet. There&rsquo;s one at the end of each week.</p>
            ) : (
              proof.map(({ m, l, x }) => <ExerciseItem key={x.id} idPrefix="proof" context={`${m.title} · ${l.title}`} exercise={x} work={work} onError={setError} />)
            )}
          </div>
        </details>
      )}

      <section id="weeks" aria-labelledby="weeks-h" className="scroll-mt-24 space-y-3">
        <h2 id="weeks-h" className="text-lg font-semibold text-gray-900">Week by week</h2>
        {work.modules.map((m, mi) => {
          const sum = groupSummary(m)
          const missing = notAnsweredTitles(m)
          const lessons = m.lessons.filter((l) => l.exercises.some(hasAnswer) || l.quizzes.some((q) => q.started))
          return (
            <details key={m.id} open={mi === current} className="group rounded-xl border bg-white">
              <Summary title={m.title} line={summaryLine(sum)} />
              <div className="border-t">
                {lessons.length === 0 && <p className="p-4 text-gray-700">Nothing answered in this group yet.</p>}
                <ol className="divide-y">
                  {lessons.map((l) => (
                    <li key={l.id} className="p-4">
                      <h3 className="flex items-center gap-2 font-medium text-gray-900">
                        {l.status === 'COMPLETED' ? (
                          <CheckCircle className="h-5 w-5 shrink-0 text-green-600" aria-label="Completed" />
                        ) : (
                          <Circle className="h-5 w-5 shrink-0 text-gray-400" aria-label="Not completed" />
                        )}
                        <span className="min-w-0">{l.title}</span>
                      </h3>
                      {l.quizzes.filter((q) => q.started).map((q) => (
                        <div key={q.id}>
                          <p className="mt-2 flex items-start gap-2 text-sm text-gray-700 sm:ml-7">
                          <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-sky-700" aria-hidden="true" />
                          <span className="min-w-0">
                            <span className="font-medium text-gray-900">Quiz</span>{' '}
                            {q.finishedAt
                              ? `finished · ${q.firstTryCorrect} of ${q.questionCount} right first time${q.rounds > 1 ? ` · ${q.rounds} goes` : ''}`
                              : 'started, not finished'}
                          </span>
                          </p>
                          {q.missed.length > 0 && (
                            <div className="mt-1 text-sm text-gray-700 sm:ml-7">
                              <p className="ml-6">Not right first time:</p>
                              <ul className="ml-6 mt-0.5 list-disc space-y-0.5 pl-5">
                                {q.missed.map((t, i) => (
                                  <li key={i}>
                                    <InlineText text={t} />
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                        </div>
                      ))}
                      {l.exercises.some(hasAnswer) && (
                        <div className="mt-3 space-y-3 sm:pl-7">
                          {l.exercises.filter(hasAnswer).map((x) => (
                            <WeekExercise key={x.id} exercise={x} work={work} onError={setError} />
                          ))}
                        </div>
                      )}
                    </li>
                  ))}
                </ol>
                {missing.length > 0 && (
                  <p className="border-t p-4 text-sm text-gray-700">
                    <span className="font-medium text-gray-900">Not answered yet:</span> {missing.join(', ')}
                  </p>
                )}
              </div>
            </details>
          )
        })}
      </section>
    </div>
  )
}

/** The always-visible row of a group that opens and closes (a native <summary>: keyboard and screen readers get "expanded"/"collapsed"). */
function Summary({ title, line }: { title: string; line: string }) {
  return (
    <summary className="flex min-h-[56px] cursor-pointer list-none items-center gap-3 rounded-xl p-4 hover:bg-gray-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 [&::-webkit-details-marker]:hidden">
      <ChevronRight className="h-5 w-5 shrink-0 text-gray-600 transition-transform group-open:rotate-90 motion-reduce:transition-none" aria-hidden="true" />
      <span className="min-w-0">
        <span className="block font-semibold text-gray-900">{title}</span>
        <span className="block text-sm text-gray-700">{line}</span>
      </span>
    </summary>
  )
}

/**
 * Inside a week: a written exercise is a row that opens in place (answers, comments, comment button),
 * so an open week stays short; a one-question choice is already one line.
 */
function WeekExercise(props: { exercise: Exercise; work: LearnerWork; onError: (e: string | null) => void }) {
  const x = props.exercise
  if (isQuickChoice(x.content) && !x.answer?.comments.length) return <ExerciseItem {...props} idPrefix="week" />
  const n = answeredCount(x)
  const c = x.answer?.comments.length ?? 0
  return (
    <details className="group/ex rounded-lg border border-indigo-100 bg-indigo-50/40">
      <summary className="flex min-h-[48px] cursor-pointer list-none items-start gap-2 rounded-lg p-3 hover:bg-indigo-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 [&::-webkit-details-marker]:hidden">
        <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-gray-600 transition-transform group-open/ex:rotate-90 motion-reduce:transition-none" aria-hidden="true" />
        <span className="min-w-0 text-sm">
          <span className="font-semibold text-gray-900">{x.title || 'Exercise'}</span>{' '}
          <span className="text-gray-700">
            · {n} of {x.content.prompts.length} answered
            {x.answer ? ` · ${when(x.answer.updatedAt)}` : ''}
            {c ? ` · ${c} ${c === 1 ? 'comment' : 'comments'}` : ''}
          </span>
        </span>
      </summary>
      <div className="px-3 pb-3">
        <ExerciseReview {...props} idPrefix="week" bare />
      </div>
    </details>
  )
}

/** A one-question choice ("Take a guess") is one line; anything else gets the full review with comments. */
function ExerciseItem(props: { exercise: Exercise; work: LearnerWork; onError: (e: string | null) => void; idPrefix: string; context?: string }) {
  const x = props.exercise
  if (isQuickChoice(x.content) && !(x.answer?.comments.length)) {
    const p = x.content.prompts[0]
    const v = x.answer?.answers[p.id]
    return (
      <div className="rounded-lg border bg-white p-3 text-sm">
        {props.context && <p className="text-xs text-gray-600">{props.context}</p>}
        <p className="text-gray-700">
          <span className="font-medium text-gray-900">{x.title ? (/[?!.:]$/.test(x.title.trim()) ? `${x.title.trim()} ` : `${x.title.trim()}: `) : ''}</span>
          <InlineText text={p.label} />
        </p>
        <p className="mt-0.5 font-medium text-gray-900">{Array.isArray(v) ? v.join(', ') : v}</p>
      </div>
    )
  }
  return <ExerciseReview {...props} />
}

function ExerciseReview({ exercise, work, onError, idPrefix, context, bare }: { exercise: Exercise; work: LearnerWork; onError: (e: string | null) => void; idPrefix: string; context?: string; bare?: boolean }) {
  const router = useRouter()
  const [body, setBody] = useState('')
  const [saving, setSaving] = useState(false)
  const [writing, setWriting] = useState(false)
  const a = exercise.answer
  const answers = a?.answers ?? {}

  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault()
    if (!a || !body.trim()) return
    setSaving(true)
    onError(null)
    const r = await addExerciseComment(a.id, body)
    setSaving(false)
    if ('error' in r && r.error) onError(r.error)
    else {
      setBody('')
      setWriting(false)
      router.refresh()
    }
  }

  const remove = async (id: string) => {
    onError(null)
    const r = await deleteExerciseComment(id)
    if ('error' in r && r.error) onError(r.error)
    else router.refresh()
  }

  return (
    <div className={bare ? '' : 'rounded-lg border border-indigo-100 bg-indigo-50/40 p-3'}>
      {context && <p className="mb-1 text-xs text-gray-600">{context}</p>}
      <p className={`mb-1.5 items-start gap-2 font-semibold leading-snug text-gray-900 ${bare ? 'hidden' : 'flex'}`}>
        <PenLine className="mt-0.5 h-4 w-4 shrink-0 text-indigo-700" aria-hidden="true" />
        <span className="min-w-0">
          {exercise.title ? `Exercise: ${exercise.title}` : 'Exercise'}{' '}
          <span className="text-sm font-normal text-gray-600">
            {a ? (a.completedAt ? `finished · updated ${when(a.updatedAt)}` : `started · updated ${when(a.updatedAt)}`) : 'not started'}
          </span>
        </span>
      </p>
      <dl className="space-y-2 rounded-lg bg-white px-3 py-2">
        {exercise.content.prompts.map((p, i) => {
          if (!isPromptAnswered(p, answers)) return null
          const v = answers[p.id]
          return (
            <div key={p.id}>
              <dt className="text-sm text-gray-600">
                {i + 1}. <InlineText text={p.label} />
              </dt>
              <dd className="whitespace-pre-wrap text-gray-900">{Array.isArray(v) ? v.join(', ') : v}</dd>
            </div>
          )
        })}
      </dl>
      {(() => {
        const left = exercise.content.prompts.filter((p) => !isPromptAnswered(p, answers)).length
        return left > 0 ? <p className="mt-1.5 text-sm text-gray-600">{left === 1 ? '1 question' : `${left} questions`} not answered yet.</p> : null
      })()}

      {a && a.comments.length > 0 && (
        <div className="mt-3 space-y-2">
          {a.comments.map((c) => (
            <div key={c.id} className="rounded-lg border border-amber-200 bg-amber-50 p-3">
              <div className="mb-1 flex items-start justify-between gap-2">
                <p className="flex items-center gap-2 text-sm font-semibold text-gray-900">
                  <MessageSquare className="h-4 w-4" aria-hidden="true" /> {c.authorName}
                  <span className="font-normal text-gray-600">{when(c.createdAt)}</span>
                </p>
                {(c.authorId === work.viewerId || work.isAdmin) && work.canComment && (
                  <button
                    type="button"
                    onClick={() => remove(c.id)}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded text-gray-600 hover:bg-amber-100 hover:text-red-700"
                    aria-label="Remove comment"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
              <p className="whitespace-pre-wrap text-gray-800">{c.body}</p>
            </div>
          ))}
        </div>
      )}

      {a && work.canComment && !writing && (
        <button
          type="button"
          onClick={() => setWriting(true)}
          className="mt-2 inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-indigo-200 bg-white px-3 text-sm font-medium text-indigo-800 hover:bg-indigo-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
        >
          <MessageSquare className="h-4 w-4" aria-hidden="true" /> {a.comments.length ? 'Add a comment' : 'Leave a comment'}
        </button>
      )}
      {a && work.canComment && writing && (
        <form onSubmit={submit} className="mt-3 space-y-2">
          <label htmlFor={`c-${idPrefix}-${exercise.id}`} className="block text-sm font-medium text-gray-900">
            Leave a short comment for {work.learner.name}
          </label>
          <textarea
            id={`c-${idPrefix}-${exercise.id}`}
            value={body}
            onChange={(ev) => setBody(ev.target.value)}
            rows={2}
            maxLength={MAX_COMMENT_CHARS}
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-gray-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
            placeholder="What stood out, or a question to think about"
            autoFocus
            onKeyDown={(ev) => {
              if (ev.key === 'Escape' && !body.trim()) setWriting(false)
            }}
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={saving || !body.trim()}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-indigo-700 px-4 font-semibold text-white hover:bg-indigo-800 disabled:opacity-50"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />} Post comment
            </button>
            <button
              type="button"
              onClick={() => {
                setWriting(false)
                setBody('')
              }}
              className="inline-flex min-h-[44px] items-center rounded-lg px-3 font-medium text-gray-700 hover:bg-gray-100"
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </div>
  )
}
