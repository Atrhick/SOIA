'use client'

import { useEffect, useId, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { kit } from '@/components/ui/kit/styles'
import { addPlanTask, updatePlanTask } from '@/lib/actions/event-plans'
import { dueFromOffset, offsetFromDue, offsetLabel } from '@/lib/event-plans/dates'
import type { PlanAdultDTO, PlanTaskDTO, PlanTeamDTO } from '@/lib/event-plans/types'
import { cn } from '@/lib/utils'
import { formatDay, useReturnFocus } from './task-row'
import { NoBreak } from '@/components/ui/no-break'

// ============================================
// "When": weeks or days before/after the event, or a date. Stored as an offset from the event day.
// ============================================

type WhenMode = 'weeks' | 'days' | 'date'

export type WhenState = { mode: WhenMode; amount: string; side: 'before' | 'after'; date: string }

export function whenFromOffset(eventDay: string, offset: number | null | undefined): WhenState {
  if (offset === null || offset === undefined) return { mode: 'weeks', amount: '', side: 'before', date: '' }
  const side = offset > 0 ? 'after' : 'before'
  const abs = Math.abs(offset)
  if (abs !== 0 && abs % 7 === 0) return { mode: 'weeks', amount: String(abs / 7), side, date: dueFromOffset(eventDay, offset) }
  return { mode: 'days', amount: String(abs), side, date: dueFromOffset(eventDay, offset) }
}

/** The offset the state stands for, or null when it isn't filled in yet. */
export function offsetOfWhen(eventDay: string, w: WhenState): number | null {
  if (w.mode === 'date') return /^\d{4}-\d{2}-\d{2}$/.test(w.date) ? offsetFromDue(eventDay, w.date) : null
  if (w.amount.trim() === '') return null
  const n = Number(w.amount)
  if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n)) return null
  const days = w.mode === 'weeks' ? n * 7 : n
  return w.side === 'before' ? -days : days
}

export function WhenInput({ eventDay, value, onChange, legend = 'When' }: { eventDay: string; value: WhenState; onChange: (w: WhenState) => void; legend?: string }) {
  const id = useId()
  const offset = offsetOfWhen(eventDay, value)
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1.5 text-sm font-semibold text-gray-900">{legend}</legend>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Set the date as">
        {(
          [
            ['weeks', 'Weeks from the event'],
            ['days', 'Days from the event'],
            ['date', 'A date'],
          ] as [WhenMode, string][]
        ).map(([m, label]) => (
          <label
            key={m}
            className={cn(
              'inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm',
              value.mode === m ? 'border-primary-700 bg-primary-50 font-semibold text-primary-800' : 'border-gray-300 bg-white text-gray-700'
            )}
          >
            <input
              type="radio"
              name={`${id}-mode`}
              checked={value.mode === m}
              onChange={() => {
                // Keep the same day when switching modes.
                const next = offset !== null ? whenFromOffset(eventDay, offset) : value
                if (m === 'date') onChange({ ...next, mode: 'date', date: offset !== null ? dueFromOffset(eventDay, offset) : value.date })
                else if (offset !== null) {
                  const abs = Math.abs(offset)
                  onChange({ ...next, mode: m, amount: m === 'weeks' ? (abs % 7 === 0 ? String(abs / 7) : '') : String(abs) })
                } else onChange({ ...value, mode: m })
              }}
              className="h-4 w-4"
            />
            <NoBreak>{label}</NoBreak>
          </label>
        ))}
      </div>
      {value.mode === 'date' ? (
        <div className="mt-2">
          <label htmlFor={`${id}-date`} className="mb-1 block text-sm font-semibold text-gray-700">
            Date
          </label>
          <input id={`${id}-date`} type="date" value={value.date} onChange={(e) => onChange({ ...value, date: e.target.value })} className={cn(kit.input, 'h-11 max-w-[220px] rounded-lg')} />
        </div>
      ) : (
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <div>
            <label htmlFor={`${id}-amount`} className="mb-1 block text-sm font-semibold text-gray-700">
              {value.mode === 'weeks' ? 'Weeks' : 'Days'}
            </label>
            <input
              id={`${id}-amount`}
              type="number"
              inputMode="numeric"
              min={0}
              max={value.mode === 'weeks' ? 104 : 730}
              value={value.amount}
              onChange={(e) => onChange({ ...value, amount: e.target.value })}
              className={cn(kit.input, 'h-11 w-24 rounded-lg')}
            />
          </div>
          <div>
            <label htmlFor={`${id}-side`} className="mb-1 block text-sm font-semibold text-gray-700">
              Before or after
            </label>
            <select id={`${id}-side`} value={value.side} onChange={(e) => onChange({ ...value, side: e.target.value as 'before' | 'after' })} className={cn(kit.input, 'h-11 w-auto rounded-lg')}>
              <option value="before">before the event</option>
              <option value="after">after the event</option>
            </select>
          </div>
        </div>
      )}
      <p className="mt-2 text-sm text-gray-700" aria-live="polite">
        <NoBreak>{offset === null ? 'Pick when it is due.' : `Due ${formatDay(dueFromOffset(eventDay, offset), true)} · ${offsetLabel(offset)}`}</NoBreak>
      </p>
    </fieldset>
  )
}

// ============================================
// The add/edit plan task dialog
// ============================================

