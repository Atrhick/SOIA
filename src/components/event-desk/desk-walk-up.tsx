'use client'

// "Add a walk-up guest" (SPEC P3-7). Adult: name, email optional. Under-18: name plus the parent's name, email and
// phone; saved as waiting for consent (the parent gets the confirm email once this syncs) and can't be checked in
// until the parent confirms. Offline, it waits in the queue and the screen says so. The same limits as the sync
// route, checked here first, so a queued walk-up can't be refused for its shape later.
import { useRef, useState } from 'react'
import type { DeskOp } from '@/lib/event-plans/types'
import { kit } from '@/components/ui/kit/styles'
import { cn } from '@/lib/utils'
import { NoBreak } from '@/components/ui/no-break'

type WalkUp = NonNullable<DeskOp['walkUp']>
type Field = 'firstName' | 'lastName' | 'email' | 'parentName' | 'parentEmail' | 'parentPhone'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function DeskWalkUp({
  online,
  minorsAllowed,
  checkInOpen = true,
  onAdd,
  onClose,
}: {
  online: boolean
  minorsAllowed: boolean
  /** QA N4: false before the event day, so "Check them in now" isn't offered. */
  checkInOpen?: boolean
  onAdd: (w: WalkUp, checkInNow: boolean) => Promise<void>
  onClose: () => void
}) {
  const [isMinor, setIsMinor] = useState(false)
  const [v, setV] = useState<Record<Field, string>>({ firstName: '', lastName: '', email: '', parentName: '', parentEmail: '', parentPhone: '' })
  const [checkInNow, setCheckInNow] = useState(true)
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({})
  const [busy, setBusy] = useState(false)
  const refs = useRef<Partial<Record<Field, HTMLInputElement | null>>>({})

  const set = (f: Field) => (e: React.ChangeEvent<HTMLInputElement>) => setV((s) => ({ ...s, [f]: e.target.value }))

  function check(): Partial<Record<Field, string>> {
    const e: Partial<Record<Field, string>> = {}
    const name = (s: string) => s.trim().length >= 1 && s.trim().length <= 60
    if (!name(v.firstName)) e.firstName = 'Add a first name (up to 60 characters).'
    if (!name(v.lastName)) e.lastName = 'Add a last name (up to 60 characters).'
    if (!isMinor && v.email.trim() && !EMAIL_RE.test(v.email.trim())) e.email = 'Check the email address, or leave it empty.'
    if (isMinor) {
      if (!v.parentName.trim() || v.parentName.trim().length > 120) e.parentName = 'Add the parent’s name.'
      if (!EMAIL_RE.test(v.parentEmail.trim())) e.parentEmail = 'Add the parent’s email: the consent link goes there.'
      if (v.parentPhone.trim().length > 40) e.parentPhone = 'Check the phone number.'
    }
    return e
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const errs = check()
    setErrors(errs)
    const order: Field[] = ['firstName', 'lastName', 'email', 'parentName', 'parentEmail', 'parentPhone']
    const first = order.find((f) => errs[f])
    if (first) {
      refs.current[first]?.focus()
      return
    }
    setBusy(true)
    const walkUp: WalkUp = isMinor
      ? {
          firstName: v.firstName.trim(),
          lastName: v.lastName.trim(),
          isMinor: true,
          parentName: v.parentName.trim(),
          parentEmail: v.parentEmail.trim(),
          parentPhone: v.parentPhone.trim() || null,
        }
      : { firstName: v.firstName.trim(), lastName: v.lastName.trim(), isMinor: false, email: v.email.trim() || null }
    await onAdd(walkUp, !isMinor && checkInOpen && checkInNow)
    setBusy(false)
  }

  const input = (f: Field, label: string, opts: { type?: string; autoComplete?: string; hint?: string } = {}) => (
    <div>
      <label htmlFor={`wu-${f}`} className={kit.label}>
        <NoBreak>{label}</NoBreak>
      </label>
      <input
        id={`wu-${f}`}
        ref={(el) => {
          refs.current[f] = el
        }}
        type={opts.type ?? 'text'}
        autoComplete={opts.autoComplete ?? 'off'}
        value={v[f]}
        onChange={set(f)}
        aria-invalid={errors[f] ? true : undefined}
        aria-describedby={errors[f] ? `wu-${f}-err` : opts.hint ? `wu-${f}-hint` : undefined}
        className={cn(kit.input, errors[f] && 'border-red-600')}
      />
      {opts.hint && !errors[f] && (
        <p id={`wu-${f}-hint`} className={kit.hint}>
          <NoBreak>{opts.hint}</NoBreak>
        </p>
      )}
      {errors[f] && (
        <p id={`wu-${f}-err`} className="mt-1 text-sm font-semibold text-red-700">
          <NoBreak>{errors[f]}</NoBreak>
        </p>
      )}
    </div>
  )

  return (
    <form onSubmit={submit} noValidate className={cn(kit.card, 'flex flex-col gap-4')} aria-labelledby="wu-title">
      <h2 id="wu-title" className="text-lg font-semibold text-gray-900">
        Add a <NoBreak>walk-up</NoBreak> guest
      </h2>
      <fieldset>
        <legend className={kit.label}>Are they 18 or older?</legend>
        <div className="flex flex-wrap gap-2">
          {[
            { value: false, label: 'Yes, 18 or older' },
            { value: true, label: 'No, under 18' },
          ].map((o) => (
            <label
              key={String(o.value)}
              className={cn(
                'flex min-h-[48px] cursor-pointer items-center gap-2 rounded-xl border-2 px-4 text-base font-semibold',
                isMinor === o.value ? 'border-primary-700 bg-primary-50 text-primary-800' : 'border-gray-200 text-gray-900'
              )}
            >
              <input type="radio" name="wu-age" className="h-5 w-5" checked={isMinor === o.value} onChange={() => setIsMinor(o.value)} disabled={o.value && !minorsAllowed} />
              <NoBreak>{o.label}</NoBreak>
            </label>
          ))}
        </div>
        {!minorsAllowed && <p className={kit.hint}><NoBreak>Under-18s</NoBreak> can be added once the plan has a safeguarding lead.</p>}
      </fieldset>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {input('firstName', 'First name', { autoComplete: 'off' })}
        {input('lastName', 'Last name', { autoComplete: 'off' })}
      </div>

      {isMinor ? (
        <>
          <p className="text-sm text-gray-700">
            We don&apos;t take an <NoBreak>under-18</NoBreak>&apos;s own email or phone. Their parent gets a link to confirm, and they can&apos;t be checked in until the parent
            does. The parent can confirm on their own phone here at the desk.
          </p>
          {input('parentName', 'Parent or guardian’s name')}
          {input('parentEmail', 'Parent or guardian’s email', { type: 'email', hint: 'The consent link goes here.' })}
          {input('parentPhone', 'Parent or guardian’s phone', { type: 'tel', hint: 'So we can reach them on the day.' })}
        </>
      ) : (
        <>
          {input('email', 'Email (optional)', { type: 'email' })}
          {checkInOpen && (
            <label className="flex min-h-[44px] items-center gap-3 text-base text-gray-900">
              <input type="checkbox" className="h-5 w-5" checked={checkInNow} onChange={(e) => setCheckInNow(e.target.checked)} />
              Check them in now
            </label>
          )}
        </>
      )}

      {!online && <p className="text-sm font-semibold text-amber-800">◆ You&apos;re offline. This <NoBreak>walk-up</NoBreak> waits on this phone and is added when you&apos;re back online.</p>}

      <div className="flex flex-wrap gap-3">
        <button type="submit" className={kit.primary} disabled={busy}>
          Add guest
        </button>
        <button type="button" className={kit.secondary} onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  )
}
