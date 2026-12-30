'use client'

import { TermsText } from '@/components/get-involved/terms-text'
import { useState } from 'react'
import { CheckCircle2, Loader2 } from 'lucide-react'
import { parentApproveRole, parentDeclineRole } from '@/lib/actions/role-approval'
import type { ApprovalPage } from '@/lib/get-involved/role-approval'

const focusRing = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 focus-visible:ring-offset-2'
const input = 'w-full h-12 rounded-[10px] border border-gray-400 px-3.5 text-base bg-white focus:outline-none focus:ring-2 focus:ring-primary-500'
const btn = `w-full h-[52px] rounded-xl bg-primary-700 hover:bg-primary-800 text-white font-bold text-base flex items-center justify-center gap-2 disabled:opacity-60 ${focusRing}`
const h2 = 'text-base font-bold text-gray-900'

type Open = Extract<ApprovalPage, { kind: 'OPEN' }>

/** Release B: the parent's page. Nothing is recorded until they press a button. */
export function RoleApprovalClient({ token, page }: { token: string; page: Open }) {
  const c = page.childFirst
  const [state, setState] = useState<'form' | 'approved' | 'declined'>('form')
  const [busy, setBusy] = useState<'yes' | 'no' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmDecline, setConfirmDecline] = useState(false)

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setBusy('yes'); setError(null)
    const r = await parentApproveRole(token, new FormData(e.currentTarget))
    setBusy(null)
    if ('error' in r) setError(r.error)
    else setState('approved')
  }
  async function onDecline() {
    setBusy('no'); setError(null)
    const r = await parentDeclineRole(token)
    setBusy(null)
    if ('error' in r) setError(r.error)
    else setState('declined')
  }

  if (state === 'approved') {
    return (
      <div className="max-w-xl mx-auto bg-white border border-gray-200 rounded-2xl p-6 md:p-8 space-y-3" role="status">
        <CheckCircle2 className="h-10 w-10 text-green-600" aria-hidden />
        <h1 className="text-2xl font-bold text-gray-900">Thank you. You said yes.</h1>
        <p className="text-gray-700">We&apos;ve emailed {c}. They can carry on now, and they&apos;ll agree to the terms themselves at the last step.</p>
        {page.coachWait && <p className="text-gray-700">{page.coachWait}</p>}
        {page.host && (
          <p className="text-gray-700 break-words">If you change your mind or have a question, contact {page.host.name} at{' '}
            <a href={`mailto:${page.host.email}`} className="font-semibold text-primary-700 underline break-all">{page.host.email}</a>.</p>
        )}
      </div>
    )
  }
  if (state === 'declined') {
    return (
      <div className="max-w-xl mx-auto bg-white border border-gray-200 rounded-2xl p-6 md:p-8 space-y-3" role="status">
        <h1 className="text-2xl font-bold text-gray-900">Understood</h1>
        <p className="text-gray-700">{c} won&apos;t get a login for this role. We&apos;ve let {c} and our team know. Nothing has been deleted.</p>
      </div>
    )
  }

  return (
    <div className="max-w-2xl mx-auto bg-white border border-gray-200 rounded-2xl p-5 md:p-8 space-y-5">
      <div>
        <h1 className="text-[22px] md:text-2xl leading-snug font-extrabold text-gray-900">Your okay for {c} to join as a {page.roleLabel}</h1>
        <p className="mt-2 text-gray-700">{page.parentFirst ? `Hi ${page.parentFirst}. ` : ''}Please read this, then say yes or no at the bottom. Nothing is agreed until you press a button.</p>
      </div>

      <section className="space-y-2" aria-labelledby="what">
        <h2 id="what" className={h2}>What the role is</h2>
        {page.whoFor && <p className="text-sm text-gray-700 whitespace-pre-wrap">{page.whoFor}</p>}
        {page.points.length > 0 && <ul className="list-disc pl-5 text-sm leading-7 text-gray-700">{page.points.map((x) => <li key={x}>{x}</li>)}</ul>}
      </section>

      {page.activities.length > 0 && (
        <section className="space-y-2" aria-labelledby="do">
          <h2 id="do" className={h2}>What {c} would do</h2>
          <ul className="list-disc pl-5 text-sm leading-7 text-gray-700">{page.activities.map((x) => <li key={x}>{x}</li>)}</ul>
        </section>
      )}

      <section className="space-y-1" aria-labelledby="cost">
        <h2 id="cost" className={h2}>Cost</h2>
        <p className="text-sm text-gray-700">{page.free ? `It's free. You won't be asked to pay anything for ${c} to join this role.` : page.price}</p>
      </section>

      <section className="space-y-2" aria-labelledby="terms">
        <h2 id="terms" className={h2}>The terms (version {page.terms.version})</h2>
        <div tabIndex={0} aria-label={`The ${page.roleLabel} terms`} className={`max-h-72 overflow-y-auto rounded-xl border border-gray-200 bg-gray-50 p-4 text-sm leading-6 text-gray-800 break-words ${focusRing}`}><TermsText body={page.terms.body} /></div>
        <p className="text-[13px] text-gray-600">{c} will also read these and agree to them themselves before their login is made.</p>
      </section>

      <section className="space-y-1" aria-labelledby="reach">
        <h2 id="reach" className={h2}>Questions?</h2>
        <p className="text-sm text-gray-700 break-words">
          {page.host
            ? <>Ask {page.host.name}, who ran {c}&apos;s call: <a className="font-semibold text-primary-700 underline" href={`mailto:${page.host.email}`}>{page.host.email}</a></>
            : <>Ask the person who ran {c}&apos;s call.</>}
        </p>
      </section>

      <form onSubmit={onSubmit} className="space-y-4 border-t border-gray-100 pt-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="rel" className="block text-sm font-semibold text-gray-900 mb-1.5">Your relationship to {c}</label>
            <select id="rel" name="relationship" className={input} defaultValue={page.relationship}><option>Parent</option><option>Legal guardian</option></select>
          </div>
          <div>
            <label htmlFor="sig" className="block text-sm font-semibold text-gray-900 mb-1.5">Type your full name to sign</label>
            <input id="sig" name="signature" required maxLength={120} autoComplete="name" className={input} aria-describedby={error ? 'approval-err' : undefined} />
          </div>
        </div>
        <label className="flex gap-2.5 items-start text-sm leading-snug text-gray-800">
          <input type="checkbox" name="confirm" required className="mt-0.5 h-5 w-5 flex-none accent-primary-700" />
          I&apos;m {c}&apos;s parent or guardian. I&apos;ve read the above and the terms (version {page.terms.version}), and I agree to {c} joining as a {page.roleLabel}.
        </label>
        <div className="rounded-xl border border-gray-200 p-3 space-y-1">
          <label className="flex gap-2.5 items-start text-sm leading-snug text-gray-800">
            <input type="checkbox" name="publicInvitePage" className="mt-0.5 h-5 w-5 flex-none accent-primary-700" />
            <span>Optional: also turn on {c}&apos;s public invite page.</span>
          </label>
          <p className="text-[13px] text-gray-600 pl-[30px]">That&apos;s a sign-up page anyone with the link can open. It shows {c}&apos;s first name and the first letter of their last name, and a photo if they add one. If you leave this off, {c} won&apos;t have an invite page or link. You don&apos;t need it for anything else.</p>
        </div>
        {error && <p id="approval-err" role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>}
        <button type="submit" disabled={busy !== null} className={btn}>
          {busy === 'yes' && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}Yes, I agree
        </button>
        {!confirmDecline ? (
          <button type="button" onClick={() => setConfirmDecline(true)} className={`w-full min-h-[44px] text-sm font-semibold text-primary-700 underline rounded ${focusRing}`}>No, I don&apos;t agree</button>
        ) : (
          <div className="rounded-xl border border-red-200 bg-red-50 p-3 space-y-2" role="group" aria-label="Confirm you don't agree">
            <p className="text-sm text-red-900">{c} won&apos;t get a login for this role. We&apos;ll tell {c} and the person who ran the call. Nothing is deleted.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={onDecline} disabled={busy !== null} className={`h-11 px-4 rounded-xl border border-red-300 bg-white text-red-700 font-semibold hover:bg-red-50 inline-flex items-center gap-2 ${focusRing}`}>
                {busy === 'no' && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}Yes, I&apos;m saying no
              </button>
              <button type="button" onClick={() => setConfirmDecline(false)} className={`h-11 px-4 rounded-xl border border-gray-300 bg-white text-gray-800 font-semibold ${focusRing}`}>Go back</button>
            </div>
          </div>
        )}
      </form>
    </div>
  )
}
