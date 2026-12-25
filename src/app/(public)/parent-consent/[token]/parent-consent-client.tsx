'use client'

import { useState } from 'react'
import { CheckCircle2, Loader2 } from 'lucide-react'
import { confirmParentConsent, declineParentConsentForAmbassador } from '@/lib/actions/ambassador-consent'

const focusRing = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 focus-visible:ring-offset-2'
const input = 'w-full h-12 rounded-[10px] border border-gray-400 px-3.5 text-base bg-white focus:outline-none focus:ring-2 focus:ring-primary-500'
const btn = `w-full h-[52px] rounded-xl bg-primary-700 hover:bg-primary-800 text-white font-bold text-base flex items-center justify-center gap-2 disabled:opacity-60 ${focusRing}`

export function ParentConsentClient(props: { token: string; childFirst: string; parentName: string; coachName: string | null; relationship: 'Parent' | 'Legal guardian'; alreadyGiven: boolean }) {
  const { token, childFirst, parentName, coachName } = props
  const [state, setState] = useState<'form' | 'given' | 'declined'>(props.alreadyGiven ? 'given' : 'form')
  const [busy, setBusy] = useState<'yes' | 'no' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmDecline, setConfirmDecline] = useState(false)

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    setBusy('yes'); setError(null)
    const r = await confirmParentConsent(token, new FormData(e.currentTarget))
    setBusy(null)
    if ('error' in r) setError(r.error)
    else setState('given')
  }

  async function onDecline() {
    if (busy) return
    setBusy('no'); setError(null)
    const r = await declineParentConsentForAmbassador(token)
    setBusy(null)
    if ('error' in r) setError(r.error)
    else setState('declined')
  }

  if (state === 'given') {
    return (
      <div className="max-w-xl mx-auto bg-white border border-gray-200 rounded-2xl p-6 md:p-8 space-y-4" role="status">
        <CheckCircle2 className="h-10 w-10 text-green-600" aria-hidden />
        <h1 className="text-2xl font-bold text-gray-900">Thank you. Consent received.</h1>
        <p className="text-gray-700">{childFirst} can sign in now, and we&apos;ve emailed them to say so. Reply to any of our emails if you have questions or want to withdraw your consent.</p>
      </div>
    )
  }
  if (state === 'declined') {
    return (
      <div className="max-w-xl mx-auto bg-white border border-gray-200 rounded-2xl p-6 md:p-8 space-y-3" role="status">
        <h1 className="text-2xl font-bold text-gray-900">Understood</h1>
        <p className="text-gray-700">{childFirst}&apos;s account stays switched off, and we&apos;ve let the NowTRANSFORMED team know. If you&apos;d like us to delete {childFirst}&apos;s details, reply to our email and we&apos;ll take care of it.</p>
      </div>
    )
  }

  return (
    <div className="max-w-xl mx-auto bg-white border border-gray-200 rounded-2xl p-5 md:p-8 space-y-4">
      <h1 className="text-[22px] md:text-2xl leading-snug font-extrabold text-gray-900">{childFirst} would like to join NowTRANSFORMED</h1>
      {parentName && <p className="text-gray-700">Hi {parentName.split(' ')[0]}. Before {childFirst} can sign in, we need your okay.</p>}
      <ul className="list-disc pl-5 text-sm leading-7 text-gray-700">
        <li>NowTRANSFORMED is a youth leadership development program. {childFirst} has been signed up as a youth ambassador{coachName ? `, with ${coachName} as their coach` : ', with a coach'}.</li>
        <li>{childFirst} can&apos;t sign in until you say yes here.</li>
        <li>We use {childFirst}&apos;s details only for the program. You can ask us to delete them any time.</li>
      </ul>

      <form onSubmit={onSubmit} className="space-y-4 border-t border-gray-100 pt-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="rel" className="block text-sm font-semibold text-gray-900 mb-1.5">Your relationship to {childFirst}</label>
            <select id="rel" name="relationship" className={input} defaultValue={props.relationship}><option>Parent</option><option>Legal guardian</option></select>
          </div>
          <div>
            <label htmlFor="sig" className="block text-sm font-semibold text-gray-900 mb-1.5">Type your full name to sign</label>
            <input id="sig" name="signature" required maxLength={120} autoComplete="name" className={input} aria-describedby={error ? 'consent-err' : undefined} />
          </div>
        </div>
        <label className="flex gap-2.5 items-start text-sm leading-snug text-gray-800">
          <input type="checkbox" name="confirm" required className="mt-0.5 h-5 w-5 flex-none accent-primary-700" aria-describedby={error ? 'consent-err' : undefined} />
          I&apos;m {childFirst}&apos;s parent or legal guardian, and I agree to {childFirst} taking part.
        </label>
        {error && <p id="consent-err" role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>}
        <button type="submit" disabled={busy !== null} className={btn}>
          {busy === 'yes' && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}I agree
        </button>
        {!confirmDecline ? (
          <button type="button" onClick={() => setConfirmDecline(true)} className={`w-full min-h-[44px] text-sm font-semibold text-primary-700 underline rounded ${focusRing}`}>No thanks</button>
        ) : (
          <div className="rounded-xl border border-red-200 bg-red-50 p-3 space-y-2" role="group" aria-label="Confirm you don't consent">
            <p className="text-sm text-red-900">{childFirst}&apos;s account will stay switched off, and we&apos;ll let the team know you said no.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={onDecline} disabled={busy !== null} className={`h-11 px-4 rounded-xl border border-red-300 bg-white text-red-700 font-semibold hover:bg-red-50 inline-flex items-center gap-2 ${focusRing}`}>
                {busy === 'no' && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}Yes, I don&apos;t consent
              </button>
              <button type="button" onClick={() => setConfirmDecline(false)} className={`h-11 px-4 rounded-xl border border-gray-300 bg-white text-gray-800 font-semibold ${focusRing}`}>Go back</button>
            </div>
          </div>
        )}
      </form>
    </div>
  )
}
