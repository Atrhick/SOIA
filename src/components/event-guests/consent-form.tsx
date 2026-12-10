'use client'

import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, Loader2 } from 'lucide-react'
import { kit } from '@/components/ui/kit/styles'
import { confirmGuestConsent, declineGuestConsent } from '@/lib/actions/event-guests-public'
import { listWords, placesOf } from '@/lib/event-plans/guests'
import { NoBreak } from '@/components/ui/no-break'

const ERR_FIELDS: Record<string, string> = {
  pickupName: 'gc-pickupName', pickupPhone: 'gc-pickupPhone', photoConsent: 'gc-photo-yes', needs: 'gc-needs', signature: 'gc-signature', agree: 'gc-agree',
}

const names = listWords

/** A page heading that takes focus when it appears (the form it replaced is gone, QA F15). */
function FocusHeading({ children, focus = true }: { children: React.ReactNode; focus?: boolean }) {
  const ref = useRef<HTMLHeadingElement>(null)
  useEffect(() => { if (focus) ref.current?.focus() }, [focus])
  return <h1 ref={ref} tabIndex={-1} className="text-2xl font-bold text-gray-900 outline-none">{children}</h1>
}

/**
 * "Thank you. Kit's place is confirmed." Shown right after Confirm (focus moves to the heading) and by the page
 * itself when it is reloaded soon after, with the same green check (QA F15).
 */
export function ConsentThanks({ names: list, pickupName, focusHeading = false }: { names: string[]; pickupName: string | null; focusHeading?: boolean }) {
  const child = names(list)
  const many = list.length > 1
  return (
    <div className="mx-auto max-w-xl space-y-3 rounded-2xl border border-gray-200 bg-white p-6 md:p-8" role="status">
      <CheckCircle2 className="h-10 w-10 text-green-700" aria-hidden />
      <FocusHeading focus={focusHeading}>Thank you. <NoBreak>{placesOf(list)}</NoBreak> {many ? 'are' : 'is'} confirmed.</FocusHeading>
      <p className="text-base text-gray-700">At the end of the day we&apos;ll hand {child} only to {pickupName || 'the adult you named'}. We&apos;ve emailed you a copy.</p>
    </div>
  )
}

