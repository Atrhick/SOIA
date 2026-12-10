'use client'

import { useEffect, useId, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { kit } from '@/components/ui/kit/styles'
import { setTeamStatus } from '@/lib/actions/event-plans'
import { STATUS_META } from '@/lib/event-plans/status'
import type { CheckInDTO, PlanTeamDTO, TeamStatusValue } from '@/lib/event-plans/types'
import { cn } from '@/lib/utils'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { formatDay, formatTime, useReturnFocus } from './task-row'
import { NoBreak } from '@/components/ui/no-break'

const STATUSES: TeamStatusValue[] = ['ON_TRACK', 'AT_RISK', 'BEHIND']

export const SUGGEST_REASON: Record<TeamStatusValue, string> = {
  ON_TRACK: 'nothing is overdue',
  AT_RISK: 'a task is overdue',
  BEHIND: 'a milestone is overdue',
}

export function checkInLine(checkIn: CheckInDTO): string {
  const where = checkIn.link ? (/zoom\./i.test(checkIn.link) ? ' on Zoom' : ' online') : ''
  return `Check-in ${formatDay(checkIn.nextOn)}, ${formatTime(checkIn.time)}${where}`
}

/**
 * The team header's check-in block: the status (or "Not set yet"), the app's suggestion and when the
 * check-in is. Leads, the event lead and admins also get "Update for the check-in", which opens the form
 * in a dialog so the three text boxes don't fill the header (QA M3).
 */
export function TeamStatusSummary({ team, checkIn }: { team: PlanTeamDTO; checkIn: CheckInDTO }) {
  const [open, setOpen] = useState(false)
  const [savedNote, setSavedNote] = useState(false)
  const onCloseAutoFocus = useReturnFocus(open)
  const update = checkIn.updates.find((u) => u.teamId === team.id) ?? null
  const hasUpdate = Boolean(update && (update.done || update.next || update.needsHelp))
  const suggested = STATUS_META[team.suggested]
  useEffect(() => setSavedNote(false), [team.id])
  return (
    <div className="min-w-0 text-sm text-gray-700">
      <p className="font-semibold text-gray-900">Status for the <NoBreak>check-in</NoBreak></p>
      <p className="mt-1">
        {team.status ? (
          <span className="font-semibold text-gray-900">
            <span aria-hidden><NoBreak>{STATUS_META[team.status].shape}</NoBreak>&nbsp;</span>
            <NoBreak>{STATUS_META[team.status].word}</NoBreak>
          </span>
        ) : (
          'Not set yet'
        )}
        {' · '}Suggested:{' '}
        <span className="whitespace-nowrap">
          <span aria-hidden>{suggested.shape}&nbsp;</span>
          <NoBreak>{suggested.word}</NoBreak>,
        </span>{' '}
        {SUGGEST_REASON[team.suggested]}
      </p>
      <p className="mt-0.5"><NoBreak>{checkInLine(checkIn)}</NoBreak></p>
      {team.canEdit && (
        <>
          <p className="mt-0.5">{hasUpdate ? "This week's update is in." : "This week's update isn't in yet."}</p>
          <button
            type="button"
            onClick={() => {
              setSavedNote(false)
              setOpen(true)
            }}
            className={cn(kit.secondary, 'mt-2 h-11')}
          >
            <span>Update for the <NoBreak>check-in</NoBreak></span>
          </button>
          {savedNote && (
            <p role="status" className="mt-2 font-semibold text-[#15803D]">
              Status saved for the <NoBreak>check-in</NoBreak>.
            </p>
          )}
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto" onCloseAutoFocus={onCloseAutoFocus}>
              <DialogHeader className="pr-10 text-left">
                <DialogTitle className="text-lg font-semibold">Update for the <NoBreak>check-in</NoBreak> · {team.name}</DialogTitle>
                <DialogDescription className="text-sm text-gray-700">Your update shows on the <NoBreak>Check-in</NoBreak> page too.</DialogDescription>
              </DialogHeader>
              <TeamStatusForm
                team={team}
                checkIn={checkIn}
                onCancel={() => setOpen(false)}
                onSaved={() => {
                  setOpen(false)
                  setSavedNote(true)
                }}
              />
            </DialogContent>
          </Dialog>
        </>
      )}
    </div>
  )
}

/** "Set status for the check-in": three choices, the app's suggestion and a short note. Leads, the event lead and admins only. */
export function TeamStatusForm({
  team,
  checkIn,
  onSaved,
  onCancel,
}: {
  team: PlanTeamDTO
  checkIn: CheckInDTO
  onSaved?: () => void
  onCancel?: () => void
}) {
  const router = useRouter()
  const id = useId()
  const [status, setStatus] = useState<TeamStatusValue>(team.status ?? team.suggested)
  // This week's update (shared with the Check-in page). setTeamStatus saves all three, so send them all back.
  const update = checkIn.updates.find((u) => u.teamId === team.id) ?? null
  const [doneText, setDoneText] = useState(update?.done ?? '')
  const [nextText, setNextText] = useState(update?.next ?? '')
  const [helpText, setHelpText] = useState(update?.needsHelp ?? '')
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [pending, startTransition] = useTransition()

  useEffect(() => {
    setStatus(team.status ?? team.suggested)
    setDoneText(update?.done ?? '')
    setNextText(update?.next ?? '')
    setHelpText(update?.needsHelp ?? '')
    setError(null)
    setSaved(false)
  }, [team.id, team.status, team.suggested, update?.done, update?.next, update?.needsHelp])

  const suggested = STATUS_META[team.suggested]
  return (
    <form
      className="flex min-w-0 flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        setError(null)
        setSaved(false)
        startTransition(async () => {
          const r = await setTeamStatus({ teamId: team.id, status, done: doneText.trim() || null, next: nextText.trim() || null, needsHelp: helpText.trim() || null })
          if (!r.ok) return setError(r.error)
          setSaved(true)
          router.refresh()
          onSaved?.()
        })
      }}
    >
      <label htmlFor={`${id}-status`} className="text-sm font-semibold text-gray-900">
        Set status for the <NoBreak>check-in</NoBreak>
      </label>
      <select
        id={`${id}-status`}
        value={status}
        onChange={(e) => setStatus(e.target.value as TeamStatusValue)}
        className={cn(kit.input, 'h-11 rounded-lg font-semibold sm:max-w-[240px] sm:text-sm', STATUS_META[status].className)}
      >
        {STATUSES.map((s) => (
          <option key={s} value={s}>
            {STATUS_META[s].shape} {STATUS_META[s].word}
          </option>
        ))}
      </select>
      <p className="text-sm text-gray-700">
        Suggested:{' '}
        <span className="whitespace-nowrap">
          <span aria-hidden>{suggested.shape}&nbsp;</span>
          <NoBreak>{suggested.word}</NoBreak>,
        </span>{' '}
        {SUGGEST_REASON[team.suggested]}
      </p>
      <p className="text-sm text-gray-700"><NoBreak>{checkInLine(checkIn)}</NoBreak></p>
      {(
        [
          ['done', "What's done", doneText, setDoneText],
          ['next', "What's next", nextText, setNextText],
          ['help', 'Needs help with', helpText, setHelpText],
        ] as [string, string, string, (v: string) => void][]
      ).map(([key, label, value, set]) => (
        <div key={key}>
          <label htmlFor={`${id}-${key}`} className="mb-1 block text-sm font-semibold text-gray-900">
            <NoBreak>{label}</NoBreak>
          </label>
          <textarea
            id={`${id}-${key}`}
            rows={2}
            maxLength={1000}
            value={value}
            onChange={(e) => set(e.target.value)}
            className={cn(kit.textarea, 'rounded-lg')}
          />
        </div>
      ))}
      {error && (
        <p role="alert" className="text-sm font-semibold text-red-700">
          <NoBreak>{error}</NoBreak>
        </p>
      )}
      {saved && !error && (
        <p role="status" className="text-sm font-semibold text-[#15803D]">
          Status saved for the <NoBreak>check-in</NoBreak>.
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <button type="submit" disabled={pending} className={cn(kit.primary, 'h-11')}>
          <NoBreak>{pending ? 'Saving…' : 'Save status'}</NoBreak>
        </button>
        {onCancel && (
          <button type="button" disabled={pending} onClick={onCancel} className={cn(kit.secondary, 'h-11')}>
            Cancel
          </button>
        )}
      </div>
    </form>
  )
}
