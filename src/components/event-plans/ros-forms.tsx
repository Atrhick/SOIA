'use client'

import { useEffect, useId, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { kit } from '@/components/ui/kit/styles'
import { addRosItem, addWhatIf, setFirstAidContact, updateRosItem, updateWhatIf } from '@/lib/actions/event-plan-run-of-show'
import { dueFromOffset } from '@/lib/event-plans/dates'
import { AUDIENCES, AUDIENCE_LABEL, TIME_RE, type RosAudience } from '@/lib/event-plans/run-of-show'
import type { RosRowDTO, RosWhatIfDTO } from '@/lib/event-plans/ros-server'
import { cn } from '@/lib/utils'
import { fmtDay } from './overview-format'
import { useReturnFocus } from './task-row'
import { NoBreak } from '@/components/ui/no-break'

const label = 'mb-1 block text-sm font-semibold text-gray-900'
const input = cn(kit.input, 'h-11 rounded-lg')
const area = cn(kit.textarea, 'rounded-lg')

type Adult = { id: string; name: string }

/** An error, tied to the field it is about (null = the whole form). */
type FieldError<F extends string> = { field: F | null; msg: string } | null

/**
 * Field errors: the first invalid field gets focus, aria-invalid, and its message (aria-describedby) right
 * under it. Field ids are `${id}-${field}`; message ids `${id}-${field}-err`. Also used by the Budget forms.
 */
export function useFieldErrors<F extends string>(id: string) {
  const [err, setErr] = useState<FieldError<F>>(null)
  useEffect(() => {
    if (err?.field) document.getElementById(`${id}-${err.field}`)?.focus()
  }, [err, id])
  const errId = (f: F) => `${id}-${f}-err`
  return {
    err,
    setErr,
    fail: (field: F | null, msg: string) => setErr({ field, msg }),
    /** Props for the field itself. */
    field: (f: F, hint?: string) => {
      const bad = err?.field === f
      const describedBy = [hint, bad ? errId(f) : null].filter(Boolean).join(' ')
      return { id: `${id}-${f}`, 'aria-invalid': bad || undefined, 'aria-describedby': describedBy || undefined }
    },
    /** The message under a field (nothing when it is fine). */
    message: (f: F) =>
      err?.field === f ? (
        <p id={errId(f)} className="mt-1 text-sm font-semibold text-red-700">
          <NoBreak>{err.msg}</NoBreak>
        </p>
      ) : null,
    /** A form-wide error (not tied to one field). */
    general: () =>
      err && !err.field ? (
        <p role="alert" className="text-sm font-semibold text-red-700">
          <NoBreak>{err.msg}</NoBreak>
        </p>
      ) : null,
  }
}

export const bad = 'border-red-600 focus:border-red-600'

type RowField = 'day' | 'start' | 'minutes' | 'title' | 'place' | 'owner' | 'support' | 'notes'

/** Which field a server error is about (null = the whole form). */
function rowFieldFor(msg: string): RowField | null {
  if (/24-hour|start/i.test(msg)) return 'start'
  if (/minutes|hours/i.test(msg)) return 'minutes'
  if (/what happens/i.test(msg)) return 'title'
  if (/pick a day/i.test(msg)) return 'day'
  if (/on point|owner|adult who is on this plan/i.test(msg)) return 'owner'
  return null
}

type WhatIfField = 'situation' | 'response' | 'decider'

function whatIfFieldFor(msg: string): WhatIfField | null {
  if (/situation/i.test(msg)) return 'situation'
  if (/what we do/i.test(msg)) return 'response'
  if (/decides|adult who is on this plan|pick an adult/i.test(msg)) return 'decider'
  return null
}

/** Add or edit one schedule row. */
export function RosRowForm({
  planId,
  eventDay,
  adults,
  locked,
  row,
  open,
  onClose,
  returnFocusTo,
}: {
  planId: string
  eventDay: string
  adults: Adult[]
  locked: boolean
  row?: RosRowDTO
  open: boolean
  onClose: () => void
  /** Where focus goes on close if the button that opened the dialog is gone (Esc, Cancel and Save alike). */
  returnFocusTo?: () => HTMLElement | null
}) {
  const router = useRouter()
  const id = useId()
  const [day, setDay] = useState(row?.day ?? eventDay)
  const [start, setStart] = useState(row?.startTime ?? '')
  const [minutes, setMinutes] = useState(String(row?.minutes ?? 30))
  const [title, setTitle] = useState(row?.title ?? '')
  const [place, setPlace] = useState(row?.place ?? '')
  const [ownerId, setOwnerId] = useState(row?.owner?.id ?? '')
  const [support, setSupport] = useState(row?.support ?? '')
  const [notes, setNotes] = useState(row?.notes ?? '')
  const [audiences, setAudiences] = useState<RosAudience[]>((row?.audiences ?? []).filter((a): a is RosAudience => (AUDIENCES as readonly string[]).includes(a)))
  const f = useFieldErrors<RowField>(id)
  const [pending, startTransition] = useTransition()
  const onCloseAutoFocus = useReturnFocus(open, returnFocusTo)

  const days = [-2, -1, 0, 1].map((n) => dueFromOffset(eventDay, n))
  if (!days.includes(day)) days.push(day)

  function submit(e: React.FormEvent) {
    e.preventDefault()
    f.setErr(null)
    const s = start.trim()
    if (!TIME_RE.test(s)) return f.fail('start', 'Write the start as 24-hour time, like 08:00 or 17:30.')
    const mins = Number(minutes)
    if (!Number.isInteger(mins) || mins < 5 || mins > 720) return f.fail('minutes', 'Write the length in minutes, from 5 to 720.')
    if (!title.trim()) return f.fail('title', 'Say what happens.')
    if (locked && !ownerId) return f.fail('owner', 'The run of show is locked, so every row needs someone on point.')
    const fields = {
      day,
      startTime: s,
      minutes: mins,
      title: title.trim(),
      place: place.trim() || null,
      ownerId: ownerId || null,
      support: support.trim() || null,
      notes: notes.trim() || null,
      audiences,
    }
    startTransition(async () => {
      const r = row ? await updateRosItem({ itemId: row.id, ...fields }) : await addRosItem({ planId, ...fields })
      if (!r.ok) return f.fail(rowFieldFor(r.error), r.error)
      router.refresh()
      onClose()
    })
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto" onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader className="pr-10 text-left">
          <DialogTitle className="text-lg font-semibold">{row ? 'Edit row' : 'Add a row'}</DialogTitle>
          <DialogDescription className="text-sm text-gray-700">
            Times are <NoBreak>24-hour</NoBreak>, in the plan&apos;s time zone. One adult is on point for each row.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor={`${id}-day`} className={label}>
                Day
              </label>
              <select {...f.field('day')} value={day} onChange={(e) => setDay(e.target.value)} className={cn(input, f.err?.field === 'day' && bad)}>
                {days.map((d) => (
                  <option key={d} value={d}>
                    {fmtDay(d)}
                    {d === eventDay ? ' (event day)' : ''}
                  </option>
                ))}
              </select>
              <NoBreak>{f.message('day')}</NoBreak>
            </div>
            <div>
              <label htmlFor={`${id}-start`} className={label}>
                Starts
              </label>
              <input
                {...f.field('start', `${id}-start-hint`)}
                value={start}
                onChange={(e) => setStart(e.target.value)}
                placeholder="08:00"
                inputMode="numeric"
                autoComplete="off"
                className={cn(input, f.err?.field === 'start' && bad)}
              />
              <p id={`${id}-start-hint`} className="mt-1 text-xs text-gray-600">
                <NoBreak>24-hour</NoBreak>, like 17:30
              </p>
              <NoBreak>{f.message('start')}</NoBreak>
            </div>
            <div>
              <label htmlFor={`${id}-minutes`} className={label}>
                Length (minutes)
              </label>
              <input
                {...f.field('minutes')}
                type="number"
                min={5}
                max={720}
                step={5}
                value={minutes}
                onChange={(e) => setMinutes(e.target.value)}
                className={cn(input, f.err?.field === 'minutes' && bad)}
              />
              <NoBreak>{f.message('minutes')}</NoBreak>
            </div>
          </div>
          <div>
            <label htmlFor={`${id}-title`} className={label}>
              What happens
            </label>
            <input {...f.field('title')} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} className={cn(input, f.err?.field === 'title' && bad)} />
            <NoBreak>{f.message('title')}</NoBreak>
          </div>
          <div>
            <label htmlFor={`${id}-place`} className={label}>
              Where
            </label>
            <input {...f.field('place')} value={place} onChange={(e) => setPlace(e.target.value)} maxLength={120} className={input} />
            <NoBreak>{f.message('place')}</NoBreak>
          </div>
          <div>
            <label htmlFor={`${id}-owner`} className={label}>
              On point
            </label>
            <select {...f.field('owner')} value={ownerId} onChange={(e) => setOwnerId(e.target.value)} className={cn(input, f.err?.field === 'owner' && bad)}>
              <option value="">{locked ? 'Pick someone' : 'Not assigned (allowed in a draft)'}</option>
              {adults.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
            <NoBreak>{f.message('owner')}</NoBreak>
          </div>
          <div>
            <label htmlFor={`${id}-support`} className={label}>
              Support
            </label>
            <input
              {...f.field('support', `${id}-support-hint`)}
              value={support}
              onChange={(e) => setSupport(e.target.value)}
              maxLength={400}
              className={input}
            />
            <p id={`${id}-support-hint`} className="mt-1 text-xs text-gray-600">
              Names or groups. <NoBreak>Under-18s</NoBreak> by first name only, with their adult, like &quot;Mia (with Chris)&quot;.
            </p>
            <NoBreak>{f.message('support')}</NoBreak>
          </div>
          <div>
            <label htmlFor={`${id}-notes`} className={label}>
              Notes
            </label>
            <textarea {...f.field('notes')} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} rows={3} className={area} />
            <NoBreak>{f.message('notes')}</NoBreak>
          </div>
          <fieldset>
            <legend className={label}>Also print this row for</legend>
            <div className="flex flex-wrap gap-4">
              {AUDIENCES.map((a) => (
                <label key={a} className="flex min-h-[44px] items-center gap-2 text-sm text-gray-900">
                  <input
                    type="checkbox"
                    className="h-5 w-5"
                    checked={audiences.includes(a)}
                    onChange={(e) => setAudiences((cur) => (e.target.checked ? [...cur, a] : cur.filter((x) => x !== a)))}
                  />
                  {AUDIENCE_LABEL[a]}
                </label>
              ))}
            </div>
          </fieldset>
          {f.general()}
          <div className="flex flex-wrap justify-end gap-3">
            <button type="button" onClick={onClose} disabled={pending} className={cn(kit.secondary, 'h-11')}>
              Cancel
            </button>
            <button type="submit" disabled={pending} className={cn(kit.primary, 'h-11')}>
              {pending ? 'Saving…' : row ? 'Save row' : 'Add row'}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Add or edit one "If something goes wrong" row. */
export function WhatIfForm({
  planId,
  adults,
  whatIf,
  open,
  onClose,
  returnFocusTo,
}: {
  planId: string
  adults: Adult[]
  whatIf?: RosWhatIfDTO
  open: boolean
  onClose: () => void
  /** Where focus goes on close if the button that opened the dialog is gone. */
  returnFocusTo?: () => HTMLElement | null
}) {
  const router = useRouter()
  const id = useId()
  const [situation, setSituation] = useState(whatIf?.situation ?? '')
  const [response, setResponse] = useState(whatIf?.response ?? '')
  const [deciderId, setDeciderId] = useState(whatIf?.decider.id ?? '')
  const f = useFieldErrors<WhatIfField>(id)
  const [pending, startTransition] = useTransition()
  const onCloseAutoFocus = useReturnFocus(open, returnFocusTo)

  function submit(e: React.FormEvent) {
    e.preventDefault()
    f.setErr(null)
    if (!situation.trim()) return f.fail('situation', 'Say what might go wrong.')
    if (!response.trim()) return f.fail('response', 'Say what we do.')
    if (!deciderId) return f.fail('decider', 'Pick the adult who decides.')
    const fields = { situation: situation.trim(), response: response.trim(), deciderId }
    startTransition(async () => {
      const r = whatIf ? await updateWhatIf({ whatIfId: whatIf.id, ...fields }) : await addWhatIf({ planId, ...fields })
      if (!r.ok) return f.fail(whatIfFieldFor(r.error), r.error)
      router.refresh()
      onClose()
    })
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto" onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader className="pr-10 text-left">
          <DialogTitle className="text-lg font-semibold"><NoBreak>{whatIf ? 'Edit' : 'Add'}</NoBreak>: if something goes wrong</DialogTitle>
          <DialogDescription className="text-sm text-gray-700">Each one has one named adult who decides.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          <div>
            <label htmlFor={`${id}-situation`} className={label}>
              If
            </label>
            <input
              {...f.field('situation')}
              value={situation}
              onChange={(e) => setSituation(e.target.value)}
              maxLength={200}
              className={cn(input, f.err?.field === 'situation' && bad)}
            />
            <NoBreak>{f.message('situation')}</NoBreak>
          </div>
          <div>
            <label htmlFor={`${id}-response`} className={label}>
              Do this
            </label>
            <textarea
              {...f.field('response')}
              value={response}
              onChange={(e) => setResponse(e.target.value)}
              maxLength={1000}
              rows={3}
              className={cn(area, f.err?.field === 'response' && bad)}
            />
            <NoBreak>{f.message('response')}</NoBreak>
          </div>
          <div>
            <label htmlFor={`${id}-decider`} className={label}>
              Who decides
            </label>
            <select {...f.field('decider')} value={deciderId} onChange={(e) => setDeciderId(e.target.value)} className={cn(input, f.err?.field === 'decider' && bad)}>
              <option value="">Pick an adult on the plan</option>
              {adults.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
            <NoBreak>{f.message('decider')}</NoBreak>
          </div>
          {f.general()}
          <div className="flex flex-wrap justify-end gap-3">
            <button type="button" onClick={onClose} disabled={pending} className={cn(kit.secondary, 'h-11')}>
              Cancel
            </button>
            <button type="submit" disabled={pending} className={cn(kit.primary, 'h-11')}>
              {pending ? 'Saving…' : 'Save'}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

type FirstAidField = 'name' | 'phone'

/**
 * The plan's first aid contact (admin and event lead only): a name and an optional phone. Shown in "Contacts on
 * the day"; the phone is printed on the adults' copy.
 */
export function FirstAidForm({
  planId,
  name: initialName,
  phone: initialPhone,
  onDone,
}: {
  planId: string
  name: string | null
  phone: string | null
  onDone: () => void
}) {
  const router = useRouter()
  const id = useId()
  const [name, setName] = useState(initialName ?? '')
  const [phone, setPhone] = useState(initialPhone ?? '')
  const f = useFieldErrors<FirstAidField>(id)
  const [pending, startTransition] = useTransition()

  useEffect(() => {
    document.getElementById(`${id}-name`)?.focus()
  }, [id])

  function submit(e: React.FormEvent) {
    e.preventDefault()
    f.setErr(null)
    const n = name.trim()
    const p = phone.trim()
    if (n.length > 120) return f.fail('name', 'Keep the name under 120 characters.')
    if (p.length > 40) return f.fail('phone', 'Keep the phone number under 40 characters.')
    if (p && !/\d/.test(p)) return f.fail('phone', 'Write the phone number with its digits, like (702) 555-0142.')
    if (p && !n) return f.fail('name', 'Add the first aider’s name too.')
    startTransition(async () => {
      const r = await setFirstAidContact({ planId, name: n || null, phone: p || null })
      if (!r.ok) return f.fail(/phone/i.test(r.error) ? 'phone' : /name|characters/i.test(r.error) ? 'name' : null, r.error)
      router.refresh()
      onDone()
    })
  }

  return (
    <form
      onSubmit={submit}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !pending) {
          e.preventDefault()
          onDone()
        }
      }}
      noValidate
      aria-label="First aid contact"
      className="flex flex-col gap-3 rounded-lg border border-gray-200 bg-gray-50 p-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="min-w-0">
          <label htmlFor={`${id}-name`} className={label}>
            First aider
          </label>
          <input
            {...f.field('name')}
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={120}
            autoComplete="off"
            className={cn(input, f.err?.field === 'name' && bad)}
          />
          <NoBreak>{f.message('name')}</NoBreak>
        </div>
        <div className="min-w-0">
          <label htmlFor={`${id}-phone`} className={label}>
            Phone (optional)
          </label>
          <input
            {...f.field('phone', `${id}-phone-hint`)}
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            maxLength={40}
            autoComplete="off"
            className={cn(input, f.err?.field === 'phone' && bad)}
          />
          <p id={`${id}-phone-hint`} className="mt-1 text-xs text-gray-600">
            Printed on the adults&apos; copy only.
          </p>
          <NoBreak>{f.message('phone')}</NoBreak>
        </div>
      </div>
      <p className="text-xs text-gray-600">Leave both empty to remove the first aid contact.</p>
      {f.general()}
      <div className="flex flex-wrap justify-end gap-3">
        <button type="button" onClick={onDone} disabled={pending} className={cn(kit.secondary, 'h-11')}>
          Cancel
        </button>
        <button type="submit" disabled={pending} className={cn(kit.primary, 'h-11')}>
          {pending ? 'Saving…' : 'Save'}
        </button>
      </div>
    </form>
  )
}
