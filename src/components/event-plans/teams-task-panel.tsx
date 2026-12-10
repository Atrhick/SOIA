'use client'

import { useId, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { kit } from '@/components/ui/kit/styles'
import { setTaskBlocker } from '@/lib/actions/event-plans'
import { offsetLabel } from '@/lib/event-plans/dates'
import type { PlanAdultDTO, PlanTaskDTO } from '@/lib/event-plans/types'
import { cn } from '@/lib/utils'
import { formatDay, isWaitingTask, lateText, TaskStatusControl, useReturnFocus, waitingLine } from './task-row'
import { PlanTaskComments } from './teams-task-comments'
import { headerZone } from './overview-format'
import { NoBreak } from '@/components/ui/no-break'

/** The open task (?task=<id>): owner, due, status, waiting on, blocks, comments (plan-aware: getPlanTaskComments / addPlanTaskComment). */
export function PlanTaskPanel({
  task,
  plan,
  todayKey,
  onClose,
  onEdit,
  returnFocusTo,
}: {
  task: PlanTaskDTO | null
  plan: PlanAdultDTO
  todayKey: string
  onClose: () => void
  onEdit: (task: PlanTaskDTO) => void
  /** The button that opened the task, kept by the page (the panel may open from the URL). */
  returnFocusTo?: () => HTMLElement | null
}) {
  const onCloseAutoFocus = useReturnFocus(task !== null, returnFocusTo)
  return (
    <Dialog open={task !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto" onCloseAutoFocus={onCloseAutoFocus}>
        {task && <PanelBody key={task.id} task={task} plan={plan} todayKey={todayKey} onEdit={onEdit} />}
      </DialogContent>
    </Dialog>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-gray-600"><NoBreak>{label}</NoBreak></dt>
      <dd className="min-w-0 break-words text-gray-900">{children}</dd>
    </>
  )
}

function PanelBody({ task, plan, todayKey, onEdit }: { task: PlanTaskDTO; plan: PlanAdultDTO; todayKey: string; onEdit: (task: PlanTaskDTO) => void }) {
  const waiting = waitingLine(task)
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <DialogHeader className="pr-10 text-left">
        <p className="text-[13px] font-semibold text-gray-600">{task.teamName ?? 'No team'} · task</p>
        <DialogTitle className="break-words text-[17px] font-semibold"><NoBreak>{task.title}</NoBreak></DialogTitle>
        <DialogDescription className="sr-only">Details, status and comments for this task.</DialogDescription>
      </DialogHeader>

      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
        <Row label="Owner">
          {task.owner?.name ?? 'Not assigned'}
          <span className="block text-[13px] text-gray-600">One owner per task. To share the work, add a second task or hand this one off.</span>
        </Row>
        <Row label="Due">
          {task.dueOffsetDays !== null ? `${offsetLabel(task.dueOffsetDays)} · ` : ''}
          {formatDay(task.dueDay)}
          {task.overdue && task.dueDay && (
            <span className="block font-semibold text-[#B91C1C]">
              <span aria-hidden>▲ </span>
              {lateText(task.dueDay, todayKey)}
            </span>
          )}
        </Row>
        <Row label="Status">
          <TaskStatusControl task={task} idPrefix="panel" />
        </Row>
        {waiting && <Row label="Waiting on"><NoBreak>{waiting.replace(/^Waiting on /, '')}</NoBreak></Row>}
        {task.blocks.length > 0 && <Row label="Blocks"><NoBreak>{task.blocks.map((b) => b.title).join(', ')}</NoBreak></Row>}
      </dl>

      {task.blocks.length > 0 && (
        <p className="rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-700">
          When this is done, the people waiting on it are told straight away that they can carry on.
        </p>
      )}

      {task.canEdit && (
        <div className="flex flex-wrap gap-3">
          <button type="button" onClick={() => onEdit(task)} className={cn(kit.secondary, 'h-11')}>
            Edit task
          </button>
        </div>
      )}

      {task.canEdit && task.group !== 'DONE' && <BlockerForm task={task} plan={plan} />}

      <PlanTaskComments taskId={task.id} zone={headerZone(plan.header)} />
    </div>
  )
}

type BlockerKind = 'task' | 'person' | 'note'

function BlockerForm({ task, plan }: { task: PlanTaskDTO; plan: PlanAdultDTO }) {
  const router = useRouter()
  const id = useId()
  const initialKind: BlockerKind = task.waitingOnTask ? 'task' : task.waitingOnUser ? 'person' : 'note'
  const [kind, setKind] = useState<BlockerKind>(initialKind)
  const [blockerTaskId, setBlockerTaskId] = useState(task.waitingOnTask?.id ?? '')
  const [personId, setPersonId] = useState(task.waitingOnUser?.id ?? '')
  const [note, setNote] = useState(task.waitingOn ?? '')
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  // Safeguarding: a task owned by an under-18 may wait only on tasks of that member's own team (the server refuses others too).
  const ownerId = task.owner?.id ?? null
  const ownerIsMinor =
    ownerId !== null &&
    (plan.assignable.some((p) => p.id === ownerId && p.isMinor) || plan.teams.some((t) => t.members.some((m) => m.userId === ownerId && m.isMinor)))
  const ownerTeamIds = new Set(ownerIsMinor ? plan.teams.filter((t) => t.members.some((m) => m.userId === ownerId)).map((t) => t.id) : [])
  // ...and on a person from that team only: its lead, members and the safeguarding lead.
  const ownerTeamPeople = new Set<string>()
  if (ownerIsMinor) {
    for (const t of plan.teams) {
      if (!ownerTeamIds.has(t.id)) continue
      if (t.lead) ownerTeamPeople.add(t.lead.id)
      for (const m of t.members) ownerTeamPeople.add(m.userId)
    }
    if (plan.header.safeguardingLead) ownerTeamPeople.add(plan.header.safeguardingLead.id)
  }
  const personChoices = ownerIsMinor ? plan.assignable.filter((p) => ownerTeamPeople.has(p.id) && p.id !== ownerId) : plan.assignable
  const openTasks = plan.tasks.filter(
    (t) => t.group !== 'DONE' && t.id !== task.id && (!ownerIsMinor || (t.teamId !== null && ownerTeamIds.has(t.teamId)))
  )
  const run = (input: Parameters<typeof setTaskBlocker>[0], msg: string) => {
    setError(null)
    setSaved(null)
    startTransition(async () => {
      const r = await setTaskBlocker(input)
      if (!r.ok) return setError(r.error)
      setSaved(msg)
      router.refresh()
    })
  }

  return (
    <section aria-labelledby={`${id}-h`} className="border-t border-gray-100 pt-3.5">
      <h3 id={`${id}-h`} className="text-[15px] font-semibold text-gray-900">
        Waiting on
      </h3>
      <p className="mt-0.5 text-sm text-gray-700">When a task is done, the person waiting on it is told straight away.</p>
      <form
        className="mt-2 flex min-w-0 flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          const trimmed = note.trim() || null
          if (kind === 'task') {
            if (!blockerTaskId) return setError('Pick the task this one waits on.')
            run({ taskId: task.id, waitingOnTaskId: blockerTaskId, waitingOnUserId: null, note: trimmed }, 'Saved. This task now waits on that task.')
          } else if (kind === 'person') {
            if (!personId) return setError('Pick the person this task waits on.')
            run({ taskId: task.id, waitingOnTaskId: null, waitingOnUserId: personId, note: trimmed }, 'Saved. This task now waits on that person.')
          } else {
            if (!trimmed) return setError('Write who or what this task waits on.')
            run({ taskId: task.id, waitingOnTaskId: null, waitingOnUserId: null, note: trimmed }, 'Saved.')
          }
        }}
      >
        <fieldset>
          <legend className="mb-1.5 text-sm font-semibold text-gray-900">It waits on</legend>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ['task', 'Another task'],
                ['person', 'A person'],
                ['note', 'Someone outside the team'],
              ] as [BlockerKind, string][]
            ).map(([k, label]) => (
              <label
                key={k}
                className={cn(
                  'inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm',
                  kind === k ? 'border-primary-700 bg-primary-50 font-semibold text-primary-800' : 'border-gray-300 bg-white text-gray-700'
                )}
              >
                <input type="radio" name={`${id}-kind`} checked={kind === k} onChange={() => setKind(k)} className="h-4 w-4" />
                <NoBreak>{label}</NoBreak>
              </label>
            ))}
          </div>
        </fieldset>
        {kind === 'task' && (
          <div>
            <label htmlFor={`${id}-task`} className="mb-1.5 block text-sm font-semibold text-gray-900">
              Task it waits on
            </label>
            <select id={`${id}-task`} value={blockerTaskId} onChange={(e) => setBlockerTaskId(e.target.value)} className={cn(kit.input, 'h-11 rounded-lg')}>
              <option value="">Pick an open task</option>
              {openTasks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                  {t.teamName ? ` (${t.teamName})` : ''}
                </option>
              ))}
            </select>
          </div>
        )}
        {kind === 'person' && (
          <div>
            <label htmlFor={`${id}-person`} className="mb-1.5 block text-sm font-semibold text-gray-900">
              Person it waits on
            </label>
            <select id={`${id}-person`} value={personId} onChange={(e) => setPersonId(e.target.value)} className={cn(kit.input, 'h-11 rounded-lg')}>
              <option value="">Pick someone</option>
              {personChoices.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div>
          <label htmlFor={`${id}-note`} className="mb-1.5 block text-sm font-semibold text-gray-900">
            <NoBreak>{kind === 'note' ? 'Who or what it waits on' : 'Note (optional)'}</NoBreak>
          </label>
          <input
            id={`${id}-note`}
            value={note}
            maxLength={300}
            onChange={(e) => setNote(e.target.value)}
            placeholder={kind === 'note' ? 'For example: Desert Sky, for the revised quote' : ''}
            className={cn(kit.input, 'h-11 rounded-lg')}
          />
        </div>
        {error && (
          <p role="alert" className="text-sm font-semibold text-red-700">
            <NoBreak>{error}</NoBreak>
          </p>
        )}
        {saved && !error && (
          <p role="status" className="text-sm font-semibold text-[#15803D]">
            <NoBreak>{saved}</NoBreak>
          </p>
        )}
        <div className="flex flex-wrap gap-3">
          <button type="submit" disabled={pending} className={cn(kit.secondary, 'h-11')}>
            {pending ? 'Saving…' : 'Save'}
          </button>
          {isWaitingTask(task) && (
            <button
              type="button"
              disabled={pending}
              onClick={() => run({ taskId: task.id, waitingOnTaskId: null, waitingOnUserId: null, note: null }, 'No longer waiting.')}
              className={cn(kit.secondary, 'h-11')}
            >
              No longer waiting
            </button>
          )}
        </div>
      </form>
    </section>
  )
}
