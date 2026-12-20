'use client'

import { useEffect, useRef, useState } from 'react'
import { Loader2, Mail, Plus, X } from 'lucide-react'
import { kit } from '@/components/ui/kit/styles'
import { PhoneField } from '@/components/get-involved/signup/phone-field'
import { suggestEmail } from '@/lib/get-involved/email-typo'
import { submitGuestSignup } from '@/lib/actions/event-guests-public'
import { MAX_BRING, SIGNUP_DONE_BODY, SIGNUP_DONE_HEADING } from '@/lib/event-plans/guests'
import type { PublicEventDTO } from '@/lib/event-plans/types'
import { NoBreak } from '@/components/ui/no-break'

type Bring = { firstName: string; lastName: string; mine: boolean; parentName: string; parentEmail: string }
const emptyBring = (): Bring => ({ firstName: '', lastName: '', mine: true, parentName: '', parentEmail: '' })

/** "bring.1.parentEmail" -> "bring-1-parentEmail" (the input id). */
const fieldId = (field: string) => `ev-${field.replace(/\./g, '-')}`


/** The phone field is 44px tall, with the country picker the same height beside it. */
const PHONE_44 = '[&>button]:h-11 [&>div>input]:h-11 [&>div>input]:text-base'

function Field({ id, label, error, hint, children }: { id: string; label: string; error: string | null; hint?: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <label htmlFor={id} className={kit.label}><NoBreak>{label}</NoBreak></label>
      {children}
      {hint && <p id={`${id}-hint`} className={kit.hint}><NoBreak>{hint}</NoBreak></p>}
      {error && <p id={`${id}-err`} className="mt-1 text-sm font-medium text-red-700"><NoBreak>{error}</NoBreak></p>}
    </div>
  )
}

/** QA B1: the one neutral screen after every accepted sign-up; the emails say what happened.
 * The screen after a sign-up. Focus moves to its heading. Same for every outcome: no colour or icon difference. */
function SignupDone() {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [])
  return (
    <div className="space-y-3 rounded-2xl border border-gray-200 bg-white p-5 md:p-8" role="status">
      <Mail className="h-10 w-10 text-primary-700" aria-hidden />
      <h2 ref={heading} tabIndex={-1} className="rounded text-2xl font-bold text-gray-900 outline-none focus-visible:ring-2 focus-visible:ring-primary-700 focus-visible:ring-offset-2"><NoBreak>{SIGNUP_DONE_HEADING}</NoBreak></h2>
      <p className="text-base text-gray-700"><NoBreak>{SIGNUP_DONE_BODY}</NoBreak></p>
    </div>
  )
}

/**
 * "N places left" / "Full" as the page loaded. Shown only above the form: QA C7, once the thanks card shows it is
 * hidden, never refreshed (a fresh count would tell the person whether their sign-up took a place).
 */
function Availability({ event }: { event: PublicEventDTO }) {
  if (event.full) {
    return (
      <p className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-base text-amber-900">
        <strong className="font-semibold">Full · join the waiting list.</strong> We&apos;ll email you if a place opens.
      </p>
    )
  }
  if (event.placesLeft === null) return null
  return <p className="text-base font-semibold text-gray-900"><NoBreak>{event.placesLeft === 1 ? '1 place left' : `${event.placesLeft} places left`}</NoBreak></p>
}