export function PlanTaskForm({
  planId,
  teams,
  assignable,
  eventDay,
  task,
  defaultTeamId,
  open,
  onClose,
  returnFocusTo,
}: {
  planId: string
  teams: PlanTeamDTO[]
  assignable: PlanAdultDTO['assignable']
  eventDay: string
  task?: PlanTaskDTO
  defaultTeamId?: string
  open: boolean
  onClose: () => void
  /** Where focus goes on close when the button that opened the form is gone (e.g. "Edit task" in the closed task panel). */
  returnFocusTo?: () => HTMLElement | null
}) {
  const router = useRouter()
  const onCloseAutoFocus = useReturnFocus(open, returnFocusTo)
  const id = useId()
  const editable = teams.filter((t) => t.canEdit || t.id === task?.teamId)
  const teamChoices = editable.length > 0 ? editable : teams
  const initialTeam = task?.teamId ?? defaultTeamId ?? teamChoices[0]?.id ?? ''

  const [title, setTitle] = useState(task?.title ?? '')
  const [teamId, setTeamId] = useState(initialTeam)
  const [ownerId, setOwnerId] = useState(task?.owner?.id ?? '')
  const [when, setWhen] = useState<WhenState>(whenFromOffset(eventDay, task?.dueOffsetDays ?? null))
  const [description, setDescription] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  // Reset when the dialog opens for another task.
  useEffect(() => {
    if (!open) return
    setTitle(task?.title ?? '')
    setTeamId(task?.teamId ?? defaultTeamId ?? teamChoices[0]?.id ?? '')
    setOwnerId(task?.owner?.id ?? '')
    const offset = task ? task.dueOffsetDays ?? (task.dueDay ? offsetFromDue(eventDay, task.dueDay) : null) : null
    setWhen(whenFromOffset(eventDay, offset))
    setDescription('')
    setError(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, task?.id, defaultTeamId])

  const team = teams.find((t) => t.id === teamId) ?? null
  const adultsOnly = team?.adultsOnly ?? false
  const owner = assignable.find((p) => p.id === ownerId) ?? null
  const offset = offsetOfWhen(eventDay, when)

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    if (!title.trim()) return setError('Enter what the task is.')
    if (!teamId) return setError('Pick a team.')
    if (!ownerId) return setError('Pick one owner for the task.')
    if (owner?.isMinor && adultsOnly) return setError(`${team?.name ?? 'This team'} is adults only, so an under-18 can't own its tasks.`)
    if (offset === null) return setError('Pick when the task is due.')
    startTransition(async () => {
      const r = task
        ? await updatePlanTask({ taskId: task.id, title: title.trim(), assigneeId: ownerId, dueOffsetDays: offset, teamId })
        : await addPlanTask({ teamId, title: title.trim(), assigneeId: ownerId, dueOffsetDays: offset, description: description.trim() || undefined })
      if (!r.ok) return setError(r.error)
      onClose()
      router.refresh()
    })
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto" onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader className="pr-10 text-left">
          <DialogTitle className="text-lg font-semibold">{task ? 'Edit task' : 'Add task'}</DialogTitle>
          <DialogDescription className="text-sm text-gray-700">
            One owner per task. Dates count back from the event day, {formatDay(eventDay, true)}, so they move if the event date moves.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} data-plan={planId} className="flex min-w-0 flex-col gap-4">
          <div>
            <label htmlFor={`${id}-title`} className="mb-1.5 block text-sm font-semibold text-gray-900">
              Task
            </label>
            <input id={`${id}-title`} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} className={cn(kit.input, 'h-11 rounded-lg')} />
          </div>
          <div>
            <label htmlFor={`${id}-team`} className="mb-1.5 block text-sm font-semibold text-gray-900">
              Team
            </label>
            <select id={`${id}-team`} value={teamId} onChange={(e) => setTeamId(e.target.value)} className={cn(kit.input, 'h-11 rounded-lg')}>
              {teamChoices.length === 0 && <option value="">No teams yet</option>}
              {teamChoices.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                  {t.adultsOnly ? ' (adults only)' : ''}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={`${id}-owner`} className="mb-1.5 block text-sm font-semibold text-gray-900">
              Owner
            </label>
            <select id={`${id}-owner`} value={ownerId} onChange={(e) => setOwnerId(e.target.value)} className={cn(kit.input, 'h-11 rounded-lg')}>
              <option value="">Pick one person</option>
              {assignable.map((p) => (
                <option key={p.id} value={p.id} disabled={p.isMinor && adultsOnly}>
                  {p.name}
                  {p.isMinor ? (adultsOnly ? ' (under 18, not on adults-only teams)' : ' (under 18)') : ''}
                </option>
              ))}
            </select>
            {adultsOnly && <p className="mt-1 text-sm text-gray-700">This team is adults only, so <NoBreak>under-18s</NoBreak> can&apos;t own its tasks.</p>}
          </div>
          <WhenInput eventDay={eventDay} value={when} onChange={setWhen} />
          {!task && (
            <div>
              <label htmlFor={`${id}-desc`} className="mb-1.5 block text-sm font-semibold text-gray-900">
                Notes (optional)
              </label>
              <textarea id={`${id}-desc`} rows={3} value={description} maxLength={5000} onChange={(e) => setDescription(e.target.value)} className={cn(kit.textarea, 'rounded-lg')} />
            </div>
          )}
          {error && (
            <p role="alert" className="text-sm font-semibold text-red-700">
              <NoBreak>{error}</NoBreak>
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-3">
            <button type="button" onClick={onClose} disabled={pending} className={kit.secondary}>
              Cancel
            </button>
            <button type="submit" disabled={pending} className={kit.primary}>
              {pending ? 'Saving…' : task ? 'Save task' : 'Add task'}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
