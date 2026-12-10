'use client'

import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, Clock, Loader2 } from 'lucide-react'
import { kit } from '@/components/ui/kit/styles'
import { confirmAddChildren, type AddChildrenResult } from '@/lib/actions/event-guests-public'
import { listWords, placesOpenWords, plural } from '@/lib/event-plans/guests'
import { NoBreak } from '@/components/ui/no-break'

type Done = Extract<AddChildrenResult, { success: true }>


/**
 * A heading that takes focus when it replaces the button (the button is gone). Its focus outline sits a few
 * pixels off the text (QA B9), so it never touches the letters.
 */
function FocusHeading({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null)
  useEffect(() => { ref.current?.focus() }, [])
  return (
    <h1 ref={ref} tabIndex={-1} className="break-words rounded-md px-1 text-2xl font-bold text-gray-900 outline-none -mx-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary-700">
      {children}
    </h1>
  )
}

function AddedView({ done }: { done: Done }) {
  if (done.already || !done.names.length) {
    return (
      <div className="mx-auto max-w-xl space-y-3 rounded-2xl border border-gray-200 bg-white p-6 md:p-8" role="status">
        <FocusHeading>Already on the list</FocusHeading>
        <p className="text-base text-gray-700">They were already signed up, so nothing changed. Check your email for your place link.</p>
      </div>
    )
  }
  const names = listWords(done.names)
  const n = done.names.length
  if (done.status === 'WAITLISTED') {
    return (
      <div className="mx-auto max-w-xl space-y-3 rounded-2xl border border-gray-200 bg-white p-6 md:p-8" role="status">
        <Clock className="h-10 w-10 text-amber-700" aria-hidden />
        <FocusHeading>{names} {n > 1 ? 'are' : 'is'} on the waiting list</FocusHeading>
        <p className="text-base text-gray-700">
          <NoBreak>{done.position ? `Number ${done.position} on the waiting list${done.adultWaiting ? ', with you' : ''}. ` : ''}</NoBreak>We&apos;ll email you when <NoBreak>{placesOpenWords(done.groupSize || n, done.adultWaiting ? 'IN_GROUP' : 'NOT_IN_GROUP')}</NoBreak>.
          <NoBreak>{done.own.length ? ` We'll ask you then to confirm for ${listWords(done.own)}.` : ''}</NoBreak>
        </p>
      </div>
    )
  }
  return (
    <div className="mx-auto max-w-xl space-y-3 rounded-2xl border border-gray-200 bg-white p-6 md:p-8" role="status">
      <CheckCircle2 className="h-10 w-10 text-green-700" aria-hidden />
      <FocusHeading>{names} {plural(n, 'has', 'have')} been added to your <NoBreak>sign-up</NoBreak></FocusHeading>
      <p className="text-base text-gray-700">
        <NoBreak>{done.own.length ? `${listWords(done.own)} ${done.own.length > 1 ? 'need' : 'needs'} your OK as their parent or guardian: we've emailed you the confirm link. ` : ''}</NoBreak>
        <NoBreak>{done.others.length ? `We've emailed the parent named on the form to confirm for ${listWords(done.others)}.` : ''}</NoBreak>
      </p>
    </div>
  )
}

/** QA A1: the email owner chooses "Add" (a button, never the page load, so link scanners change nothing). */
export function AddChildrenForm(props: { token: string; eventName: string; whenText: string; location: string | null; childNames: string[]; outcome: string }) {
  const names = listWords(props.childNames)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<Done | null>(null)
  const errRef = useRef<HTMLParagraphElement>(null)

  async function onAdd() {
    setBusy(true)
    setError(null)
    const r = await confirmAddChildren(props.token)
    setBusy(false)
    if ('error' in r) {
      setError(r.error)
      requestAnimationFrame(() => errRef.current?.focus())
      return
    }
    setDone(r)
  }

  if (done) return <AddedView done={done} />
  return (
    <div className="mx-auto max-w-xl space-y-4 rounded-2xl border border-gray-200 bg-white p-5 md:p-8">
      <h1 className="break-words text-2xl font-extrabold leading-snug text-gray-900">Add {names} to your <NoBreak>sign-up</NoBreak>?</h1>
      <p className="text-base text-gray-700">
        {props.eventName} · <NoBreak>{props.whenText}</NoBreak>
        <NoBreak>{props.location ? ` · ${props.location}` : ''}</NoBreak>
      </p>
      <p className="text-base text-gray-700"><NoBreak>{props.outcome}</NoBreak></p>
      <p className="text-sm text-gray-600">If you didn&apos;t ask for this, close this page. Nothing changes.</p>
      {error && <p ref={errRef} tabIndex={-1} role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"><NoBreak>{error}</NoBreak></p>}
      <button type="button" disabled={busy} onClick={onAdd} className={kit.primaryBlock}>
        {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}Add {names}
      </button>
    </div>
  )
}
