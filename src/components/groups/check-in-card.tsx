'use client'

import { useState, useTransition } from 'react'
import { answerCheckIn } from '@/lib/actions/meeting-check-in'
import {
  ANSWER_LABEL, CHECK_IN_ANSWERS, CHECK_IN_QUESTION, EMERGENCY_LINE, SECOND_ADULT_QUESTION, VIEWING_AS_READ_ONLY, type CheckInAnswer,
} from '@/lib/groups/check-in'
import type { PendingCheckIn } from '@/lib/groups/check-in-server'

/** One card per meeting still to answer. Viewing as someone: shown, but read only. */
export function CheckInCards({ items, readOnly }: { items: PendingCheckIn[]; readOnly: boolean }) {
  // Answered here: kept with its thank-you even after the page refreshes and the meeting drops out of `items`.
  const [answered, setAnswered] = useState<{ item: PendingCheckIn; message: string }[]>([])
  const done = new Map(answered.map((a) => [a.item.sessionId, a.message]))
  const shown = [...items.filter((it) => !done.has(it.sessionId)), ...answered.map((a) => a.item)]
  if (!shown.length) return null
  return (
    <section className="space-y-3" aria-label="After-meeting check-in" data-check-ins>
      {shown.map((it) => (
        <CheckInCard key={it.sessionId} item={it} readOnly={readOnly} done={done.get(it.sessionId) ?? null}
          onDone={(message) => setAnswered((prev) => [...prev, { item: it, message }])} />
      ))}
    </section>
  )
}

function CheckInCard({ item, readOnly, done, onDone }: { item: PendingCheckIn; readOnly: boolean; done: string | null; onDone: (message: string) => void }) {
  const [answer, setAnswer] = useState<CheckInAnswer | null>(null)
  const [there, setThere] = useState<boolean | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  if (done) return <p className="rounded-xl border border-green-200 bg-green-50 p-4 text-green-900" role="status">{done}</p>

  const ready = !!answer && (!item.askSecondAdult || there !== null)
  const submit = () => start(async () => {
    setError(null)
    const r = await answerCheckIn({ sessionId: item.sessionId, answer: answer!, secondAdultThere: item.askSecondAdult ? there : null })
    if (r.ok) onDone(r.message)
    else setError(r.error)
  })
  const pill = (on: boolean) => `min-h-[44px] rounded-lg border px-4 font-medium ${on ? 'border-primary-700 bg-primary-700 text-white' : 'border-gray-300 bg-white text-gray-800 hover:bg-gray-50'}`

  return (
    <div className="space-y-3 rounded-xl border border-primary-200 bg-primary-50 p-4" data-check-in={item.sessionId}>
      <div className="min-w-0">
        <p className="font-semibold text-gray-900">{CHECK_IN_QUESTION}</p>
        <p className="break-words text-sm text-gray-700">{item.groupName}, {item.when}{item.asRole === 'SECOND_ADULT' ? ' (you were the second adult)' : ''}</p>
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label={CHECK_IN_QUESTION}>
        {CHECK_IN_ANSWERS.map((a) => (
          <button key={a} type="button" className={pill(answer === a)} aria-pressed={answer === a} disabled={readOnly || pending} onClick={() => setAnswer(a)}>
            {ANSWER_LABEL[a]}
          </button>
        ))}
      </div>
      <p className="text-sm text-gray-700">{EMERGENCY_LINE}</p>
      {item.askSecondAdult && (
        <div className="space-y-2">
          <p className="font-medium text-gray-900">{SECOND_ADULT_QUESTION[item.asRole]}</p>
          <div className="flex flex-wrap gap-2" role="group" aria-label={SECOND_ADULT_QUESTION[item.asRole]}>
            <button type="button" className={pill(there === true)} aria-pressed={there === true} disabled={readOnly || pending} onClick={() => setThere(true)}>Yes</button>
            <button type="button" className={pill(there === false)} aria-pressed={there === false} disabled={readOnly || pending} onClick={() => setThere(false)}>No</button>
          </div>
        </div>
      )}
      {readOnly ? (
        <p className="text-sm text-gray-600">{VIEWING_AS_READ_ONLY}</p>
      ) : (
        <button type="button" onClick={submit} disabled={!ready || pending} className="min-h-[44px] rounded-lg bg-primary-700 px-5 font-semibold text-white disabled:opacity-50">
          {pending ? 'Sending…' : 'Send'}
        </button>
      )}
      {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
    </div>
  )
}
