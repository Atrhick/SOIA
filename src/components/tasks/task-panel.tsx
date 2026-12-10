'use client'

import { useCallback, useEffect, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { AlertTriangle, Archive, Play } from 'lucide-react'
import { DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { kit } from '@/components/ui/kit/styles'
import { cn } from '@/lib/utils'
import { formatHM } from '@/lib/time'
import {
  addTaskComment, archiveTask, getTaskDetail, reassignTask, saveTaskNotes, setTaskStatus, setTaskWaiting, updateTaskDetails,
  type AssigneeOption, type TaskDetail,
} from '@/lib/actions/tasks'
import { GROUP_LABELS, TASK_GROUPS, dueKey, dueLabel, formatMoment, projectLine, type Option, type TaskView } from '@/lib/tasks/core'
import type { MinorLocks } from '@/lib/tasks/minor-edits'
import { ConfirmDialog } from './confirm-dialog'
import { PersonPicker } from './assign-task-form'

type Result = { error?: string }

export interface PanelOptions {
  projects: { shared: Option[]; mine: Option[] }
  programs: Option[]
}

/** How the panel offers re-assigning: admins search everyone, coaches pick from their ambassadors. */
export type ReassignMode = { kind: 'search' } | { kind: 'list'; people: AssigneeOption[] } | null

export interface PanelTimer {
  isRunning: boolean
  onStart: () => void
}

const when = (iso: string) => formatMoment(iso)

/** "Open a task": status, timer, waiting flag, notes, details, comments, history, re-assign and archive. */
export function TaskPanel({
  task,
  today,
  locked,
  viewerIsMinor = false,
  options,
  reassign,
  timer,
  onArchived,
}: {
  task: TaskView & MinorLocks
  today: string
  locked: boolean
  /**
   * Under-18 viewer: a field whose text was stripped for her (task.notesLocked / waitingLocked, set by the
   * server; missing = locked) is shown as plain text, not a box, since saving her copy would overwrite the
   * adult's original (the server refuses it too). Fields with nothing stripped stay editable.
   */
  viewerIsMinor?: boolean
  options: PanelOptions
  reassign: ReassignMode
  /** Null when the viewer has no timer (admins, Time Clock off). */
  timer: PanelTimer | null
  onArchived: (title: string) => void
}) {
  const router = useRouter()
  const notesReadOnly = viewerIsMinor && (task.notesLocked ?? true)
  const waitingReadOnly = viewerIsMinor && (task.waitingLocked ?? true)
  const [pending, startTransition] = useTransition()
  const [waiting, setWaiting] = useState(Boolean(task.waitingSince))
  const [note, setNote] = useState(task.waitingOn ?? '')
  const [notes, setNotes] = useState(task.description ?? '')
  const [saved, setSaved] = useState<string | null>(null)
  const [localError, setLocalError] = useState<string | null>(null)
  const [detail, setDetail] = useState<TaskDetail | null>(null)

  const loadDetail = useCallback(async () => {
    const d = await getTaskDetail(task.id)
    if (!('error' in d)) setDetail(d)
  }, [task.id])
  useEffect(() => {
    void loadDetail()
  }, [loadDetail])

  const save = (fn: () => Promise<Result>, what: string) => {
    setLocalError(null)
    setSaved(null)
    startTransition(async () => {
      const result = await fn()
      if (result.error) setLocalError(result.error)
      else setSaved(what)
      router.refresh()
      void loadDetail()
    })
  }

  const done = task.group === 'DONE'
  const due = dueLabel(task.dueDate, today, done)
  const meta = [projectLine(task.projectName, task.programName, task.teamName), task.source]
  if (detail && task.source === 'Added by you' && task.assigneeId && task.assigneeId !== (task.assignedById ?? task.createdById))
    meta.push(`For ${detail.assigneeName}`)
  meta.push(task.spentMinutes > 0 ? `Time logged: ${formatHM(task.spentMinutes)}` : 'No time logged yet')

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <DialogHeader className="pr-10 text-left">
        <DialogTitle className="break-words text-[17px] font-semibold">{task.title}</DialogTitle>
        <DialogDescription className="text-sm text-gray-600">{meta.join(' · ')}</DialogDescription>
      </DialogHeader>
      <p className={cn('flex items-center gap-1.5 text-sm', due.kind === 'overdue' ? 'font-semibold text-red-700' : due.flag ? 'font-semibold text-amber-800' : 'text-gray-700')}>
        {due.kind === 'overdue' && <AlertTriangle className="h-4 w-4 flex-none" aria-hidden />}
        {due.text}
      </p>

      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0">
          <p id={`status-${task.id}`} className="mb-1.5 text-sm font-semibold text-gray-700">
            Status
          </p>
          <div role="group" aria-labelledby={`status-${task.id}`} className="flex flex-wrap gap-2">
            {TASK_GROUPS.map((g) => {
              const on = task.group === g
              return (
                <button
                  key={g}
                  type="button"
                  aria-pressed={on}
                  disabled={locked || pending}
                  onClick={() => !on && save(() => setTaskStatus({ taskId: task.id, group: g }), `Moved to ${GROUP_LABELS[g]}.`)}
                  className={cn(
                    `h-11 rounded-lg px-[18px] text-sm disabled:opacity-60 ${kit.ring}`,
                    on ? 'border-2 border-primary-700 bg-primary-50 font-semibold text-primary-800' : 'border border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                  )}
                >
                  {GROUP_LABELS[g]}
                </button>
              )
            })}
          </div>
        </div>
        {timer && !done && (
          timer.isRunning ? (
            <span className="inline-flex h-11 items-center rounded-lg bg-primary-50 px-4 text-sm font-semibold text-primary-800">Timer running on this task</span>
          ) : (
            <button
              type="button"
              onClick={timer.onStart}
              disabled={locked || pending}
              className={`inline-flex h-11 items-center gap-2 rounded-lg bg-primary-700 px-4 text-sm font-semibold text-white hover:bg-primary-800 disabled:opacity-60 ${kit.ring}`}
            >
              <Play className="h-4 w-4 fill-current" aria-hidden /> Start the timer
            </button>
          )
        )}
      </div>

      <div className="flex flex-col gap-3 border-t border-gray-100 pt-3.5">
        <button
          type="button"
          role="switch"
          aria-checked={waiting}
          disabled={locked || pending}
          onClick={() => {
            const next = !waiting
            setWaiting(next)
            // Read-only text goes back as shown; the server keeps the original.
            save(() => setTaskWaiting({ taskId: task.id, waiting: next, note: waitingReadOnly ? task.waitingOn : note }), next ? 'Marked as waiting on someone.' : 'No longer waiting.')
          }}
          className={`flex min-h-[44px] items-center gap-3 rounded-lg text-left text-gray-900 disabled:opacity-60 ${kit.ring}`}
        >
          <span aria-hidden className={cn('relative h-[26px] w-11 flex-none rounded-full transition-colors', waiting ? 'bg-amber-700' : 'bg-gray-300')}>
            <span className={cn('absolute top-[3px] h-5 w-5 rounded-full bg-white transition-all', waiting ? 'left-[21px]' : 'left-[3px]')} />
          </span>
          <span className="min-w-0">
            <span className="block text-[15px] font-semibold">Waiting on someone</span>
            <span className="block text-[13px] text-gray-600">Turn this on when you can&apos;t move forward until someone else does their part.</span>
          </span>
        </button>
        {waiting && waitingReadOnly && (
          <div>
            <p className="mb-1.5 text-sm font-semibold text-gray-700">Waiting on…</p>
            <p className="break-words text-[15px] text-gray-900">{task.waitingOn || <span className="text-gray-600">No note</span>}</p>
            <p className="mt-1.5 text-[13px] text-gray-600">Some of this note is only for adults, so only an adult can change it. Add a comment if something has changed.</p>
          </div>
        )}
        {waiting && !waitingReadOnly && (
          <div>
            <label htmlFor={`wait-${task.id}`} className="mb-1.5 block text-sm font-semibold text-gray-700">
              Waiting on…
            </label>
            <input
              id={`wait-${task.id}`}
              value={note}
              maxLength={300}
              disabled={locked}
              onChange={(e) => setNote(e.target.value)}
              onBlur={() => note !== (task.waitingOn ?? '') && save(() => setTaskWaiting({ taskId: task.id, waiting: true, note }), 'Note saved.')}
              placeholder="Who or what, like Head Office sending the packs"
              className={cn(kit.input, 'h-11 rounded-lg')}
            />
            <p className="mt-1.5 text-[13px] text-gray-600">An admin sees this note so they can help get things moving.</p>
          </div>
        )}
      </div>

      {notesReadOnly ? (
        <div className="border-t border-gray-100 pt-3.5">
          <p className="mb-1.5 text-sm font-semibold text-gray-700">Notes</p>
          <p className="whitespace-pre-wrap break-words text-[15px] text-gray-900">{task.description || <span className="text-gray-600">No notes</span>}</p>
          <p className="mt-1.5 text-[13px] text-gray-600">Some of these notes are only for adults, so only an adult can change them. Add a comment if you have something to add.</p>
        </div>
      ) : (
      <div className="border-t border-gray-100 pt-3.5">
        <label htmlFor={`notes-${task.id}`} className="mb-1.5 block text-sm font-semibold text-gray-700">
          Notes
        </label>
        <textarea
          id={`notes-${task.id}`}
          rows={3}
          value={notes}
          maxLength={5000}
          disabled={locked}
          onChange={(e) => setNotes(e.target.value)}
          onBlur={() => notes !== (task.description ?? '') && save(() => saveTaskNotes({ taskId: task.id, description: notes }), 'Notes saved.')}
          placeholder="Anything that will help you later, like a name, a link or a phone number"
          className={cn(kit.textarea, 'rounded-lg')}
        />
        <p className="mt-1.5 text-[13px] text-gray-600">Notes save when you click or tap away from the box.</p>
      </div>
      )}

      <p role="status" className="min-h-[1.25rem] text-sm text-green-800">
        {saved}
      </p>
      {localError && (
        <p role="alert" className="text-sm text-red-700">
          {localError}
        </p>
      )}

      {task.canManage && <DetailsForm task={task} options={options} locked={locked} onSaved={(r) => save(() => Promise.resolve(r), 'Details saved.')} />}

      <Comments taskId={task.id} detail={detail} locked={locked} onPosted={loadDetail} />

      {task.canManage && reassign && (
        <Reassign task={task} mode={reassign} locked={locked} currentName={detail?.assigneeName ?? null} onDone={(name) => save(() => Promise.resolve({}), `Re-assigned to ${name}.`)} />
      )}

      <History detail={detail} />

      {task.canManage && <ArchiveButton task={task} locked={locked} onArchived={onArchived} />}
    </div>
  )
}

function DetailsForm({ task, options, locked, onSaved }: { task: TaskView; options: PanelOptions; locked: boolean; onSaved: (r: Result) => void }) {
  const [title, setTitle] = useState(task.title)
  const [dueDate, setDueDate] = useState(dueKey(task.dueDate) ?? '')
  const [projectId, setProjectId] = useState(task.projectId ?? '')
  const [programId, setProgramId] = useState(task.programId ?? '')
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const known = [...options.projects.shared, ...options.projects.mine].some((p) => p.id === task.projectId)
  const changed = title !== task.title || dueDate !== (dueKey(task.dueDate) ?? '') || projectId !== (task.projectId ?? '') || programId !== (task.programId ?? '')

  return (
    <details className="group border-t border-gray-100 pt-3.5">
      <summary className={`flex min-h-[44px] cursor-pointer items-center text-[15px] font-semibold text-primary-700 ${kit.ring} rounded-lg`}>Change details</summary>
      <form
        className="mt-2 space-y-3"
        onSubmit={(e) => {
          e.preventDefault()
          setError(null)
          startTransition(async () => {
            const r = await updateTaskDetails({ taskId: task.id, title, dueDate: dueDate || null, projectId: projectId || null, programId: programId || null })
            if (r.error) setError(r.error)
            onSaved(r)
          })
        }}
      >
        <div>
          <label htmlFor={`d-title-${task.id}`} className="mb-1.5 block text-sm font-semibold text-gray-700">
            Task
          </label>
          <input id={`d-title-${task.id}`} value={title} maxLength={200} disabled={locked} onChange={(e) => setTitle(e.target.value)} className={cn(kit.input, 'h-11 rounded-lg')} />
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="min-w-0">
            <label htmlFor={`d-due-${task.id}`} className="mb-1.5 block text-sm font-semibold text-gray-700">
              Due date
            </label>
            <input id={`d-due-${task.id}`} type="date" value={dueDate} disabled={locked} onChange={(e) => setDueDate(e.target.value)} className={cn(kit.input, 'h-11 rounded-lg')} />
          </div>
          <div className="min-w-0">
            <label htmlFor={`d-project-${task.id}`} className="mb-1.5 block text-sm font-semibold text-gray-700">
              Project
            </label>
            <select id={`d-project-${task.id}`} value={projectId} disabled={locked} onChange={(e) => setProjectId(e.target.value)} className={cn(kit.input, 'h-11 rounded-lg')}>
              <option value="">No project</option>
              {!known && task.projectId && <option value={task.projectId}>{task.projectName ?? 'Current project'}</option>}
              {options.projects.shared.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
              {options.projects.mine.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} (mine)
                </option>
              ))}
            </select>
          </div>
        </div>
        <div>
          <label htmlFor={`d-program-${task.id}`} className="mb-1.5 block text-sm font-semibold text-gray-700">
            Program
          </label>
          <select id={`d-program-${task.id}`} value={programId} disabled={locked} onChange={(e) => setProgramId(e.target.value)} className={cn(kit.input, 'h-11 rounded-lg')}>
            <option value="">No program</option>
            {options.programs.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        {error && (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        )}
        <button type="submit" disabled={locked || pending || !changed || !title.trim()} className={cn(kit.secondary, 'h-11')}>
          {pending ? 'Saving…' : 'Save details'}
        </button>
      </form>
    </details>
  )
}

function Comments({ taskId, detail, locked, onPosted }: { taskId: string; detail: TaskDetail | null; locked: boolean; onPosted: () => Promise<void> }) {
  const router = useRouter()
  const [body, setBody] = useState('')
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const list = detail?.comments ?? []
  return (
    <section aria-labelledby={`comments-${taskId}`} className="border-t border-gray-100 pt-3.5">
      <h3 id={`comments-${taskId}`} className="text-[15px] font-semibold text-gray-900">
        Comments {detail ? `(${list.length})` : ''}
      </h3>
      {detail === null ? (
        <p className="mt-2 text-sm text-gray-600">Loading…</p>
      ) : list.length === 0 ? (
        <p className="mt-2 text-sm text-gray-600">No comments yet. Ask a question or share an update here, and the other person gets a notice.</p>
      ) : (
        <ul className="mt-2 space-y-2.5">
          {list.map((c) => (
            <li key={c.id} className={cn('rounded-lg px-3 py-2', c.mine ? 'bg-primary-50' : 'bg-gray-50')}>
              <p className="text-[13px] text-gray-600">
                <span className="font-semibold text-gray-800">{c.authorName}</span> · {when(c.createdAt)}
              </p>
              <p className="mt-0.5 whitespace-pre-wrap break-words text-[15px] text-gray-900">{c.body}</p>
            </li>
          ))}
        </ul>
      )}
      <form
        className="mt-3 space-y-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (!body.trim()) return setError('Write a comment first.')
          setError(null)
          startTransition(async () => {
            const r = await addTaskComment({ taskId, body })
            if (r.error) return setError(r.error)
            setBody('')
            await onPosted()
            router.refresh()
          })
        }}
      >
        <label htmlFor={`comment-${taskId}`} className="block text-sm font-semibold text-gray-700">
          Add a comment
        </label>
        <textarea id={`comment-${taskId}`} rows={2} value={body} maxLength={2000} disabled={locked} onChange={(e) => setBody(e.target.value)} className={cn(kit.textarea, 'rounded-lg')} />
        {error && (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        )}
        <button type="submit" disabled={locked || pending} className={cn(kit.secondary, 'h-11')}>
          {pending ? 'Posting…' : 'Post comment'}
        </button>
      </form>
    </section>
  )
}

