import { Sparkles } from 'lucide-react'
import type { QuizInsight } from '@/lib/actions/lms/lesson-quiz'
import { InlineText } from './lesson-markdown'

/** Per lesson quiz: who finished, first-try scores, and the questions most people missed first time. */
export function QuizInsights({ insights, groupSize, who }: { insights: QuizInsight[]; groupSize: number; who: string }) {
  if (!insights.length) return <p className="rounded-xl border bg-white p-6 text-gray-700">This course has no lesson quizzes.</p>
  return (
    <div className="space-y-4">
      {insights.map((q) => {
        const missed = q.questions.filter((x) => x.missedFirst > 0)
        return (
          <section key={q.blockId} className="rounded-xl border bg-white p-4 sm:p-5">
            <p className="text-sm text-gray-600">{q.weekTitle}</p>
            <h2 className="flex items-center gap-2 text-lg font-semibold text-gray-900">
              <Sparkles className="h-5 w-5 shrink-0 text-sky-700" aria-hidden="true" /> {q.lessonTitle}
            </h2>
            <p className="mt-1 text-sm text-gray-700">
              {q.finished} of {groupSize} {who} finished{q.started > q.finished ? ` · ${q.started - q.finished} started` : ''}
            </p>
            {q.started === 0 ? (
              <p className="mt-3 text-sm text-gray-700">Nobody has tried this quiz yet.</p>
            ) : (
              <>
                <h3 className="mt-4 text-sm font-semibold text-gray-900">Missed most on the first try</h3>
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
                <h3 className="mt-4 text-sm font-semibold text-gray-900">Each person</h3>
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
              </>
            )}
          </section>
        )
      })}
    </div>
  )
}
