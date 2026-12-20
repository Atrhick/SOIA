'use client'

import { useRef, useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ConfirmDialog } from '@/components/tasks/confirm-dialog'
import { kit } from '@/components/ui/kit/styles'
import { createCoachEvent, deleteCoachEvent, updateCoachEvent } from '@/lib/actions/coach-events'
import type { CoachEventInput } from '@/lib/event-plans/types'
import { cn } from '@/lib/utils'
import { NoBreak } from '@/components/ui/no-break'

export type CoachProgramOption = { id: string; name: string }

/**
 * A coach's own event as the form needs it. Dates are datetime-local values (eventStoredToInput): the wall clock in
 * the event's zone, which is how they are stored (eventInputToStored in dates.ts), so re-saving never moves them.
 */
export type CoachOwnEvent = {
  id: string
  name: string
  description: string | null
  location: string | null
  startDate: string // yyyy-mm-ddThh:mm
  endDate: string | null
  programId: string | null
  planId: string | null
  planArchived: boolean
  /** The event has started (wall clock in its zone): "Plan this event" is hidden, as the set-up page refuses. */
  past?: boolean
  /** The event's zone label ("PT"): its plan's zone, else the app default. */
  zoneLabel: string
  /** The zone comes from the event's plan. */
  hasPlanZone: boolean
}

const field = 'mt-1 block min-h-[44px] w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-base text-gray-900 focus:border-primary-700 focus:outline-none focus:ring-2 focus:ring-primary-200'
const label = 'block text-sm font-medium text-gray-700'

