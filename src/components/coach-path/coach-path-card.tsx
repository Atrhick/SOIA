'use client'

import { useId, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Check, Loader2, ShieldAlert } from 'lucide-react'
import type { CoachPathCardData } from '@/lib/coach-path/admin-data'
import { pauseCoach, recordBackgroundCheck, recordCallKept, recordPracticeNight, recordReference, setReadyOverride, unpauseCoach } from '@/lib/actions/coach-path'

const FOCUS = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 focus-visible:ring-offset-2'
const BTN = `min-h-10 px-3 rounded-lg text-sm font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 ${FOCUS}`
const PRIMARY = `${BTN} bg-primary-700 text-white hover:bg-primary-800`
const OUTLINE = `${BTN} border border-gray-300 bg-white text-gray-800 hover:bg-gray-50`
const FIELD = 'h-10 rounded-lg border border-gray-300 bg-white px-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 min-w-0'
const today = () => new Date().toISOString().slice(0, 10)
const fmt = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })

function Done({ children }: { children: React.ReactNode }) {
  return <p className="flex items-start gap-1.5 text-sm text-green-800"><Check className="h-4 w-4 mt-0.5 flex-none" aria-hidden />{children}</p>
}

/** Staff record the three coach steps. Admins only (the actions check it too). */
export function CoachPathCard({ d, readOnly }: { d: CoachPathCardData; readOnly: boolean }) {
  const router = useRouter()
  const id = useId()
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [callDate, setCallDate] = useState(d.callKeptAt ?? d.suggestedCallDate ?? today())
  const [ref1, setRef1] = useState(d.ref1Name ?? '')
  const [ref2, setRef2] = useState(d.ref2Name ?? '')
  const [bg, setBg] = useState(d.bgStatus)
  const [bgDate, setBgDate] = useState(d.bgDate ?? today())
  const [reason, setReason] = useState('')
  const [pauseNote, setPauseNote] = useState('')

  async function run(key: string, fn: () => Promise<{ ok: true; message: string } | { ok: false; error: string }>) {
    setBusy(key); setMsg(null)
    try {
      const r = await fn()
      setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error })
      if (r.ok) router.refresh()
    } catch {
      setMsg({ ok: false, text: 'Something went wrong. Please try again.' })
    } finally {
      setBusy(null)
    }
  }
  const spin = (k: string) => (busy === k ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null)
  const off = readOnly || !!busy
  const tone = d.state === 'READY' ? 'border-green-300' : d.bgStatus === 'NOT_CLEAR' ? 'border-red-300' : 'border-amber-300'

  return (
    <section aria-labelledby={`${id}-h`} className={`rounded-xl border-2 ${tone} bg-white p-5 space-y-5 min-w-0`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id={`${id}-h`} className="text-lg font-bold text-gray-900">Coach path</h2>
          <p className="text-sm text-gray-700">
            <strong>{d.stateLabel}</strong>
            {d.ready && d.readyAt ? ` since ${new Date(d.readyAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : ''}.
            {' '}{d.feeDue ? `${d.firstName} can host under-18 calls and be a second adult, but takes no new ambassadors until the coach fee is paid, covered or recorded.` : d.ready ? `${d.firstName} can take new young people.` : `${d.firstName} can't take new young people or host under-18 calls until Ready.`}
          </p>
          {!d.ready && d.stillToDo.length > 0 && <p className="text-sm text-gray-600 mt-1">Still to do: {d.stillToDo.join(' · ')}</p>}
        </div>
        <ul className="flex flex-wrap gap-1.5 text-xs font-semibold" aria-label="Their young people">
          <li className="rounded-full bg-gray-100 px-2.5 py-1 text-gray-800">{d.ambassadors} ambassador{d.ambassadors === 1 ? '' : 's'}</li>
          <li className={`rounded-full px-2.5 py-1 ${d.under18 ? 'bg-orange-100 text-orange-900' : 'bg-gray-100 text-gray-800'}`}>{d.under18} under 18</li>
          <li className="rounded-full bg-gray-100 px-2.5 py-1 text-gray-800">{d.activeGroups} active group{d.activeGroups === 1 ? '' : 's'}</li>
          {d.upcomingUnder18Calls > 0 && <li className="rounded-full bg-red-100 px-2.5 py-1 text-red-800">{d.upcomingUnder18Calls} under-18 call{d.upcomingUnder18Calls === 1 ? '' : 's'} booked</li>}
        </ul>
      </div>

      {d.paused && (
        <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900" data-paused>
          Paused since {fmt(d.paused.at)}{d.paused.reason ? `: “${d.paused.reason}”` : ''}. {d.firstName} counts as not Ready, hosts no calls and can&apos;t post or message in the collaboration area. Nothing was cancelled or moved.
        </p>
      )}

      {d.bgStatus === 'NOT_CLEAR' && (
        <p role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          <ShieldAlert className="h-4 w-4 mt-0.5 flex-none" aria-hidden />Background check not clear. Admins were alerted. Moving their young people is a staff decision.
        </p>
      )}

      {/* Step 1 */}
      <div className="space-y-3">
        <h3 className="font-semibold text-gray-900">1. Meet us</h3>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="space-y-1.5 min-w-0">
            <label htmlFor={`${id}-call`} className="block text-sm font-medium text-gray-800">Call kept</label>
            {d.callKeptAt && <Done>Kept on {fmt(d.callKeptAt)}</Done>}
            {!d.callKeptAt && d.suggestedCallDate && <p className="text-xs text-gray-600">Their discovery call was marked kept on {fmt(d.suggestedCallDate)}.</p>}
            <div className="flex flex-wrap gap-2">
              <input id={`${id}-call`} type="date" value={callDate} max={today()} onChange={(e) => setCallDate(e.target.value)} className={FIELD} disabled={readOnly} />
              <button type="button" className={PRIMARY} disabled={off || !callDate} onClick={() => run('call', () => recordCallKept(d.coachId, { date: callDate }))}>{spin('call')}Save</button>
              {d.callKeptAt && <button type="button" className={OUTLINE} disabled={off} onClick={() => run('callx', () => recordCallKept(d.coachId, { date: null }))}>Clear</button>}
            </div>
          </div>
          {([1, 2] as const).map((slot) => {
            const name = slot === 1 ? ref1 : ref2
            const set = slot === 1 ? setRef1 : setRef2
            const saved = slot === 1 ? d.ref1At : d.ref2At
            return (
              <div key={slot} className="space-y-1.5 min-w-0">
                <label htmlFor={`${id}-r${slot}`} className="block text-sm font-medium text-gray-800">Reference {slot}: who you spoke to</label>
                {saved && <Done>Spoke to {(slot === 1 ? d.ref1Name : d.ref2Name) ?? 'them'} on {fmt(saved)}</Done>}
                <div className="flex flex-wrap gap-2">
                  <input id={`${id}-r${slot}`} value={name} maxLength={120} onChange={(e) => set(e.target.value)} placeholder="Their name" className={`${FIELD} flex-1`} disabled={readOnly} />
                  <button type="button" className={PRIMARY} disabled={off || !name.trim()} onClick={() => run(`r${slot}`, () => recordReference(d.coachId, { slot, name }))}>{spin(`r${slot}`)}Save</button>
                  {saved && <button type="button" className={OUTLINE} disabled={off} onClick={() => run(`r${slot}x`, () => recordReference(d.coachId, { slot, name: null }))}>Clear</button>}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {/* Step 2 */}
      <div className="space-y-1.5">
        <h3 className="font-semibold text-gray-900">2. Coach Ready</h3>
        {d.coachReadyPassedAt ? <Done>Passed on {fmt(d.coachReadyPassedAt)}</Done> : <p className="text-sm text-gray-600">Not yet. This ticks itself when they pass the Coach Ready course, once it is published.</p>}
      </div>

      {/* Step 3 */}
      <div className="space-y-1.5">
        <h3 className="font-semibold text-gray-900">3. Practice night</h3>
        <p className="text-sm text-gray-700">Now: {d.practiceLabel}</p>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Practice night">
          <button type="button" className={d.practiceStatus === 'DONE' ? PRIMARY : OUTLINE} disabled={off} aria-pressed={d.practiceStatus === 'DONE'} onClick={() => run('pd', () => recordPracticeNight(d.coachId, { status: 'DONE' }))}>{spin('pd')}Done</button>
          <button type="button" className={d.practiceStatus === 'SECOND_TRY' ? PRIMARY : OUTLINE} disabled={off} aria-pressed={d.practiceStatus === 'SECOND_TRY'} onClick={() => run('ps', () => recordPracticeNight(d.coachId, { status: 'SECOND_TRY' }))}>{spin('ps')}Second try</button>
          {d.practiceStatus !== 'NOT_YET' && <button type="button" className={OUTLINE} disabled={off} onClick={() => run('pn', () => recordPracticeNight(d.coachId, { status: 'NOT_YET' }))}>{spin('pn')}Back to not yet</button>}
        </div>
      </div>

      {/* Final check: the background check comes last (Pervis 2026-12-27). Staff can still record it at any time. */}
      <div className="space-y-1.5 min-w-0">
        <h3 className="font-semibold text-gray-900">Final check</h3>
        <p className="text-sm text-gray-600">After the three steps: send them the background check permission form, then record the result here. Status and date only, never the report. A not-clear result recorded at any time stops everything.</p>
            <label htmlFor={`${id}-bg`} className="block text-sm font-medium text-gray-800">Background check</label>
            {d.bgStatus !== 'NOT_RECORDED' && <p className={`text-sm ${d.bgStatus === 'CLEAR' ? 'text-green-800' : d.bgStatus === 'NOT_CLEAR' ? 'text-red-700' : 'text-amber-800'}`}>{d.bgLabel}{d.bgDate ? ` · ${fmt(d.bgDate)}` : ''}</p>}
            <div className="flex flex-wrap gap-2">
              <select id={`${id}-bg`} value={bg} onChange={(e) => setBg(e.target.value as typeof bg)} className={FIELD} disabled={readOnly}>
                <option value="NOT_RECORDED">Not recorded</option>
                <option value="PENDING">Pending</option>
                <option value="CLEAR">Clear</option>
                <option value="NOT_CLEAR">Not clear</option>
              </select>
              {(bg === 'CLEAR' || bg === 'NOT_CLEAR') && <input aria-label="Date of the result" type="date" value={bgDate} max={today()} onChange={(e) => setBgDate(e.target.value)} className={FIELD} disabled={readOnly} />}
              <button type="button" className={PRIMARY} disabled={off} onClick={() => run('bg', () => recordBackgroundCheck(d.coachId, { status: bg, date: bg === 'CLEAR' || bg === 'NOT_CLEAR' ? bgDate : null }))}>{spin('bg')}Save</button>
            </div>
          </div>

      {/* Override: only with a CLEAR check */}
      <details className="rounded-lg border border-gray-200 p-3" open={!!d.override}>
        <summary className="cursor-pointer text-sm font-semibold text-gray-800">Admin override</summary>
        {d.override ? (
          <div className="mt-2 space-y-2">
            <p className="text-sm text-gray-700">Made Ready by an admin on {fmt(d.override.at)}: “{d.override.reason}”</p>
            <button type="button" className={OUTLINE} disabled={off} onClick={() => run('ovx', () => setReadyOverride(d.coachId, { on: false }))}>{spin('ovx')}Remove the override</button>
          </div>
        ) : d.bgStatus !== 'CLEAR' ? (
          <p className="mt-2 text-sm text-gray-600">Only possible once a clear background check is recorded.</p>
        ) : (
          <div className="mt-2 space-y-2">
            <label htmlFor={`${id}-ov`} className="block text-sm text-gray-700">Make {d.firstName} Ready without the other steps. Say why; it goes in the audit log.</label>
            <textarea id={`${id}-ov`} value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={1000} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" disabled={readOnly} />
            <button type="button" className={PRIMARY} disabled={off} onClick={() => run('ov', () => setReadyOverride(d.coachId, { on: true, reason }))}>{spin('ov')}Make Ready now</button>
          </div>
        )}
      </details>

      {/* Pause (Release 3): no finding needed. */}
      <details className="rounded-lg border border-gray-200 p-3" open={!!d.paused}>
        <summary className="cursor-pointer text-sm font-semibold text-gray-800">Pause</summary>
        {d.paused ? (
          <div className="mt-2 space-y-2">
            <p className="text-sm text-gray-700">Ending the pause puts everything back as it was.</p>
            <button type="button" className={OUTLINE} disabled={off} onClick={() => run('unpause', () => unpauseCoach(d.coachId))}>{spin('unpause')}End the pause</button>
          </div>
        ) : (
          <div className="mt-2 space-y-2">
            <p className="text-sm text-gray-700">While something is looked into: {d.firstName} counts as not Ready, hosts no calls, and can&apos;t post or message in the collaboration area. They can still message the team. Nothing is cancelled. Admins get a list of their calls and groups, and the second adults of groups with someone under 18 are told {d.firstName} can&apos;t host for now, with no reason.</p>
            <label htmlFor={`${id}-pause`} className="block text-sm text-gray-700">Note for staff (optional, never shown to {d.firstName})</label>
            <textarea id={`${id}-pause`} value={pauseNote} onChange={(e) => setPauseNote(e.target.value)} rows={2} maxLength={500} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" disabled={readOnly} />
            <button type="button" className={PRIMARY} disabled={off} onClick={() => run('pause', () => pauseCoach(d.coachId, { reason: pauseNote }))}>{spin('pause')}Pause {d.firstName}</button>
          </div>
        )}
      </details>

      {readOnly && <p className="text-sm text-gray-600">Viewing as someone: switch back to record steps.</p>}
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-sm rounded-lg border px-3 py-2 ${msg.ok ? 'text-green-800 bg-green-50 border-green-200' : 'text-red-700 bg-red-50 border-red-200'}`}>{msg.text}</p>}
    </section>
  )
}