/** Public sign-up form (SPEC P3-4): age first, adults may bring up to 5 under-18s, under-18s give a parent. */
export function GuestSignupForm({ event }: { event: PublicEventDTO }) {
  const [age, setAge] = useState<'ADULT' | 'MINOR' | null>(null)
  const [bring, setBring] = useState<Bring[]>([])
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  // Every field error at once (from the server); each clears as soon as its field is changed.
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const formRef = useRef<HTMLFormElement>(null)
  const suggestion = email ? suggestEmail(email) : null
  const minorsOk = event.minorsWelcome
  const full = event.full

  const errFor = (f: string) => errors[f] ?? null
  const aria = (f: string) => ({
    'aria-invalid': errors[f] ? true : undefined,
    'aria-describedby': errors[f] ? `${fieldId(f)}-err` : undefined,
  })
  const clear = (f: string) => setErrors((all) => {
    if (!(f in all)) return all
    const next = { ...all }
    delete next[f]
    return next
  })
  /** Clears the error of whichever named field the person just changed. */
  const onFormChange = (e: React.FormEvent<HTMLFormElement>) => {
    const t = e.target as HTMLElement
    if (t.id?.startsWith('ev-')) clear(t.id.slice(3).replace(/-/g, '.'))
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!age) {
      setErrors({ age: 'Please answer: are you 18 or older?' })
      document.getElementById(fieldId('age'))?.focus()
      return
    }
    setBusy(true)
    setErrors({})
    setFormError(null)
    const fd = new FormData(e.currentTarget)
    fd.set('age', age)
    if (age === 'ADULT') fd.set('bring', JSON.stringify(bring.map((b) => (b.mine ? { firstName: b.firstName, lastName: b.lastName, mine: true } : b))))
    const r = await submitGuestSignup(event.slug, fd)
    setBusy(false)
    if ('error' in r) {
      const map = r.errors && Object.keys(r.errors).length ? r.errors : r.field ? { [r.field]: r.error } : {}
      // Errors with no field on screen (or none at all) show in the banner, so nothing is hidden.
      const unshown = Object.keys(map).filter((f) => !document.getElementById(fieldId(f))).map((f) => map[f])
      setErrors(map)
      setFormError(Object.keys(map).length ? (unshown.length ? unshown.join(' ') : null) : r.error)
      requestAnimationFrame(() => {
        const first = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')
        ;(first ?? document.getElementById('ev-form-error'))?.focus()
      })
      return
    }
    setDone(true)
  }

  if (done) return <SignupDone />

  const choice = (value: 'ADULT' | 'MINOR', label: string) => (
    <button
      type="button"
      id={value === 'ADULT' ? fieldId('age') : undefined}
      aria-pressed={age === value}
      onClick={() => { setAge(value); setErrors({}); setFormError(null) }}
      className={`${kit.secondary} flex-1 aria-pressed:border-primary-700 aria-pressed:bg-primary-50 aria-pressed:text-primary-800`}
    >
      <NoBreak>{label}</NoBreak>
    </button>
  )

  return (
    <>
    <Availability event={event} />
    <form ref={formRef} onSubmit={onSubmit} onChange={onFormChange} noValidate className="space-y-5 rounded-2xl border border-gray-200 bg-white p-5 md:p-8">
      {/* Honeypot: hidden from people and screen readers. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label htmlFor="ev-website">Website</label>
        <input id="ev-website" name="website" tabIndex={-1} autoComplete="off" />
      </div>

      <fieldset>
        <legend className={kit.label}>Are you 18 or older?</legend>
        <div className="flex flex-wrap gap-3" role="group" aria-describedby={errFor('age') ? `${fieldId('age')}-err` : undefined}>
          {choice('ADULT', 'Yes, I am 18 or older')}
          {choice('MINOR', "No, I'm under 18")}
        </div>
        {errFor('age') && <p id={`${fieldId('age')}-err`} className="mt-1 text-sm font-medium text-red-700"><NoBreak>{errFor('age')}</NoBreak></p>}
      </fieldset>

      {age === 'MINOR' && !minorsOk && (
        <p className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-base text-amber-900">This event can&apos;t take <NoBreak>sign-ups</NoBreak> from <NoBreak>under-18s</NoBreak> yet.</p>
      )}

      {age && (age === 'ADULT' || minorsOk) && (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field id={fieldId('firstName')} label="First name" error={errFor('firstName')}>
              <input id={fieldId('firstName')} name="firstName" required maxLength={60} autoComplete="given-name" className={kit.input} {...aria('firstName')} />
            </Field>
            <Field id={fieldId('lastName')} label="Last name" error={errFor('lastName')}>
              <input id={fieldId('lastName')} name="lastName" required maxLength={60} autoComplete="family-name" className={kit.input} {...aria('lastName')} />
            </Field>
          </div>

          {age === 'ADULT' ? (
            <>
              <Field id={fieldId('email')} label="Email" error={errFor('email')}>
                <input
                  id={fieldId('email')} name="email" type="email" required maxLength={200} autoComplete="email" placeholder="name@example.com"
                  value={email} onChange={(e) => setEmail(e.target.value)} className={kit.input} {...aria('email')}
                />
              </Field>
              {suggestion && (
                <p className="-mt-3 text-sm text-gray-700">
                  Did you mean{' '}
                  <button type="button" className="font-semibold text-primary-700 underline" onClick={() => { setEmail(suggestion); clear('email') }}>{suggestion}</button>?
                </p>
              )}
              <Field id={fieldId('phone')} label="Phone (optional)" error={errFor('phone')}>
                <PhoneField id={fieldId('phone')} className={PHONE_44} />
              </Field>
              <Field id={fieldId('needs')} label="Anything we should know? (access, dietary)" error={errFor('needs')}>
                <textarea id={fieldId('needs')} name="needs" maxLength={300} rows={2} className={kit.textarea} {...aria('needs')} />
              </Field>

              {minorsOk && (
                <fieldset className="space-y-3 rounded-xl border border-gray-200 p-4 [&>legend+*]:clear-both">
                  <legend className="float-left w-full text-base font-semibold text-gray-900">Bringing someone <NoBreak>under 18</NoBreak>?</legend>
                  {bring.map((b, i) => {
                    const set = (patch: Partial<Bring>) => setBring((list) => list.map((x, j) => (j === i ? { ...x, ...patch } : x)))
                    return (
                      <div key={i} className="space-y-3 rounded-lg bg-gray-50 p-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-gray-900">Person {i + 1}</span>
                          <button type="button" onClick={() => setBring((l) => l.filter((_, j) => j !== i))} className={kit.quiet} aria-label={`Remove person ${i + 1}`}>
                            <X className="h-4 w-4" aria-hidden /> Remove
                          </button>
                        </div>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <Field id={fieldId(`bring.${i}.firstName`)} label="First name" error={errFor(`bring.${i}.firstName`)}>
                            <input id={fieldId(`bring.${i}.firstName`)} value={b.firstName} onChange={(e) => set({ firstName: e.target.value })} maxLength={60} className={kit.input} {...aria(`bring.${i}.firstName`)} />
                          </Field>
                          <Field id={fieldId(`bring.${i}.lastName`)} label="Last name" error={errFor(`bring.${i}.lastName`)}>
                            <input id={fieldId(`bring.${i}.lastName`)} value={b.lastName} onChange={(e) => set({ lastName: e.target.value })} maxLength={60} className={kit.input} {...aria(`bring.${i}.lastName`)} />
                          </Field>
                        </div>
                        <label className="flex min-h-[44px] items-start gap-2.5 text-base text-gray-800">
                          <input type="checkbox" checked={b.mine} onChange={(e) => { set({ mine: e.target.checked }); clear(`bring.${i}.parentName`); clear(`bring.${i}.parentEmail`) }} className="mt-1 h-5 w-5 flex-none accent-primary-700" />
                          I&apos;m their parent or legal guardian
                        </label>
                        {!b.mine && (
                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <Field id={fieldId(`bring.${i}.parentName`)} label="Their parent's name" error={errFor(`bring.${i}.parentName`)}>
                              <input id={fieldId(`bring.${i}.parentName`)} value={b.parentName} onChange={(e) => set({ parentName: e.target.value })} maxLength={120} className={kit.input} {...aria(`bring.${i}.parentName`)} />
                            </Field>
                            <Field id={fieldId(`bring.${i}.parentEmail`)} label="Their parent's email" error={errFor(`bring.${i}.parentEmail`)}>
                              <input id={fieldId(`bring.${i}.parentEmail`)} type="email" value={b.parentEmail} onChange={(e) => set({ parentEmail: e.target.value })} maxLength={200} placeholder="name@example.com" className={kit.input} {...aria(`bring.${i}.parentEmail`)} />
                            </Field>
                          </div>
                        )}
                      </div>
                    )
                  })}
                  {errFor('bring') && <p id={`${fieldId('bring')}-err`} className="text-sm font-medium text-red-700"><NoBreak>{errFor('bring')}</NoBreak></p>}
                  {bring.length < MAX_BRING && (
                    <button type="button" id={fieldId('bring')} onClick={() => { setBring((l) => [...l, emptyBring()]); clear('bring') }} className={kit.secondary}>
                      <Plus className="h-4 w-4" aria-hidden /> <span>Add someone <NoBreak>under 18</NoBreak></span>
                    </button>
                  )}
                  <p className="text-sm text-gray-600">If you&apos;re their parent, we&apos;ll email you one link to confirm. Otherwise we email their parent. Everyone on one <NoBreak>sign-up</NoBreak> gets places together, or waits together.</p>
                </fieldset>
              )}
            </>
          ) : (
            <>
              <Field id={fieldId('parentName')} label="Your parent or guardian's name" error={errFor('parentName')}>
                <input id={fieldId('parentName')} name="parentName" required maxLength={120} className={kit.input} {...aria('parentName')} />
              </Field>
              <Field id={fieldId('parentEmail')} label="Your parent or guardian's email" error={errFor('parentEmail')}>
                <input id={fieldId('parentEmail')} name="parentEmail" type="email" required maxLength={200} placeholder="name@example.com" className={kit.input} {...aria('parentEmail')} />
              </Field>
              <Field id={fieldId('parentPhone')} label="Your parent or guardian's phone (optional)" hint="So we can reach them on the day." error={errFor('parentPhone')}>
                <input id={fieldId('parentPhone')} name="parentPhone" type="tel" maxLength={40} autoComplete="off" className={kit.input} {...aria('parentPhone')} />
              </Field>
              <div>
                <label className="flex min-h-[44px] items-start gap-2.5 text-base text-gray-800">
                  <input id={fieldId('parentKnows')} type="checkbox" name="parentKnows" className="mt-1 h-5 w-5 flex-none accent-primary-700" {...aria('parentKnows')} />
                  My parent or guardian knows I&apos;m signing up
                </label>
                {errFor('parentKnows') && <p id={`${fieldId('parentKnows')}-err`} className="mt-1 text-sm font-medium text-red-700"><NoBreak>{errFor('parentKnows')}</NoBreak></p>}
              </div>
            </>
          )}

          {event.priceNote && <p className="text-base text-gray-800"><NoBreak>{event.priceNote}</NoBreak></p>}

          {formError && (
            <p id="ev-form-error" tabIndex={-1} role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{formError}</p>
          )}
          <button type="submit" disabled={busy} className={kit.primaryBlock}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            {full ? 'Join the waiting list' : 'Sign up'}
          </button>
          <p className="text-sm text-gray-600">
            We use these details only for this event. <NoBreak>Under-18s</NoBreak> need a parent&apos;s OK before their place is confirmed.{' '}
            <a href="/privacy" className="font-semibold text-primary-700 underline">Privacy</a>
          </p>
        </>
      )}
    </form>
    </>
  )
}
