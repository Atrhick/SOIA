'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import { answerCheckIn } from '@/lib/actions/meeting-check-in'
import {
  ANSWER_LABEL, CHECK_IN_ANSWERS, CHECK_IN_QUESTION, EMERGENCY_LINE, SECOND_ADULT_QUESTION, VIEWING_AS_READ_ONLY, type CheckInAnswer,
} from '@/lib/groups/check-in'
import type { PendingCheckIn } from '@/lib/groups/check-in-server'

/**
 * One card at a time, newest first, with "1 of 3" when more are waiting. After Send the thank-you takes the card's
 * place (focused), with "Next meeting" if more are waiting. Answered meetings stay known here, because an action's
 * revalidation refreshes the page and drops them from `items`. Viewing as someone: shown, read only.
 */
export function CheckInCards({ items, readOnly }: { items: PendingCheckIn[]; readOnly: boolean }) {
  const [known] = useState<PendingCheckIn[]>(items)
  const [answered, setAnswered] = useState<Record<string, string>>({})
  const [thanks, setThanks] = useState<string | null>(null)
  const thanksRef = useRef<HTMLDivElement>(null)
  const all = [...known, ...items.filter((i) => !known.some((k) => k.sessionId === i.sessionId))]
  const remaining = all.filter((i) => !answered[i.sessionId])

  useEffect(() => {
    if (thanks && thanksRef.current) {
      thanksRef.current.focus()
      thanksRef.current.scrollIntoView({ block: 'nearest' })
    }
  }, [thanks])

  if (thanks) {
    return (
      <section aria-label="After-meeting check-in" data-check-ins>
        <div ref={thanksRef} tabIndex={-1} role="status" className="space-y-3 rounded-xl border border-green-200 bg-green-50 p-4 text-green-900 outline-none focus-visible:ring-2 focus-visible:ring-green-600" data-check-in-thanks>
          <p>{answered[thanks]}</p>
          {remaining.length > 0 && (
            <button type="button" onClick={() => setThanks(null)} className="min-h-[40px] rounded-lg border border-green-300 bg-white px-3 text-sm font-medium text-green-900 hover:bg-green-100">
              Next meeting
            </button>
          )}
        </div>
      </section>
    )
  }
  if (!remaining.length) return null
  const current = remaining[0]
  const pos = all.indexOf(current) + 1
  return (
    <section aria-label="After-meeting check-in" data-check-ins>
      <CheckInCard key={current.sessionId} item={current} readOnly={readOnly} counter={all.length > 1 ? `${pos} of ${all.length}` : null}
        onDone={(message) => { setAnswered((a) => ({ ...a, [current.sessionId]: message })); setThanks(current.sessionId) }} />
    </section>
  )
}

function CheckInCard({ item, readOnly, counter, onDone }: { item: PendingCheckIn; readOnly: boolean; counter: string | null; onDone: (message: string) => void }) {
  const [answer, setAnswer] = useState<CheckInAnswer | null>(null)
  const [there, setThere] = useState<boolean | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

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
        <div className="flex items-baseline justify-between gap-2">
          <p className="font-semibold text-gray-900">{CHECK_IN_QUESTION}</p>
          {counter && <span className="flex-none text-sm text-gray-600" data-check-in-counter>{counter}</span>}
        </div>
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
