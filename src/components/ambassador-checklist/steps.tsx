/**
 * Release C: the ambassador's three steps. NextStepCard = one next step and at most one button (the home page);
 * ChecklistList = each step once (the checklist page). No client code: everything ticks on the server.
 */
import Link from 'next/link'
import { CheckCircle2, Circle } from 'lucide-react'
import { CHECKLIST_TYPES, COACH_AWAY_LINE, FINISHED_LINE, NO_COACH_LINE, SETTING_UP_LINE, settingUp, STEP_HOW, STEP_LABELS, meetingLine, type StepType } from '@/lib/ambassador-checklist/core'
import type { AmbassadorSteps } from '@/lib/ambassador-checklist/ambassador-view'

const btn = 'inline-flex min-h-[44px] items-center justify-center rounded-lg bg-primary-700 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-800 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2'

/** The line and the one button for a step that isn't done yet. */
export function stepAction(s: AmbassadorSteps, t: StepType): { line: string; button: { label: string; href: string } | null } {
  if (t === 'COACH_TALK') {
    if (!s.coach) return { line: NO_COACH_LINE, button: null }
    if (s.coach.paused) return { line: COACH_AWAY_LINE, button: { label: 'Get help', href: '/ambassador/support' } }
    return { line: `Talk to your coach: say hello to ${s.coach.first}.`, button: { label: `Message ${s.coach.first}`, href: s.coach.messageUrl } }
  }
  if (t === 'FIRST_MEETING') {
    return s.meetingWhen
      ? { line: meetingLine({ when: s.meetingWhen }), button: { label: 'See this week', href: '/ambassador/this-week' } }
      : { line: meetingLine(null), button: null }
  }
  return { line: 'Your first lesson: pick any course and finish one lesson.', button: { label: 'Open', href: '/ambassador/learning' } }
}

export function NextStepCard({ s }: { s: AmbassadorSteps }) {
  const done = CHECKLIST_TYPES.filter((t) => s.facts[t]).length
  if (!s.next) {
    return (
      <section aria-labelledby="next-step" className="rounded-2xl border border-green-200 bg-green-50 p-5">
        <h2 id="next-step" className="text-lg font-semibold text-gray-900">All three done</h2>
        <p className="mt-1 text-gray-700">{settingUp(s.status, s.facts) ? SETTING_UP_LINE : FINISHED_LINE}</p>
      </section>
    )
  }
  const a = stepAction(s, s.next)
  return (
    <section aria-labelledby="next-step" className="rounded-2xl border border-amber-200 bg-white p-5 shadow-sm">
      <p className="text-sm font-medium text-amber-800">Your next step · {done} of 3 done</p>
      <h2 id="next-step" className="mt-1 text-lg font-semibold text-gray-900 break-words">{a.line}</h2>
      {a.button && (
        <div className="mt-3">
          <Link href={a.button.href} className={btn}>{a.button.label}</Link>
        </div>
      )}
      <p className="mt-3 text-sm text-gray-600">
        <Link href="/ambassador/onboarding" className="underline underline-offset-2 hover:text-gray-900">See all three steps</Link>
      </p>
    </section>
  )
}

export function ChecklistList({ s }: { s: AmbassadorSteps }) {
  const done = CHECKLIST_TYPES.filter((t) => s.facts[t]).length
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-gray-900">Onboarding</h1>
          <p className="mt-1 text-gray-600">{done} of 3 done · Your account: {s.statusLabel}</p>
        </div>
      </div>
      <ol className="space-y-3">
        {CHECKLIST_TYPES.map((t, i) => {
          const isDone = s.facts[t]
          const a = !isDone && s.next === t ? stepAction(s, t) : null
          return (
            <li key={t} className={`rounded-xl border bg-white p-4 ${s.next === t ? 'border-amber-300' : 'border-gray-200'}`}>
              <div className="flex gap-3">
                {isDone
                  ? <CheckCircle2 aria-hidden className="mt-0.5 h-6 w-6 flex-none text-green-600" />
                  : <Circle aria-hidden className="mt-0.5 h-6 w-6 flex-none text-gray-400" />}
                <div className="min-w-0 flex-1">
                  <h2 className="font-semibold text-gray-900">
                    {i + 1}. {STEP_LABELS[t]}
                    <span className="sr-only">{isDone ? ', done' : ', not done yet'}</span>
                  </h2>
                  <p className="mt-0.5 text-sm text-gray-600">{isDone ? 'Done.' : a ? a.line : STEP_HOW[t]}</p>
                  {a && <p className="mt-0.5 text-sm text-gray-600">{STEP_HOW[t]}</p>}
                  {a?.button && (
                    <div className="mt-3">
                      <Link href={a.button.href} className={btn}>{a.button.label}</Link>
                    </div>
                  )}
                </div>
              </div>
            </li>
          )
        })}
      </ol>
      {!s.next && <p className="rounded-xl border border-green-200 bg-green-50 p-4 text-gray-800">{settingUp(s.status, s.facts) ? SETTING_UP_LINE : FINISHED_LINE}</p>}
    </div>
  )
}