/** The parent's consent page for one under-18 (or several signed up together). Confirm or remove. */
export function GuestConsentForm(props: {
  token: string
  childNames: string[]
  eventName: string
  whenText: string
  location: string | null
  parentName: string
  parentPhone: string
  relationship: 'Parent' | 'Legal guardian'
  releaseDay: string | null
  /** Asked less than a day before the event: the OK is needed before the event starts. */
  late?: boolean
}) {
  const child = names(props.childNames)
  const many = props.childNames.length > 1
  const [pickupName, setPickupName] = useState('')
  const [pickupPhone, setPickupPhone] = useState('')
  const [state, setState] = useState<'form' | 'confirmed' | 'declined'>('form')
  const [busy, setBusy] = useState<'yes' | 'no' | null>(null)
  // Every field error at once; each clears as soon as that field is changed. formError = an error with no field.
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [confirmDecline, setConfirmDecline] = useState(false)

  const errFor = (f: string) => errors[f] ?? null
  const aria = (f: string) => ({ 'aria-invalid': errors[f] ? true : undefined, 'aria-describedby': errors[f] ? `${ERR_FIELDS[f]}-err` : undefined })
  const clear = (f: string) => setErrors((all) => {
    if (!(f in all)) return all
    const next = { ...all }
    delete next[f]
    return next
  })

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setBusy('yes')
    setErrors({})
    setFormError(null)
    const r = await confirmGuestConsent(props.token, new FormData(e.currentTarget))
    setBusy(null)
    if ('error' in r) {
      const map = r.errors && Object.keys(r.errors).length ? r.errors : r.field ? { [r.field]: r.error } : {}
      setErrors(map)
      const first = Object.keys(ERR_FIELDS).find((f) => map[f])
      if (!first) setFormError(r.error)
      requestAnimationFrame(() => document.getElementById(first ? ERR_FIELDS[first] : 'gc-error')?.focus())
      return
    }
    setState('confirmed')
  }

  async function onDecline() {
    setBusy('no')
    setFormError(null)
    const r = await declineGuestConsent(props.token)
    setBusy(null)
    if ('error' in r) setFormError(r.error)
    else setState('declined')
  }

  if (state === 'confirmed') {
    return <ConsentThanks names={props.childNames} pickupName={pickupName || null} focusHeading />
  }
  if (state === 'declined') {
    return (
      <div className="mx-auto max-w-xl space-y-3 rounded-2xl border border-gray-200 bg-white p-6 md:p-8" role="status">
        <FocusHeading>Understood</FocusHeading>
        <p className="text-base text-gray-700">We&apos;ve deleted {many ? 'their' : `${child}'s`} details and released the <NoBreak>{many ? 'places' : 'place'}</NoBreak>. Thank you for letting us know.</p>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-xl space-y-4 rounded-2xl border border-gray-200 bg-white p-5 md:p-8">
      <h1 className="break-words text-[22px] font-extrabold leading-snug text-gray-900 md:text-2xl">Can {child} come to {props.eventName}?</h1>
      <p className="text-base text-gray-700">
        <NoBreak>{props.whenText}</NoBreak>
        <NoBreak>{props.location ? ` · ${props.location}` : ''}</NoBreak>
      </p>
      <p className="text-base text-gray-700">
        Every <NoBreak>under-18</NoBreak> has adults from our team with them all day. At the end, we hand {child} only to the adult you name below.
      </p>
      {props.releaseDay && (
        <p className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-base text-amber-900">
          <NoBreak>{many ? 'Their places are' : `${child}'s place is`}</NoBreak> held until you confirm.{' '}
          {props.late
            ? <>We need your OK before the event starts: without it, {child} can&apos;t be checked in.</>
            : <>If {many ? "they aren't" : "it isn't"} confirmed by {props.releaseDay}, the <NoBreak>{many ? 'places are' : 'place is'}</NoBreak> released.</>}
        </p>
      )}

      <form onSubmit={onSubmit} noValidate className="space-y-4 border-t border-gray-100 pt-4">
        <fieldset className="space-y-3">
          <legend className={kit.label}>Who will collect {child} at the end?</legend>
          <button
            type="button"
            className={kit.quiet}
            onClick={() => { setPickupName(props.parentName); setPickupPhone(props.parentPhone); clear('pickupName'); clear('pickupPhone') }}
          >
            I will
          </button>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="min-w-0">
              <label htmlFor="gc-pickupName" className={kit.label}>Their full name</label>
              <input id="gc-pickupName" name="pickupName" value={pickupName} onChange={(e) => { setPickupName(e.target.value); clear('pickupName') }} maxLength={120} required className={kit.input} {...aria('pickupName')} />
              {errFor('pickupName') && <p id="gc-pickupName-err" className="mt-1 text-sm font-medium text-red-700"><NoBreak>{errFor('pickupName')}</NoBreak></p>}
            </div>
            <div className="min-w-0">
              <label htmlFor="gc-pickupPhone" className={kit.label}>Their phone (optional)</label>
              <input id="gc-pickupPhone" name="pickupPhone" type="tel" value={pickupPhone} onChange={(e) => { setPickupPhone(e.target.value); clear('pickupPhone') }} maxLength={40} className={kit.input} {...aria('pickupPhone')} />
              {errFor('pickupPhone') && <p id="gc-pickupPhone-err" className="mt-1 text-sm font-medium text-red-700"><NoBreak>{errFor('pickupPhone')}</NoBreak></p>}
            </div>
          </div>
        </fieldset>

        <fieldset aria-describedby={errFor('photoConsent') ? 'gc-photo-yes-err' : undefined}>
          <legend className={kit.label}>May we take photos of {child} at the event?</legend>
          <div className="flex flex-wrap gap-4">
            <label className="flex min-h-[44px] items-center gap-2 text-base text-gray-800">
              <input id="gc-photo-yes" type="radio" name="photoConsent" value="yes" onChange={() => clear('photoConsent')} className="h-5 w-5 accent-primary-700" /> Yes
            </label>
            <label className="flex min-h-[44px] items-center gap-2 text-base text-gray-800">
              <input type="radio" name="photoConsent" value="no" onChange={() => clear('photoConsent')} className="h-5 w-5 accent-primary-700" /> No
            </label>
          </div>
          {errFor('photoConsent') && <p id="gc-photo-yes-err" className="mt-1 text-sm font-medium text-red-700"><NoBreak>{errFor('photoConsent')}</NoBreak></p>}
        </fieldset>

        <div>
          <label htmlFor="gc-needs" className={kit.label}>Anything we should know? (optional)</label>
          <textarea id="gc-needs" name="needs" rows={2} maxLength={300} onChange={() => clear('needs')} className={kit.textarea} {...aria('needs')} />
          {errFor('needs') && <p id="gc-needs-err" className="mt-1 text-sm font-medium text-red-700"><NoBreak>{errFor('needs')}</NoBreak></p>}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="min-w-0">
            <label htmlFor="gc-rel" className={kit.label}>Your relationship to {child}</label>
            <select id="gc-rel" name="relationship" defaultValue={props.relationship} className={kit.input}>
              <option>Parent</option>
              <option>Legal guardian</option>
            </select>
          </div>
          <div className="min-w-0">
            <label htmlFor="gc-signature" className={kit.label}>Type your full name to sign</label>
            <input id="gc-signature" name="signature" required maxLength={120} autoComplete="off" onChange={() => clear('signature')} className={kit.input} {...aria('signature')} />
            {errFor('signature') && <p id="gc-signature-err" className="mt-1 text-sm font-medium text-red-700"><NoBreak>{errFor('signature')}</NoBreak></p>}
          </div>
        </div>

        <div>
          <label className="flex min-h-[44px] items-start gap-2.5 text-base text-gray-800">
            <input id="gc-agree" type="checkbox" name="agree" onChange={() => clear('agree')} className="mt-1 h-5 w-5 flex-none accent-primary-700" {...aria('agree')} />
            I am {child}&apos;s parent or legal guardian and I agree to them coming
          </label>
          {errFor('agree') && <p id="gc-agree-err" className="mt-1 text-sm font-medium text-red-700"><NoBreak>{errFor('agree')}</NoBreak></p>}
        </div>

        {formError && (
          <p id="gc-error" tabIndex={-1} role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{formError}</p>
        )}
        <button type="submit" disabled={busy !== null} className={kit.primaryBlock}>
          {busy === 'yes' && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}Confirm
        </button>
        {!confirmDecline ? (
          <button type="button" onClick={() => setConfirmDecline(true)} className={`${kit.quiet} w-full justify-center underline`}>
            No, remove {child}&apos;s details
          </button>
        ) : (
          <div className="space-y-2 rounded-xl border border-red-200 bg-red-50 p-3" role="group" aria-label="Confirm removing the details">
            <p className="text-base text-red-900">We&apos;ll delete {child}&apos;s details and release the <NoBreak>{many ? 'places' : 'place'}</NoBreak>.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={onDecline} disabled={busy !== null} className={kit.danger}>
                {busy === 'no' && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}Yes, remove the details
              </button>
              <button type="button" onClick={() => setConfirmDecline(false)} className={kit.secondary}>Go back</button>
            </div>
          </div>
        )}
      </form>
    </div>
  )
}