/** "New event" / "Edit" dialog on /coach/events (P3-14 Create). */
export function CoachEventFormDialog({
  open,
  onClose,
  programs,
  event,
  zoneLabel = 'CT',
}: {
  open: boolean
  onClose: () => void
  programs: CoachProgramOption[]
  event?: CoachOwnEvent | null
  /** For a new event (no plan yet): the app default zone's label. */
  zoneLabel?: string
}) {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const nameRef = useRef<HTMLInputElement>(null)
  const editing = !!event

  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setError(null)
    const f = new FormData(e.currentTarget)
    const value = (k: string) => String(f.get(k) ?? '').trim()
    const input: CoachEventInput = {
      name: value('name'),
      description: value('description') || null,
      location: value('location') || null,
      startDate: value('startDate'),
      endDate: value('endDate') || null,
      programId: value('programId') || null,
    }
    if (!input.name) {
      setError('Give the event a name.')
      nameRef.current?.focus()
      return
    }
    startTransition(async () => {
      const r = editing ? await updateCoachEvent({ eventId: event!.id, event: input }) : await createCoachEvent(input)
      if (!r.ok) {
        setError(r.error)
        return
      }
      onClose()
      router.refresh()
    })
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{editing ? 'Edit event' : 'New event'}</DialogTitle>
          <DialogDescription>
            <NoBreak>{editing
              ? 'Changes show straight away. If you move the day and the event has a plan, its open tasks and milestones move with it, and so does its run of show (same times, new day).'
              : 'An event for your own program. Once it is saved you can plan it with your team.'}</NoBreak>
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          <div>
            <label htmlFor="ce-name" className={label}>Event name</label>
            <input ref={nameRef} id="ce-name" name="name" required maxLength={120} defaultValue={event?.name ?? ''} className={field} />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="min-w-0">
              <label htmlFor="ce-start" className={label}>Starts</label>
              <input id="ce-start" name="startDate" type="datetime-local" required defaultValue={event?.startDate ?? ''} className={field} />
            </div>
            <div className="min-w-0">
              <label htmlFor="ce-end" className={label}>Ends (optional)</label>
              <input id="ce-end" name="endDate" type="datetime-local" defaultValue={event?.endDate ?? ''} className={field} />
            </div>
            <p className="text-sm text-gray-700 sm:col-span-2">
              <NoBreak>{event?.hasPlanZone
                ? `Times are ${event.zoneLabel}, the time zone set on this event's plan.`
                : `Times are ${event?.zoneLabel ?? zoneLabel} (Central Time).`}</NoBreak>
            </p>
          </div>
          <div>
            <label htmlFor="ce-place" className={label}>Place</label>
            <input id="ce-place" name="location" maxLength={200} defaultValue={event?.location ?? ''} className={field} placeholder="Venue and city, or Online" />
          </div>
          <div>
            <label htmlFor="ce-program" className={label}>For which program?</label>
            <select id="ce-program" name="programId" defaultValue={event?.programId ?? ''} className={field}>
              <option value="">Not for one program</option>
              {programs.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="ce-desc" className={label}>Description</label>
            <textarea id="ce-desc" name="description" rows={4} maxLength={2000} defaultValue={event?.description ?? ''} className={cn(field, 'min-h-[96px]')} />
          </div>
          {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"><NoBreak>{error}</NoBreak></div>}
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={pending} className={cn(kit.primary, 'h-11 text-sm')}>
              {pending ? 'Saving...' : editing ? 'Save changes' : 'Create event'}
            </button>
            <button type="button" disabled={pending} onClick={onClose} className={cn(kit.secondary, 'h-11 text-sm')}>Cancel</button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/**
 * The coach's own-event actions on a list row: "Plan this event" (no plan yet) or "Open plan", Edit, and
 * Delete (only while there is no plan). Rendered only when "Available to Coaches" is on.
 */
export function CoachEventActions({ event, programs }: { event: CoachOwnEvent; programs: CoachProgramOption[] }) {
  const router = useRouter()
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const small = 'h-11 text-sm'

  return (
    <div className="flex flex-wrap items-center gap-2 border-t pt-3">
      {event.planId ? (
        event.planArchived ? (
          <span className="text-sm text-gray-700">Its plan is archived. Ask an admin if you need it back.</span>
        ) : (
          <Link href={`/coach/plans/${event.planId}`} className={cn(kit.primary, small)}>
            Open plan<span className="sr-only"> for {event.name}</span>
          </Link>
        )
      ) : event.past ? null : (
        <Link href={`/coach/events/${event.id}/plan/new`} className={cn(kit.primary, small)}>
          Plan this event<span className="sr-only">: {event.name}</span>
        </Link>
      )}
      <button type="button" className={cn(kit.secondary, small)} onClick={() => setEditing(true)}>
        Edit<span className="sr-only"> {event.name}</span>
      </button>
      {!event.planId && (
        <button
          type="button"
          className={cn(kit.secondary, small)}
          onClick={() => {
            setError(null)
            setDeleting(true)
          }}
        >
          Delete<span className="sr-only"> {event.name}</span>
        </button>
      )}
      {editing && <CoachEventFormDialog open onClose={() => setEditing(false)} programs={programs} event={event} />}
      <ConfirmDialog
        open={deleting}
        title={`Delete ${event.name}?`}
        confirmLabel="Yes, delete the event"
        danger
        pending={pending}
        error={error}
        onCancel={() => setDeleting(false)}
        onConfirm={() =>
          startTransition(async () => {
            const r = await deleteCoachEvent(event.id)
            if (!r.ok) {
              setError(r.error)
              router.refresh()
              return
            }
            setDeleting(false)
            router.refresh()
          })
        }
      >
        <p className="text-[15px] text-gray-700">The event and its RSVPs are removed. This can&apos;t be undone.</p>
      </ConfirmDialog>
    </div>
  )
}

/** The "New event" button and its dialog. */
export function NewCoachEventButton({ programs, zoneLabel }: { programs: CoachProgramOption[]; zoneLabel?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className={cn(kit.primary, 'h-11 text-sm')} onClick={() => setOpen(true)}>
        New event
      </button>
      {open && <CoachEventFormDialog open onClose={() => setOpen(false)} programs={programs} zoneLabel={zoneLabel} />}
    </>
  )
}
