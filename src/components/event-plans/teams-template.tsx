'use client'

import { useEffect, useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { kit } from '@/components/ui/kit/styles'
import { addTasksFromTemplate } from '@/lib/actions/event-plans'
import { dueFromOffset, offsetLabel } from '@/lib/event-plans/dates'
import { datedTemplatePicks } from '@/lib/event-plans/templates'
import { cn } from '@/lib/utils'
import { fmtDay } from './overview-format'
import { useReturnFocus } from './task-row'
import { NoBreak } from '@/components/ui/no-break'

export type TemplateSuggestion = { title: string; offset: number }

/**
 * "Add from template": the template tasks not yet on this team, with checkboxes. Ones still to come start
 * ticked; ones whose date has already gone ("Already past") start unticked, so nothing is created overdue by
 * accident. "Start past ones from today" ticks the past ones and has the server date them today (in the
 * plan's zone). They are added with dates counted back from the event day, owned by the team lead.
 */
export function TemplateTasksDialog({
  open,
  onClose,
  teamId,
  teamName,
  eventDay,
  todayKey,
  suggestions,
  onAdded,
}: {
  open: boolean
  onClose: () => void
  teamId: string
  teamName: string
  eventDay: string
  /** Today's day key in the plan's zone (from the server's header), to mark suggestions already past. */
  todayKey: string
  suggestions: TemplateSuggestion[]
  /** Called once the tasks are saved, before the dialog closes (the page uses it to place focus afterwards). */
  onAdded?: () => void
}) {
  const router = useRouter()
  const dated = useMemo(() => datedTemplatePicks(suggestions, eventDay, todayKey), [suggestions, eventDay, todayKey])
  const futureTitles = useMemo(() => dated.filter((s) => !s.past).map((s) => s.title), [dated])
  const pastTitles = useMemo(() => dated.filter((s) => s.past).map((s) => s.title), [dated])
  const [picked, setPicked] = useState<Set<string>>(() => new Set(futureTitles))
  const [startPast, setStartPast] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const onCloseAutoFocus = useReturnFocus(open)

  // Start every time with the ones still to come ticked and the past ones unticked.
  const key = futureTitles.join('|')
  useEffect(() => {
    if (open) {
      setPicked(new Set(key ? key.split('|') : []))
      setStartPast(false)
      setError(null)
    }
  }, [open, key])

  // Any change to the ticks clears the "Tick at least one task." (or a server) message.
  const toggleStartPast = (on: boolean) => {
    setError(null)
    setStartPast(on)
    setPicked((prev) => {
      const next = new Set(prev)
      for (const t of pastTitles) {
        if (on) next.add(t)
        else next.delete(t)
      }
      return next
    })
  }

  const toggle = (title: string) => {
    setError(null)
    setPicked((prev) => {
      const next = new Set(prev)
      if (next.has(title)) next.delete(title)
      else next.add(title)
      return next
    })
  }

  // "Tick all" ticks the past ones only when they are being started from today.
  const tickable = startPast ? dated.map((s) => s.title) : futureTitles
  const all = picked.size > 0 && tickable.every((t) => picked.has(t))
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (picked.size === 0) return setError('Tick at least one task.')
    setError(null)
    startTransition(async () => {
      const r = await addTasksFromTemplate({ teamId, titles: Array.from(picked), startPastFromToday: startPast })
      if (!r.ok) return setError(r.error)
      onAdded?.()
      onClose()
      router.refresh()
    })
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto" onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader className="pr-10 text-left">
          <DialogTitle className="text-[17px] font-semibold">Add from template</DialogTitle>
          <DialogDescription className="text-sm text-gray-700">
            Suggested tasks for {teamName} that the team doesn&apos;t have yet. Each one is given to the team lead, with its date counted
            back from the event day. You can change owners and dates afterwards.
          </DialogDescription>
        </DialogHeader>
        {suggestions.length === 0 ? (
          <p className="text-sm text-gray-700">This team already has every suggested task.</p>
        ) : (
          <form onSubmit={submit} className="flex min-w-0 flex-col gap-3">
            <fieldset className="min-w-0">
              <legend className="sr-only">Tasks to add</legend>
              <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm text-gray-700">
                  {picked.size} of {suggestions.length} ticked
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setError(null)
                    setPicked(all ? new Set() : new Set(tickable))
                  }}
                  className="inline-flex min-h-[44px] items-center text-sm font-medium text-primary-700 hover:underline"
                >
                  {all ? 'Untick all' : 'Tick all'}
                </button>
              </div>
              <ul className="flex flex-col divide-y divide-gray-100 rounded-lg border border-gray-200">
                {dated.map((s, i) => {
                  const id = `tpl-${teamId}-${i}`
                  const realDay = fmtDay(dueFromOffset(eventDay, s.offset))
                  return (
                    <li key={s.title}>
                      <label htmlFor={id} className="flex min-h-[44px] cursor-pointer items-start gap-3 px-3 py-2.5">
                        <input
                          id={id}
                          type="checkbox"
                          checked={picked.has(s.title)}
                          onChange={() => toggle(s.title)}
                          className="mt-0.5 h-5 w-5 flex-none"
                        />
                        <span className="min-w-0">
                          <span className="block break-words text-[15px] font-medium text-gray-900"><NoBreak>{s.title}</NoBreak></span>
                          <span className="block text-[13px] text-gray-600">
                            {offsetLabel(s.offset)} · {realDay}
                            {s.past && (
                              <>
                                {' · '}
                                <span className="font-semibold text-amber-700">Already past</span>
                                {picked.has(s.title) && (startPast ? <> · will be due today</> : <> · will be added overdue</>)}
                              </>
                            )}
                          </span>
                        </span>
                      </label>
                    </li>
                  )
                })}
              </ul>
              {pastTitles.length > 0 && (
                <label htmlFor={`tpl-${teamId}-start-past`} className="mt-2 flex min-h-[44px] cursor-pointer items-start gap-3 py-2">
                  <input
                    id={`tpl-${teamId}-start-past`}
                    type="checkbox"
                    checked={startPast}
                    onChange={(e) => toggleStartPast(e.target.checked)}
                    className="mt-0.5 h-5 w-5 flex-none"
                  />
                  <span className="min-w-0 text-sm text-gray-700">
                    <span className="block font-medium text-gray-900">Start past ones from today</span>
                    {pastTitles.length === 1 ? '1 suggested task' : `${pastTitles.length} suggested tasks`} would already be overdue.
                    Tick this to add {pastTitles.length === 1 ? 'it' : 'them'} due today instead.
                  </span>
                </label>
              )}
            </fieldset>
            {error && (
              <p role="alert" className="text-sm font-semibold text-red-700">
                <NoBreak>{error}</NoBreak>
              </p>
            )}
            <div className="flex flex-wrap gap-3">
              {/* Nothing ticked: the button is off and reads "Add tasks" (never "Add 0 tasks"). */}
              <button type="submit" disabled={pending || picked.size === 0} className={cn(kit.primary, 'h-11')}>
                {pending ? 'Adding…' : picked.size === 0 ? 'Add tasks' : picked.size === 1 ? 'Add 1 task' : `Add ${picked.size} tasks`}
              </button>
              <button type="button" onClick={onClose} className={cn(kit.secondary, 'h-11')}>
                Cancel
              </button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
