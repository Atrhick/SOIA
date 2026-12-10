'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { kit } from '@/components/ui/kit/styles'
import { cancelMyPlace, resendMyConsent, updatePickup } from '@/lib/actions/event-guests-public'
import { listWords, placesOf, placesOpenWords, plural } from '@/lib/event-plans/guests'
import { cn } from '@/lib/utils'
import { NoBreak } from '@/components/ui/no-break'

type Meta = { value: string; word: string; shape: string; className: string }

function Pill({ meta }: { meta: Meta }) {
  return (
    <span className={cn('inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-sm font-semibold', meta.className)}>
      {meta.shape && <span aria-hidden="true">{meta.shape}</span>}
      <NoBreak>{meta.word}</NoBreak>
    </span>
  )
}

const listNames = listWords

/** "My place" for a guest, or the parent's view of an under-18's place. */
export function GuestPlaceView(props: {
  token: string
  eventName: string
  whenText: string
  location: string | null
  firstName: string
  isMinor: boolean
  status: Meta
  consent: Meta | null
  position: number | null
  heldUntil: string | null
  parentEmail: string | null
  /** The consent request was sent less than a day before the event: the OK is needed before it starts. */
  late?: boolean
  /** Every under-18 on the adult's sign-up form waiting with them (QA B6). */
  waitingChildren?: string[]
  /** Of those, the ones this adult is the parent of: asked to confirm once places open. */
  confirmLater?: string[]
  /** Everyone waiting on this sign-up form, for "enough places open for all of you (3)" (QA B7). */
  groupSize?: number
  /** A waiting under-18's group, for the parent: "with Ned and Pia" / "with everyone on Ned's sign-up" (QA B6). */
  minorWith?: string | null
  /** The adult's own children waiting for their OK: the same confirm link as in the email (QA F1). */
  confirmLinks?: { names: string[]; href: string }[]
  pickupName: string | null
  brought: { firstName: string; consent: string; shape: string; status: string }[]
  eventPassed: boolean
}) {
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [editPickup, setEditPickup] = useState(false)
  const cancelled = props.status.value === 'CANCELLED'
  const whose = props.isMinor ? `${props.firstName}'s place` : 'Your place'
  // QA A11: the result ("Your place and Kit's and Max's places are cancelled") takes focus when it appears.
  const statusRef = useRef<HTMLParagraphElement>(null)
  useEffect(() => { if (message) statusRef.current?.focus() }, [message])
  // QA B11: when "Cancel my place" opens the confirm box, focus moves into it (to its question).
  const confirmRef = useRef<HTMLParagraphElement>(null)
  useEffect(() => { if (confirmCancel) confirmRef.current?.focus() }, [confirmCancel])
  const waiting = props.status.value === 'WAITLISTED'
  const size = props.groupSize ?? 1
  const broughtNames = props.brought.map((b) => b.firstName)

  async function run(key: string, fn: () => Promise<{ success: true; message?: string } | { error: string }>, ok: string) {
    setBusy(key)
    setError(null)
    setMessage(null)
    const r = await fn()
    setBusy(null)
    if ('error' in r) setError(r.error)
    else {
      setMessage(r.message ?? ok)
      router.refresh()
    }
  }

  return (
    <div className="mx-auto max-w-xl space-y-4 rounded-2xl border border-gray-200 bg-white p-5 md:p-8">
      <h1 className="break-words text-2xl font-extrabold leading-snug text-gray-900">{props.eventName}</h1>
      <p className="text-base text-gray-700">
        <NoBreak>{props.whenText}</NoBreak>
        <NoBreak>{props.location ? ` · ${props.location}` : ''}</NoBreak>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-base font-semibold text-gray-900">{whose}:</span>
        <Pill meta={props.status} />
        {props.consent && <Pill meta={props.consent} />}
      </div>
      {props.position !== null && (
        <p className="text-base text-gray-700">
          {props.isMinor
            ? <>Number {props.position} on the waiting list<NoBreak>{props.minorWith ? `, ${props.minorWith}` : ''}</NoBreak>. We&apos;ll email you to confirm for {props.firstName} when <NoBreak>{placesOpenWords(size, 'NOT_IN_GROUP')}</NoBreak>.</>
            : props.waitingChildren?.length
              // The whole sign-up waits together, so the wording matches the waiting-list email (QA F1, B6, B7).
              ? <>Number {props.position} on the waiting list, with {listNames(props.waitingChildren)}. If <NoBreak>{placesOpenWords(size, 'IN_GROUP')}</NoBreak>, we&apos;ll email you straight away, and {plural(size, 'the place is', 'the places are')} yours.{props.confirmLater?.length ? <> We&apos;ll ask you then to confirm for {listNames(props.confirmLater)}.</> : null}</>
              : <>Number {props.position} on the waiting list. We&apos;ll email you straight away if a place opens.</>}
        </p>
      )}
      {props.heldUntil && (
        <p className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-base text-amber-900">
          {props.firstName}&apos;s place is held until a parent or guardian confirms.{props.parentEmail ? <> We&apos;ve emailed <span className="[overflow-wrap:anywhere]">{props.parentEmail}</span>.</> : null} {props.late
            ? <>We need the OK before the event starts: without it, {props.firstName} can&apos;t be checked in.</>
            : <>If it isn&apos;t confirmed by {props.heldUntil}, the place is released.</>}
        </p>
      )}
      {props.brought.length > 0 && (
        <div>
          <h2 className="text-base font-semibold text-gray-900">Coming with you</h2>
          <ul className="mt-1 space-y-1 text-base text-gray-700">
            {props.brought.map((b, i) => (
              <li key={i}>{b.firstName}: <NoBreak>{b.status}</NoBreak><NoBreak>{b.consent ? ` · ${b.shape ? `${b.shape} ` : ''}${b.consent}` : ''}</NoBreak></li>
            ))}
          </ul>
          {props.confirmLinks?.length ? (
            <div className="mt-3 space-y-2">
              <p className="text-base text-gray-700">As their parent or guardian, you can confirm now. It takes about a minute: you&apos;ll name who collects them at the end of the day.</p>
              <div className="flex flex-wrap gap-2">
                {props.confirmLinks.map((l) => (
                  <a key={l.href} href={l.href} className={kit.primary}>Confirm for {listNames(l.names)}</a>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      )}
      {/* QA C2: a cancelled place has nobody to collect and nothing to change. */}
      {props.pickupName && !cancelled && (
        <div className="space-y-2">
          <p className="text-base text-gray-700">At the end of the day we hand {props.firstName} only to <strong className="text-gray-900">{props.pickupName}</strong>.</p>
          {!editPickup && !props.eventPassed && (
            <button type="button" className={kit.quiet} onClick={() => setEditPickup(true)}>Change who collects {props.firstName}</button>
          )}
          {editPickup && (
            <form
              className="space-y-3 rounded-xl border border-gray-200 p-3"
              onSubmit={(e) => { e.preventDefault(); const fd = new FormData(e.currentTarget); void run('pickup', () => updatePickup(props.token, fd), 'Saved.').then(() => setEditPickup(false)) }}
            >
              <div>
                <label htmlFor="gp-name" className={kit.label}>Who will collect {props.firstName}</label>
                <input id="gp-name" name="pickupName" maxLength={120} required className={kit.input} />
              </div>
              <div>
                <label htmlFor="gp-phone" className={kit.label}>Their phone (optional)</label>
                <input id="gp-phone" name="pickupPhone" type="tel" maxLength={40} className={kit.input} />
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="submit" disabled={busy !== null} className={kit.primary}>{busy === 'pickup' && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}Save</button>
                <button type="button" className={kit.secondary} onClick={() => setEditPickup(false)}>Cancel</button>
              </div>
            </form>
          )}
        </div>
      )}
      {props.heldUntil && (
        <button type="button" disabled={busy !== null} className={kit.secondary} onClick={() => run('resend', () => resendMyConsent(props.token), 'Sent.')}>
          {busy === 'resend' && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}Send the confirm email again
        </button>
      )}

      {message && <p ref={statusRef} tabIndex={-1} role="status" className="outline-none rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800"><NoBreak>{message}</NoBreak></p>}
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"><NoBreak>{error}</NoBreak></p>}

      {!cancelled && !props.eventPassed && (
        <div className="border-t border-gray-100 pt-4">
          {!confirmCancel ? (
            <button type="button" className={kit.danger} onClick={() => setConfirmCancel(true)}><span>Cancel <NoBreak>{props.isMinor ? `${props.firstName}'s place` : 'my place'}</NoBreak></span></button>
          ) : (
            <div className="space-y-2 rounded-xl border border-red-200 bg-red-50 p-3" role="group" aria-label="Confirm cancelling">
              <p ref={confirmRef} tabIndex={-1} className="rounded text-base text-red-900 outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700">
                <NoBreak>{broughtNames.length ? `This cancels your place and ${placesOf(broughtNames)}.` : `This cancels ${props.isMinor ? `${props.firstName}'s place` : 'your place'}.`}</NoBreak>
                {/* QA B11: someone who is waiting frees no place, so no promise to the waiting list. */}
                <NoBreak>{waiting ? '' : broughtNames.length ? ' Someone on the waiting list will get the places.' : ' Someone on the waiting list will get the place.'}</NoBreak>
              </p>
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={busy !== null} className={kit.danger} onClick={() => run('cancel', () => cancelMyPlace(props.token), 'Your place is cancelled.')}>
                  {busy === 'cancel' && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}Yes, cancel
                </button>
                <button type="button" className={kit.secondary} onClick={() => setConfirmCancel(false)}>Keep the place</button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