function Reassign({
  task,
  mode,
  locked,
  currentName,
  onDone,
}: {
  task: TaskView
  mode: Exclude<ReassignMode, null>
  locked: boolean
  currentName: string | null
  onDone: (name: string) => void
}) {
  const [person, setPerson] = useState<AssigneeOption | null>(null)
  const [listId, setListId] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const picked = mode.kind === 'list' ? mode.people.find((p) => p.id === listId) ?? null : person

  return (
    <section aria-labelledby={`reassign-${task.id}`} className="border-t border-gray-100 pt-3.5">
      <h3 id={`reassign-${task.id}`} className="text-[15px] font-semibold text-gray-900">
        Re-assign
      </h3>
      <p className="mb-2 text-sm text-gray-600">Now with {currentName ?? '…'}.</p>
      {mode.kind === 'list' ? (
        <div>
          <label htmlFor={`ra-${task.id}`} className="mb-1.5 block text-sm font-semibold text-gray-700">
            Give it to
          </label>
          <select id={`ra-${task.id}`} value={listId} disabled={locked} onChange={(e) => setListId(e.target.value)} className={cn(kit.input, 'h-11 rounded-lg')}>
            <option value="">Pick someone</option>
            {mode.people
              .filter((p) => p.id !== task.assigneeId)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </select>
        </div>
      ) : (
        <PersonPicker value={person} onChange={setPerson} disabled={locked} label="Give it to" />
      )}
      <button type="button" disabled={locked || !picked} onClick={() => setConfirming(true)} className={cn(kit.secondary, 'mt-3 h-11')}>
        Re-assign
      </button>
      <ConfirmDialog
        open={confirming}
        title={`Give "${task.title}" to ${picked?.name ?? ''}?`}
        description={`${currentName ?? 'The current person'} will no longer see it on their list. ${picked?.name ?? 'They'} gets a notice.`}
        confirmLabel="Yes, re-assign"
        pending={pending}
        error={error}
        onCancel={() => {
          setConfirming(false)
          setError(null)
        }}
        onConfirm={() =>
          startTransition(async () => {
            if (!picked) return
            const r = await reassignTask({ taskId: task.id, assigneeId: picked.id })
            if (r.error) return setError(r.error)
            setConfirming(false)
            setPerson(null)
            setListId('')
            onDone(picked.name)
          })
        }
      />
    </section>
  )
}

function History({ detail }: { detail: TaskDetail | null }) {
  if (!detail || detail.history.length === 0) return null
  return (
    <details className="border-t border-gray-100 pt-3.5">
      <summary className={`flex min-h-[44px] cursor-pointer items-center rounded-lg text-[15px] font-semibold text-primary-700 ${kit.ring}`}>
        History ({detail.history.length})
      </summary>
      <ol className="mt-2 space-y-1.5">
        {detail.history.map((h) => (
          <li key={h.id} className="text-sm text-gray-700">
            {h.who === null ? (
              h.text
            ) : (
              <>
                <span className="font-semibold text-gray-900">{h.who}</span> {h.text.charAt(0).toLowerCase() + h.text.slice(1)}
              </>
            )}
            <span className="text-gray-600"> · {when(h.at)}</span>
          </li>
        ))}
      </ol>
    </details>
  )
}

function ArchiveButton({ task, locked, onArchived }: { task: TaskView; locked: boolean; onArchived: (title: string) => void }) {
  const router = useRouter()
  const [confirming, setConfirming] = useState(false)
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  return (
    <div className="border-t border-gray-100 pt-3.5">
      <button type="button" disabled={locked} onClick={() => setConfirming(true)} className={cn(kit.danger, 'h-11')}>
        <Archive className="h-4 w-4" aria-hidden /> Archive task
      </button>
      <p className="mt-1.5 text-[13px] text-gray-600">Archived tasks leave every list. Nothing is deleted, and time logged on it is kept.</p>
      <ConfirmDialog
        open={confirming}
        title={`Archive "${task.title}"?`}
        description="It will no longer show on anyone's list. Time logged on it stays on the timesheets."
        confirmLabel="Yes, archive it"
        danger
        pending={pending}
        error={error}
        onCancel={() => {
          setConfirming(false)
          setError(null)
        }}
        onConfirm={() =>
          startTransition(async () => {
            const r = await archiveTask({ taskId: task.id })
            if (r.error) return setError(r.error)
            setConfirming(false)
            onArchived(task.title)
            router.refresh()
          })
        }
      />
    </div>
  )
}
