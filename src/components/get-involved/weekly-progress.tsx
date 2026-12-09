import { Check } from 'lucide-react'
import { HelpTip } from '@/components/ui/kit/help-tip'
import { kit } from '@/components/ui/kit/styles'
import {
  type WeeklyOutreach, daysLeftText, historyText, ofTarget, shortDay, weekRangeLabel, weeklyEncouragement,
} from '@/lib/get-involved/weekly-outreach'

/**
 * One-A-Day weekly progress: "This week: 5 of 7" with a progress bar, days left, one friendly line and
 * the last 4 weeks. `full` is the card on My results; `compact` sits in the Invite page header.
 */

function HowCounted({ w }: { w: WeeklyOutreach }) {
  return (
    <HelpTip label="What counts this week?">
      <p>Every person you invite counts: a message you sent from Invite, an email we sent for you, someone you added, or someone who signed up from your link. Three on Monday counts as three.</p>
      <p>{w.role === 'COACH' ? 'Coaches aim for 7 a week, about one a day.' : 'Ambassadors aim for 1 a week.'} Weeks run Sunday to Saturday, US Central time.</p>
    </HelpTip>
  )
}

function Bar({ w, id }: { w: WeeklyOutreach; id: string }) {
  const pct = Math.min(100, Math.round((w.count / w.target) * 100))
  return (
    <div
      role="progressbar"
      aria-labelledby={id}
      aria-valuemin={0}
      aria-valuemax={w.target}
      aria-valuenow={Math.min(w.count, w.target)}
      aria-valuetext={`${ofTarget(w)} invitations this week`}
      className="h-3 w-full overflow-hidden rounded-full border border-gray-300 bg-gray-100"
    >
      <div className={`h-full rounded-full ${w.met ? 'bg-green-700' : 'bg-primary-700'}`} style={{ width: `${pct}%` }} />
    </div>
  )
}

export function WeeklyProgress({ w, variant = 'full' }: { w: WeeklyOutreach; variant?: 'full' | 'compact' }) {
  if (variant === 'compact') {
    return (
      <div className="w-full min-w-0 rounded-xl border border-gray-200 bg-white px-3 py-2 sm:w-64">
        <p className="flex items-center gap-1 text-base font-semibold text-gray-900">
          <span id="week-compact-label">This week: {ofTarget(w)}</span>
          {w.met && <Check className="h-4 w-4 text-green-700" aria-hidden />}
          <HowCounted w={w} />
        </p>
        <div className="mt-1"><Bar w={w} id="week-compact-label" /></div>
        <p className="mt-1 text-sm text-gray-700">{w.met ? weeklyEncouragement(w) : daysLeftText(w.daysLeft)}</p>
      </div>
    )
  }

  return (
    <section aria-labelledby="week-h" className={kit.card}>
      <h2 id="week-h" className="flex items-center gap-1 text-lg font-bold text-gray-900">This week<HowCounted w={w} /></h2>
      <p className="text-sm text-gray-700">Sunday {shortDay(w.weekStart)} to Saturday {shortDay(w.weekEnd)}</p>
      <p className="mt-2 text-3xl font-bold text-gray-900">
        <span id="week-count">{ofTarget(w)}</span> <span className="text-base font-semibold text-gray-700">invitations</span>
      </p>
      <div className="mt-2"><Bar w={w} id="week-count" /></div>
      <p className="mt-3 flex items-start gap-1.5 text-base font-semibold text-gray-900">
        {w.met && <Check className="mt-0.5 h-5 w-5 flex-none text-green-700" aria-hidden />}
        {weeklyEncouragement(w)}
      </p>
      <p className="text-base text-gray-700">{daysLeftText(w.daysLeft)}</p>

      {w.history.length > 0 && (
        <div className="mt-4">
          <h3 className="text-base font-semibold text-gray-900">Last {w.history.length} weeks</h3>
          <p className="sr-only">{historyText(w.history)} (oldest first).</p>
          <ol aria-hidden className="mt-2 grid grid-cols-4 gap-1.5">
            {w.history.map((h) => (
              <li key={h.weekStart} className={`rounded-lg border px-1.5 py-2 text-center ${h.met ? 'border-green-300 bg-green-50' : 'border-gray-200 bg-gray-50'}`}>
                <span className="block text-xl font-bold text-gray-900">{h.count}</span>
                <span className="block text-sm leading-tight text-gray-700">{weekRangeLabel(h.weekStart, h.weekEnd)}</span>
                {h.met && <span className="mt-0.5 block text-sm font-semibold text-green-800">Reached</span>}
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  )
}
