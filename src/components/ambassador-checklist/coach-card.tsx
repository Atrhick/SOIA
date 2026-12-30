/**
 * Release C: the three steps on a coach's (or an admin's) view of one ambassador. Display only, except the one
 * "We've talked" button (for a call or a talk in person). Reads, never writes (QA change 2).
 */
import Link from 'next/link'
import { CheckCircle2, Circle } from 'lucide-react'
import { CHECKLIST_TYPES, COACH_SETTING_UP_LINE, STEP_LABELS, settingUp, ambassadorStatusLabel, coachTalkedLabel, messageLink } from '@/lib/ambassador-checklist/core'
import type { ChecklistView } from '@/lib/ambassador-checklist/server'
import { TalkedButton } from './talked-button'

const COACH_LABELS = { COACH_TALK: "You've talked", FIRST_MEETING: 'First group meeting', FIRST_LESSON: 'First lesson' } as const

export function CoachChecklistCard(p: { ambassadorId: string; userId: string | null; firstName: string; status: string; view: ChecklistView; canPress: boolean }) {
  const { facts, minor } = p.view
  const done = CHECKLIST_TYPES.filter((t) => facts[t]).length
  return (
    <section aria-labelledby="first-steps" className="rounded-xl border border-gray-200 bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="first-steps" className="text-lg font-semibold text-gray-900">{p.firstName}&apos;s first steps</h2>
        <span className="text-sm text-gray-600">{done} of 3 done · {ambassadorStatusLabel(p.status)}</span>
      </div>
      <ul className="mt-3 space-y-2">
        {CHECKLIST_TYPES.map((t) => (
          <li key={t} className="flex items-start gap-2 text-gray-800">
            {facts[t] ? <CheckCircle2 aria-hidden className="mt-0.5 h-5 w-5 flex-none text-green-600" /> : <Circle aria-hidden className="mt-0.5 h-5 w-5 flex-none text-gray-400" />}
            <span>{COACH_LABELS[t]}<span className="sr-only">{facts[t] ? ', done' : ', not done yet'}</span>{t !== 'COACH_TALK' && <span className="sr-only"> ({STEP_LABELS[t]})</span>}</span>
          </li>
        ))}
      </ul>
      {settingUp(p.status, facts) && <p className="mt-4 border-t border-gray-100 pt-4 text-sm text-gray-700">{COACH_SETTING_UP_LINE}</p>}
      {!facts.COACH_TALK && (
        <div className="mt-4 space-y-3 border-t border-gray-100 pt-4">
          <p className="text-sm text-gray-700">
            Their first step is to talk to you. Say hello in Messages{minor ? ', with their parent included' : ''}, or if you&apos;ve talked by phone or in person, tick it here.
          </p>
          <div className="flex flex-wrap gap-3">
            {p.userId && (
              <Link href={messageLink('coach', p.userId)} className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-primary-700 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-800">
                Message {p.firstName}
              </Link>
            )}
            {p.canPress && <TalkedButton ambassadorId={p.ambassadorId} label={coachTalkedLabel(minor)} />}
          </div>
        </div>
      )}
    </section>
  )
}
