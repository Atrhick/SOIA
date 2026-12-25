import { ChevronRight, Sparkles } from 'lucide-react'
import type { QuizInsight } from '@/lib/actions/lms/lesson-quiz'
import { insightsByWeek } from '@/lib/lms/learner-review'
import { InlineText } from './lesson-markdown'
import { stripInlineMarkdown } from '@/lib/lessons/lesson-paragraphs'

const summaryClass =
  'flex min-h-[56px] cursor-pointer list-none items-center gap-3 p-4 hover:bg-gray-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 [&::-webkit-details-marker]:hidden'
const chevron = 'h-5 w-5 shrink-0 text-gray-600 transition-transform motion-reduce:transition-none'

/**
 * Quiz results by week (closed rows; the latest week with results open). Each lesson is one line: how many
 * finished and the question missed most; it opens to the full detail. Lessons nobody finished are left out.
 */
export function QuizInsights({ insights, groupSize, who }: { insights: QuizInsight[]; groupSize: number; who: string }) {
  if (!insights.length) return <p className="rounded-xl border bg-white p-6 text-gray-700">This course has no lesson quizzes.</p>
  const weeks = insightsByWeek(insights)
  if (!weeks.length) return <p className="rounded-xl border bg-white p-6 text-gray-700">Nobody has finished a quiz yet. Results show here as soon as someone does.</p>
  return (
    <div className="space-y-3">
      {weeks.map((w, wi) => {
        const finished = w.items.reduce((a, q) => a + q.finished, 0)
        return (
          <details key={w.weekTitle} open={wi === weeks.length - 1} className="group/week rounded-xl border bg-white">
            <summary className={`${summaryClass} rounded-xl`}>
              <ChevronRight className={`${chevron} group-open/week:rotate-90`} aria-hidden="true" />
              <span className="min-w-0">
                <span className="block font-semibold text-gray-900">{w.weekTitle}</span>
                <span className="block text-sm text-gray-700">
                  {w.items.length} {w.items.length === 1 ? 'quiz' : 'quizzes'} with results · {finished} finished in all
                </span>
              </span>
            </summary>
            <ul className="divide-y border-t">
              {w.items.map((q) => (
                <li key={q.blockId}>
                  <LessonResult q={q} groupSize={groupSize} who={who} />
                </li>
              ))}
            </ul>
          </details>
        )
      })}
    </div>
  )
}

function LessonResult({ q, groupSize, who }: { q: QuizInsight; groupSize: number; who: string }) {
  const missed = q.questions.filter((x) => x.missedFirst > 0)
  const top = missed[0]
  return (
    <details className="group/lesson">
      <summary className={summaryClass}>
        <ChevronRight className={`${chevron} group-open/lesson:rotate-90`} aria-hidden="true" />
        <span className="min-w-0 text-sm">
          <span className="flex items-center gap-1.5 font-medium text-gray-900">
            <Sparkles className="h-4 w-4 shrink-0 text-sky-700" aria-hidden="true" /> {q.lessonTitle}
          </span>
          <span className="block text-gray-700">
            {q.finished} of {groupSize} finished
            {top ? ` · Missed most: ${stripInlineMarkdown(top.text)} (${top.missedFirst} of ${top.tried})` : ' · Everyone right first time'}
          </span>
        </span>
      </summary>
      <div className="px-4 pb-4 sm:pl-12">
        <p className="text-sm text-gray-700">
          {q.finished} of {groupSize} {who} finished{q.started > q.finished ? ` · ${q.started - q.finished} started` : ''}
        </p>
        <h3 className="mt-3 text-sm font-semibold text-gray-900">Missed most on the first try</h3>
        {missed.length === 0 ? (
          <p className="mt-1 text-sm text-gray-700">Everyone who tried got every question right first time.</p>
        ) : (
          <ol className="mt-2 space-y-2">
            {missed.map((x) => (
              <li key={x.id} className="flex items-start justify-between gap-3 rounded-lg bg-amber-50 p-3 text-sm">
                <span className="min-w-0 text-gray-900">
                  <InlineText text={x.text} />
                </span>
                <span className="shrink-0 font-medium text-amber-950">
                  {x.missedFirst} of {x.tried}
                </span>
              </li>
            ))}
          </ol>
        )}
        <h3 className="mt-3 text-sm font-semibold text-gray-900">Each person</h3>
        <ul className="mt-2 divide-y rounded-lg border text-sm">
          {q.learners.map((l) => (
            <li key={l.userId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <span className="font-medium text-gray-900">{l.name}</span>
              <span className="text-gray-700">
                {l.finished ? 'Finished' : 'Not finished'} · {l.firstTryCorrect} of {l.questionCount} right first time
              </span>
            </li>
          ))}
        </ul>
      </div>
    </details>
  )
}
