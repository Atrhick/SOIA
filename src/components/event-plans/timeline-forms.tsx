'use client'

import { useId, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { ConfirmDialog } from '@/components/tasks/confirm-dialog'
import { kit } from '@/components/ui/kit/styles'
import { addMilestone, changeEventDate, completeMilestone } from '@/lib/actions/event-plans'
import type { PlanMilestoneDTO, PlanTeamDTO } from '@/lib/event-plans/types'
import { cn } from '@/lib/utils'
import { offsetOfWhen, whenFromOffset, WhenInput, type WhenState } from './task-form'
import { formatDay } from './task-row'
import { NoBreak } from '@/components/ui/no-break'

/** "Event date moved? All dates follow." For admins and the event lead. */
export function ChangeEventDate({ planId, eventDay, canEdit }: { planId: string; eventDay: string; canEdit: boolean }) {
  const router = useRouter()
  const id = useId()
  const [open, setOpen] = useState(false)
  const [date, setDate] = useState(eventDay)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  return (
    <section aria-labelledby={`${id}-h`} className={cn(kit.card, 'min-w-0')}>
      <h2 id={`${id}-h`} className="text-base font-semibold text-gray-900">
        Event date moved? All dates follow.
      </h2>
      <p className="mt-1 text-sm text-gray-700">
        Each task is set as time before the event, like &quot;12 weeks before&quot;. Change the date and every open task and milestone moves with it. The run of show moves by the same number of
        days, with its times unchanged. Done tasks keep their dates, and owners get one message listing what moved.
      </p>
      {done && (
        <p role="status" className="mt-2 text-sm font-semibold text-[#15803D]">
          <NoBreak>{done}</NoBreak>
        </p>
      )}
      {canEdit &&
        (open ? (
          <form
            className="mt-3 flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault()
              setError(null)
              if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return setError('Pick the new event date.')
              if (date === eventDay) return setError('That is the date the event already has.')
              setConfirming(true)
            }}
          >
            <div>
              <label htmlFor={`${id}-date`} className="mb-1 block text-sm font-semibold text-gray-900">
                New event date
              </label>
              <input id={`${id}-date`} type="date" value={date} onChange={(e) => setDate(e.target.value)} className={cn(kit.input, 'h-11 w-auto rounded-lg')} />
            </div>
            <button type="submit" className={cn(kit.primary, 'h-11')}>
              Move the dates
            </button>
            <button type="button" onClick={() => setOpen(false)} className={cn(kit.secondary, 'h-11')}>
              Cancel
            </button>
            {error && !confirming && (
              <p role="alert" className="w-full text-sm font-semibold text-red-700">
                <NoBreak>{error}</NoBreak>
              </p>
            )}
          </form>
        ) : (
          <button
            type="button"
            onClick={() => {
              setDate(eventDay)
              setDone(null)
              setOpen(true)
            }}
            className={cn(kit.secondary, 'mt-3 h-11')}
          >
            Change event date
          </button>
        ))}
      <ConfirmDialog
        open={confirming}
        title={`Move the event to ${formatDay(date, true)}?`}
        description={`It is now ${formatDay(eventDay, true)}. Every open task and milestone moves with it and keeps its timing, like "12 weeks before". Done tasks and completed milestones keep their dates. The run of show moves by the same number of days, and its times stay the same. Each owner gets one message listing what moved.`}
        confirmLabel="Yes, move the dates"
        pending={pending}
        error={error}
        onCancel={() => {
          setConfirming(false)
          setError(null)
        }}
        onConfirm={() =>
          startTransition(async () => {
            const r = await changeEventDate({ planId, eventDay: date })
            if (!r.ok) return setError(r.error)
            setConfirming(false)
            setOpen(false)
            const ros = r.data?.runOfShow ?? 0
            setDone(
              `The event is now on ${formatDay(date, true)}. Open tasks and milestones have moved.` +
                (ros ? ` Run of show: ${ros} ${ros === 1 ? 'row' : 'rows'} moved with it, times unchanged.` : '')
            )
            router.refresh()
          })
        }
      />
    </section>
  )
}

/** Add a milestone (admins and the event lead). */
export function AddMilestoneForm({ planId, eventDay, teams }: { planId: string; eventDay: string; teams: PlanTeamDTO[] }) {
  const router = useRouter()
  const id = useId()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [teamId, setTeamId] = useState('')
  const [when, setWhen] = useState<WhenState>(whenFromOffset(eventDay, null))
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={cn(kit.secondary, 'h-11')}>
        Add milestone
      </button>
    )
  }

  return (
    <form
      className="flex w-full min-w-0 flex-col gap-3 rounded-lg border border-gray-200 bg-gray-50 p-3"
      onSubmit={(e) => {
        e.preventDefault()
        setError(null)
        const offset = offsetOfWhen(eventDay, when)
        if (!name.trim()) return setError('Name the milestone.')
        if (offset === null) return setError('Pick when the milestone is due.')
        startTransition(async () => {
          const r = await addMilestone({ planId, name: name.trim(), dueOffsetDays: offset, teamId: teamId || undefined })
          if (!r.ok) return setError(r.error)
          setName('')
          setTeamId('')
          setWhen(whenFromOffset(eventDay, null))
          setOpen(false)
          router.refresh()
        })
      }}
    >
      <div>
        <label htmlFor={`${id}-name`} className="mb-1.5 block text-sm font-semibold text-gray-900">
          Milestone
        </label>
        <input id={`${id}-name`} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} className={cn(kit.input, 'h-11 rounded-lg')} />
      </div>
      <div>
        <label htmlFor={`${id}-team`} className="mb-1.5 block text-sm font-semibold text-gray-900">
          Team
        </label>
        <select id={`${id}-team`} value={teamId} onChange={(e) => setTeamId(e.target.value)} className={cn(kit.input, 'h-11 rounded-lg')}>
          <option value="">The whole plan (event lead)</option>
          {teams.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </div>
      <WhenInput eventDay={eventDay} value={when} onChange={setWhen} />
      {error && (
        <p role="alert" className="text-sm font-semibold text-red-700">
          <NoBreak>{error}</NoBreak>
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <button type="submit" disabled={pending} className={cn(kit.primary, 'h-11')}>
          {pending ? 'Adding…' : 'Add milestone'}
        </button>
        <button type="button" disabled={pending} onClick={() => setOpen(false)} className={cn(kit.secondary, 'h-11')}>
          Cancel
        </button>
      </div>
    </form>
  )
}

/** Mark done / Not done yet (admins and the event lead). */
export function MilestoneDoneButton({ milestone }: { milestone: PlanMilestoneDTO }) {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  return (
    <div className="mt-2">
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            setError(null)
            const r = await completeMilestone({ milestoneId: milestone.id, done: !milestone.done })
            if (!r.ok) return setError(r.error)
            router.refresh()
          })
        }
        className="inline-flex min-h-[44px] items-center rounded-lg px-2 text-sm font-semibold text-primary-700 hover:bg-primary-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 disabled:opacity-60"
      >
        <NoBreak>{pending ? 'Saving…' : milestone.done ? 'Mark not done' : 'Mark done'}</NoBreak>
        <span className="sr-only">: {milestone.name}</span>
      </button>
      {error && (
        <p role="alert" className="text-sm text-red-700">
          <NoBreak>{error}</NoBreak>
        </p>
      )}
    </div>
  )
}
