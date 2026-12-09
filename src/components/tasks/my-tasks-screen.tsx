'use client'

import { useCallback, useEffect, useRef, useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { AlertTriangle, Clock, Plus, Send, UserPlus } from 'lucide-react'
import { AlertBanner } from '@/components/ui/alert-banner'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { kit } from '@/components/ui/kit/styles'
import { useNow } from '@/components/time/use-now'
import { cn } from '@/lib/utils'
import { entryMs, formatHM, isRunaway } from '@/lib/time'
import { startTimer, stopTimer } from '@/lib/actions/time'
import { createMyTask, getOlderDoneTasks, setTaskStatus, type MyTasks } from '@/lib/actions/tasks'
import { DONE_RECENT_DAYS, GROUP_LABELS, TASK_GROUPS, dueBucket, dueLabel, groupByDue, projectLine, type TaskGroup, type TaskView, type TaskWithPerson } from '@/lib/tasks/core'
import { ConfirmDialog } from './confirm-dialog'
import { AssignTaskForm } from './assign-task-form'
import { TaskPanel, type ReassignMode } from './task-panel'
import { useOpenTask } from './use-open-task'

type Result = { error?: string }

const pill = `inline-flex h-11 items-center gap-2 rounded-full px-[18px] text-sm ${kit.ring}`
const pillOn = 'bg-primary-700 font-semibold text-white'
const pillOff = 'border border-gray-300 bg-white text-gray-700 hover:bg-gray-50'

const UNDO_MS = 5000

/** The default tab is Open (To do + Doing) so nothing overdue hides in Doing. */
type Tab = 'OPEN' | TaskGroup
const TABS: Tab[] = ['OPEN', ...TASK_GROUPS]
const TAB_LABELS: Record<Tab, string> = { OPEN: 'Open', ...GROUP_LABELS }
type Extra = 'waiting' | 'given' | null

const when = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

interface Undo {
  taskId: string
  title: string
  back: TaskGroup
  key: number
}

export function MyTasksScreen({ data, basePath, section }: { data: MyTasks; basePath: string; section: string }) {
  const router = useRouter()
  const locked = data.readOnly
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('OPEN')
  const [extra, setExtra] = useState<Extra>(null)
  const waitingOnly = extra === 'waiting'
  const [older, setOlder] = useState<TaskView[]>([])
  const [olderLoading, setOlderLoading] = useState(false)
  const [undo, setUndo] = useState<Undo | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [assignOpen, setAssignOpen] = useState(false)
  const [switchTo, setSwitchTo] = useState<TaskView | null>(null)
  const undoButton = useRef<HTMLButtonElement>(null)
  const tabsRef = useRef<HTMLDivElement>(null)

  const run = (fn: () => Promise<Result>) => {
    setError(null)
    startTransition(async () => {
      const result = await fn()
      if (result.error) setError(result.error)
      router.refresh()
    })
  }

  // ---- Undo toast (T3): 5 seconds, then it goes ----
  useEffect(() => {
    if (!undo) return
    const t = setTimeout(() => {
      // If focus was on Undo, put it back on the tabs rather than losing it.
      if (document.activeElement === undoButton.current) tabsRef.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus()
      setUndo(null)
    }, UNDO_MS)
    return () => clearTimeout(t)
  }, [undo])

  const doUndo = async () => {
    if (!undo) return
    const u = undo
    setUndo(null)
    tabsRef.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus()
    const result = await setTaskStatus({ taskId: u.taskId, group: u.back })
    if (result.error) setError(result.error)
    else setNotice(`Put "${u.title}" back in ${GROUP_LABELS[u.back]}.`)
    startTransition(() => router.refresh())
  }

  // ---- Timer: asks first when another one is running (T6) ----
  const runningTaskId = data.running?.task?.id ?? null
  const requestStart = (t: TaskView) => {
    if (data.running && runningTaskId !== t.id) return setSwitchTo(t)
    run(() => startTimer({ description: t.title, projectId: t.projectId, taskId: t.id }))
  }

  const loadOlder = async () => {
    setOlderLoading(true)
    const r = await getOlderDoneTasks({ skip: older.length })
    setOlderLoading(false)
    if (r.error) return setError(r.error)
    setOlder((o) => [...o, ...r.tasks.filter((t) => !o.some((x) => x.id === t.id))])
  }

  const all: TaskView[] = [...data.tasks, ...older.filter((o) => !data.tasks.some((t) => t.id === o.id)), ...data.given]
  // ?task=<id> opens any task the viewer may see, even one not on this list (a notice link).
  const panel = useOpenTask(all)
  const open = data.tasks.filter((t) => t.group !== 'DONE')
  const recentDone = data.tasks.filter((t) => t.group === 'DONE')
  const overdueCount = open.filter((t) => dueBucket(t.dueDate, data.today) === 'overdue').length
  const counts: Record<Tab, number> = {
    OPEN: open.length,
    TODO: open.filter((t) => t.group === 'TODO').length,
    DOING: open.filter((t) => t.group === 'DOING').length,
    DONE: recentDone.length + data.olderDoneCount,
  }
  const waiting = open.filter((t) => t.waitingSince)
  const doneShown = [...recentDone, ...older.filter((o) => o.group === 'DONE' && !recentDone.some((t) => t.id === o.id))]
  const list = waitingOnly ? waiting : tab === 'DONE' ? doneShown : tab === 'OPEN' ? open : open.filter((t) => t.group === tab)
  const empty = data.tasks.length === 0 && data.olderDoneCount === 0 && data.given.length === 0
  const opened = panel.task
  const olderLeft = data.olderDoneCount - older.length

  const reassign: ReassignMode = data.isAdmin
    ? { kind: 'search' }
    : data.team.length
      ? { kind: 'list', people: [{ id: data.viewerId, name: 'Me', roleLabel: 'Coach', email: '' }, ...data.team] }
      : null

  const rowProps = (t: TaskView) => ({
    task: t,
    showGroup: tab === 'OPEN' || waitingOnly,
    today: data.today,
    canTime: data.canTime && !locked,
    isRunning: t.id === runningTaskId,
    disabled: locked || pending,
    onToggle: async () => {
      setError(null)
      setNotice(null)
      const back = t.group
      const result = await setTaskStatus({ taskId: t.id, group: t.group === 'DONE' ? 'TODO' : 'DONE' })
      if (result.error) setError(result.error)
      else if (back !== 'DONE') {
        setUndo({ taskId: t.id, title: t.title, back, key: Date.now() })
        setTimeout(() => undoButton.current?.focus(), 0)
      }
      startTransition(() => router.refresh())
      return !result.error
    },
    onStart: () => requestStart(t),
    onOpen: () => panel.open(t.id),
  })

  return (
    <div className="mx-auto max-w-[1120px] space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <p className="text-[13px] font-semibold text-gray-600">{section}</p>
          <h1 className="mt-0.5 text-2xl font-semibold text-gray-900">My tasks</h1>
          <p className="mt-1.5 hidden text-[15px] text-gray-600 sm:block">Things you&apos;ve been asked to do, and things you&apos;ve added yourself.</p>
        </div>
        {!locked && (
          <div className="flex flex-nowrap gap-2">
            {data.team.length > 0 && (
              <button type="button" onClick={() => setAssignOpen(true)} className={cn(kit.secondary, 'h-11 rounded-lg px-3.5 text-[15px]')}>
                <UserPlus className="h-4 w-4" aria-hidden /> Assign<span className="sr-only sm:not-sr-only"> a task</span>
              </button>
            )}
            <Link href={`${basePath}/new`} className={cn(kit.secondary, 'h-11 rounded-lg px-3.5 text-[15px]')}>
              <Plus className="h-4 w-4" aria-hidden /> Add with details
            </Link>
          </div>
        )}
      </div>

      {locked && (
        <AlertBanner
          variant="warning"
          title="Viewing as this user"
          message="You can see their tasks, but changing them is turned off while viewing as someone else."
        />
      )}
      {error && <AlertBanner variant="error" message={error} dismissible onDismiss={() => setError(null)} />}

      {panel.missing && <AlertBanner variant="error" message={panel.missing} dismissible onDismiss={panel.close} />}

      {!locked && <QuickAdd onAdded={(title) => setNotice((tab === 'TODO' || tab === 'OPEN') && !extra ? `Added "${title}".` : `Added "${title}" to To do.`)} />}

      {data.running && <RunningBar data={data} basePath={basePath} locked={locked || pending} onStop={() => run(() => stopTimer())} />}

      {/* Phones: each row of chips scrolls sideways inside itself (never the page), so the list starts high up. */}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-x-6 sm:gap-y-2.5">
        <div ref={tabsRef} role="group" aria-label="Show tasks by status" className="-mx-1 flex gap-1.5 overflow-x-auto px-1 py-0.5 sm:mx-0 sm:flex-wrap sm:gap-2 sm:overflow-visible sm:p-0">
          {TABS.map((g) => {
            const on = !extra && tab === g
            return (
              <button
                key={g}
                type="button"
                aria-pressed={on}
                onClick={() => {
                  setTab(g)
                  setExtra(null)
                }}
                className={cn(pill, 'shrink-0 px-3 sm:px-[18px]', on ? pillOn : pillOff)}
              >
                {TAB_LABELS[g]} ({counts[g]})
              </button>
            )
          })}
        </div>
        <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 py-0.5 sm:mx-0 sm:flex-wrap sm:gap-2 sm:overflow-visible sm:p-0">
          <button
            type="button"
            aria-pressed={waitingOnly}
            onClick={() => setExtra((x) => (x === 'waiting' ? null : 'waiting'))}
            className={cn(
              pill,
              'shrink-0 px-3 font-medium sm:px-[18px]',
              waitingOnly ? 'border border-amber-700 bg-amber-50 text-amber-900' : 'border border-dashed border-amber-700 bg-white text-amber-800'
            )}
          >
            <Clock className="h-4 w-4" aria-hidden />
            Waiting on someone ({waiting.length})
          </button>
          {(data.given.length > 0 || data.team.length > 0 || data.isAdmin) && (
            <button
              type="button"
              aria-pressed={extra === 'given'}
              onClick={() => setExtra((x) => (x === 'given' ? null : 'given'))}
              className={cn(pill, 'shrink-0 px-3 sm:px-[18px]', extra === 'given' ? pillOn : pillOff)}
            >
              <Send className="h-4 w-4" aria-hidden />
              Given by me ({data.given.length})
            </button>
          )}
        </div>
      </div>
      {!extra && tab === 'OPEN' && overdueCount > 0 && (
        <p className="flex items-center gap-1.5 text-[15px] font-semibold text-red-700">
          <AlertTriangle className="h-4 w-4" aria-hidden /> {overdueCount} overdue
        </p>
      )}

      {extra === 'given' ? (
        <GivenList tasks={data.given} today={data.today} onOpen={(id) => panel.open(id)} />
      ) : empty ? (
        <EmptyState basePath={basePath} locked={locked} canTime={data.canTime} />
      ) : (
        <>
          {waitingOnly && <p className="text-sm text-gray-600">Showing tasks in To do and Doing that are waiting on someone.</p>}
          {tab === 'DONE' && !waitingOnly && <p className="text-sm text-gray-600">Finished in the last {DONE_RECENT_DAYS} days{older.length ? ', and older ones you loaded' : ''}.</p>}
          {list.length === 0 ? (
            <p className="rounded-xl border border-dashed border-gray-300 bg-white p-6 text-center text-[15px] text-gray-700">
              {waitingOnly
                ? 'Nothing is waiting on someone right now. If you get stuck on someone else, open the task and turn on "Waiting on someone".'
                : tab === 'DONE'
                  ? `Nothing finished in the last ${DONE_RECENT_DAYS} days. Tick a task when you finish it and it moves here.`
                  : tab === 'DOING'
                    ? locked
                      ? 'Nothing in Doing.'
                      : data.canTime
                        ? 'Nothing in Doing. Start the timer on a task, or open it and pick Doing.'
                        : 'Nothing in Doing. Open a task and pick Doing.'
                    : tab === 'OPEN'
                      ? locked
                        ? 'Nothing open right now.'
                        : 'Nothing open right now. Add a task in the box above, or look in Done for what you finished.'
                      : locked
                      ? 'Nothing to do right now.'
                      : 'Nothing to do right now. Add a task in the box above.'}
            </p>
          ) : tab === 'DONE' || waitingOnly ? (
            <ul className="overflow-hidden rounded-xl border border-gray-200 bg-white">
              {list.map((t) => (
                <TaskRow key={t.id} {...rowProps(t)} />
              ))}
            </ul>
          ) : (
            groupByDue(list, data.today).map((g) => (
              <section key={g.bucket} aria-labelledby={`due-${g.bucket}`} className="space-y-2">
                <h2 id={`due-${g.bucket}`} className={cn('flex items-center gap-1.5 text-[15px] font-semibold', g.bucket === 'overdue' ? 'text-red-700' : 'text-gray-800')}>
                  {g.bucket === 'overdue' && <AlertTriangle className="h-4 w-4" aria-hidden />}
                  {g.label} ({g.tasks.length})
                </h2>
                <ul className="overflow-hidden rounded-xl border border-gray-200 bg-white">
                  {g.tasks.map((t) => (
                    <TaskRow key={t.id} {...rowProps(t)} />
                  ))}
                </ul>
              </section>
            ))
          )}
          {tab === 'DONE' && !waitingOnly && olderLeft > 0 && (
            <button type="button" onClick={loadOlder} disabled={olderLoading} className={cn(kit.secondary, 'h-11')}>
              {olderLoading ? 'Loading…' : `Show older (${olderLeft})`}
            </button>
          )}
        </>
      )}

      {/* Undo toast + other short messages. Always in the page so screen readers hear changes. */}
      <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {undo ? (
          <div key={undo.key} className="pointer-events-auto flex w-full max-w-md flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-gray-900 px-4 py-2 text-base text-white shadow-lg">
            <span className="min-w-0 flex-1 break-words">Marked &quot;{undo.title}&quot; done.</span>
            <button
              ref={undoButton}
              type="button"
              onClick={doUndo}
              className="min-h-[44px] rounded-md px-3 font-semibold underline underline-offset-2 hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              Undo
            </button>
          </div>
        ) : notice ? (
          <NoticeToast text={notice} onDone={() => setNotice(null)} />
        ) : null}
      </div>

      <Dialog open={opened !== null} onOpenChange={(o) => !o && panel.close()}>
        <DialogContent>
          {opened && (
            <TaskPanel
              key={opened.id}
              task={opened}
              today={data.today}
              locked={locked}
              options={{ projects: data.projects, programs: data.programs }}
              reassign={reassign}
              // The timer is for your own tasks, not ones you gave someone else.
              timer={
                data.canTime && !locked && (opened.assigneeId === data.viewerId || opened.assigneeId === null)
                  ? { isRunning: opened.id === runningTaskId, onStart: () => requestStart(opened) }
                  : null
              }
              onArchived={(title) => {
                panel.close()
                setNotice(`Archived "${title}".`)
              }}
            />
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={switchTo !== null}
        title={`Stop '${data.running?.description || 'the running timer'}' and start '${switchTo?.title ?? ''}'?`}
        description="Only one timer runs at a time. The time so far is saved."
        confirmLabel="Stop and start"
        onCancel={() => setSwitchTo(null)}
        onConfirm={() => {
          const t = switchTo
          setSwitchTo(null)
          if (t) run(() => startTimer({ description: t.title, projectId: t.projectId, taskId: t.id }))
        }}
      />

      {data.team.length > 0 && (
        <Dialog open={assignOpen} onOpenChange={setAssignOpen}>
          <DialogContent>
            <DialogHeader className="pr-10 text-left">
              <DialogTitle className="text-lg font-semibold">Assign a task</DialogTitle>
              <DialogDescription className="text-sm text-gray-600">Give one of your ambassadors something to do. They get a notice.</DialogDescription>
            </DialogHeader>
            <AssignTaskForm projects={data.projects.shared} programs={data.programs} initialPerson={null} readOnly={locked} team={data.team} />
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}

/** "Given by me": tasks the viewer set for someone else, with who, status, due date and last update. */
function GivenList({ tasks, today, onOpen }: { tasks: TaskWithPerson[]; today: string; onOpen: (id: string) => void }) {
  if (!tasks.length) {
    return (
      <p className="rounded-xl border border-dashed border-gray-300 bg-white p-6 text-center text-[15px] text-gray-700">
        You haven&apos;t given anyone a task yet. Use &quot;Assign&quot; to give one of your people something to do, and you can follow it here.
      </p>
    )
  }
  return (
    <>
      <p className="text-sm text-gray-600">Tasks you gave to someone else: still open, or finished in the last {DONE_RECENT_DAYS} days.</p>
      <ul className="overflow-hidden rounded-xl border border-gray-200 bg-white">
        {tasks.map((t) => {
          const done = t.group === 'DONE'
          const due = dueLabel(t.dueDate, today, done)
          return (
            <li key={t.id} className="border-t border-gray-100 first:border-t-0">
              <button type="button" onClick={() => onOpen(t.id)} aria-haspopup="dialog" className={`block min-h-[44px] w-full px-4 py-3 text-left sm:px-5 ${kit.ring}`}>
                <span className={cn('block break-words text-base font-semibold', done ? 'text-gray-600 line-through' : 'text-gray-900')}>{t.title}</span>
                <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-gray-700">
                  <span>For {t.assigneeName}</span>
                  <span className={cn('rounded-full px-2 py-px text-xs font-semibold', done ? 'bg-green-100 text-green-800' : t.group === 'DOING' ? 'bg-primary-100 text-primary-800' : 'bg-gray-100 text-gray-800')}>
                    {GROUP_LABELS[t.group]}
                  </span>
                  <span className={cn('inline-flex items-center gap-1', due.kind === 'overdue' && 'font-semibold text-red-700')}>
                    {due.kind === 'overdue' && <AlertTriangle className="h-3.5 w-3.5" aria-hidden />}
                    {due.text}
                  </span>
                  {t.waitingSince && !done && <span className="font-semibold text-amber-800">Waiting on {t.waitingOn || 'someone'}</span>}
                </span>
                {t.lastUpdate && <span className="mt-0.5 block text-[13px] text-gray-600">Last update: {when(t.lastUpdate)}</span>}
              </button>
            </li>
          )
        })}
      </ul>
    </>
  )
}

function NoticeToast({ text, onDone }: { text: string; onDone: () => void }) {
  const done = useRef(onDone)
  done.current = onDone
  useEffect(() => {
    const t = setTimeout(() => done.current(), UNDO_MS)
    return () => clearTimeout(t)
  }, [text])
  return <div className="pointer-events-auto w-full max-w-md break-words rounded-xl bg-gray-900 px-4 py-3 text-base text-white shadow-lg">{text}</div>
}

/** T1: one line, only a title. Enter saves; focus stays in the box for the next one. */
function QuickAdd({ onAdded }: { onAdded: (title: string) => void }) {
  const router = useRouter()
  const [title, setTitle] = useState('')
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)
  const input = useRef<HTMLInputElement>(null)

  const submit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault()
      const text = title.trim()
      if (!text) return setError('Type what the task is, then press Enter.')
      if (busy.current) return
      busy.current = true
      setError(null)
      const r = await createMyTask({ title: text })
      busy.current = false
      if (r.error) return setError(r.error)
      setTitle('')
      onAdded(text)
      input.current?.focus()
      router.refresh()
    },
    [title, onAdded, router]
  )

  return (
    <form onSubmit={submit} className="rounded-xl border border-gray-200 bg-white p-3 sm:p-4" noValidate>
      <label htmlFor="quick-add" className="mb-1 block text-[15px] font-semibold text-gray-900">
        Add a task
      </label>
      <div className="flex gap-2">
        <input
          ref={input}
          id="quick-add"
          value={title}
          maxLength={200}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="What do you need to do?"
          aria-describedby="quick-add-hint"
          aria-invalid={error ? true : undefined}
          autoComplete="off"
          className={cn(kit.input, 'h-11 min-w-0 flex-1 rounded-lg')}
        />
        <button type="submit" className={`h-11 flex-none rounded-lg bg-primary-700 px-4 text-sm font-semibold text-white hover:bg-primary-800 ${kit.ring}`}>
          Add
        </button>
      </div>
      <p id="quick-add-hint" className="mt-1.5 hidden text-[13px] text-gray-600 sm:block">
        Press Enter to add it to To do. Use &quot;Add a task with details&quot; for a due date, project or note.
      </p>
      {error && (
        <p role="alert" className="mt-1 text-sm font-semibold text-red-700">
          {error}
        </p>
      )}
    </form>
  )
}

function RunningBar({ data, basePath, locked, onStop }: { data: MyTasks; basePath: string; locked: boolean; onStop: () => void }) {
  const now = useNow(data.asOf)
  const r = data.running!
  const entry = { startTime: r.startTime, endTime: null }
  const runaway = isRunaway(entry, now)
  const meta = [
    r.task ? GROUP_LABELS[r.task.group] : null,
    r.projectName,
    r.task?.programName,
    r.task?.dueDate ? dueLabel(r.task.dueDate, data.today).text : null,
  ].filter(Boolean)
  return (
    <section
      aria-label="Running now"
      className="flex flex-wrap items-center gap-x-5 gap-y-3 rounded-xl border border-primary-200 bg-primary-50 px-5 py-3.5"
    >
      <span className="rounded-full bg-primary-700 px-2.5 py-0.5 text-xs font-semibold text-white">
        {runaway ? 'Timer still running' : 'Running now'} · {formatHM(entryMs(entry, now) / 60000)}
      </span>
      <div className="min-w-0 flex-[1_1_240px]">
        <div className="break-words text-[15px] font-semibold text-gray-900">{r.description || 'No description'}</div>
        {meta.length > 0 && <div className="mt-0.5 text-[13px] text-gray-600">{meta.join(' · ')}</div>}
      </div>
      {runaway ? (
        // A forgotten timer is stopped by saying when, which the Time page asks.
        <Link href={basePath.replace(/\/tasks$/, '/time')} className={cn(kit.quiet, 'rounded-lg border border-primary-700 bg-white px-4')}>
          Forgot to stop? Fix it on the Time page
        </Link>
      ) : (
        <button
          type="button"
          onClick={onStop}
          disabled={locked}
          className={`h-11 w-[104px] rounded-lg border border-primary-700 bg-white text-sm font-semibold text-primary-700 hover:bg-primary-50 disabled:opacity-60 ${kit.ring}`}
        >
          Stop
        </button>
      )}
    </section>
  )
}

/** T5: overdue is said in words with an icon, never colour alone. */
function DueText({ task, today }: { task: TaskView; today: string }) {
  const due = dueLabel(task.dueDate, today, task.group === 'DONE')
  if (due.flag) {
    const overdue = due.kind === 'overdue'
    return (
      <span className="block text-sm leading-snug">
        <span className={cn('flex items-center gap-1 font-semibold', overdue ? 'text-red-700' : 'text-amber-700')}>
          {overdue ? <AlertTriangle className="h-3.5 w-3.5" aria-hidden /> : <Clock className="h-3.5 w-3.5" aria-hidden />}
          {due.flag}
        </span>
        <span className="block text-gray-700">{due.date}</span>
      </span>
    )
  }
  return <span className={cn('block text-sm', due.kind === 'none' ? 'text-gray-600' : 'text-gray-700')}>{due.text}</span>
}

function TaskRow({
  task,
  showGroup,
  today,
  canTime,
  isRunning,
  disabled,
  onToggle,
  onStart,
  onOpen,
}: {
  task: TaskView
  /** On the Open tab each row says To do or Doing. */
  showGroup: boolean
  today: string
  canTime: boolean
  isRunning: boolean
  disabled: boolean
  onToggle: () => Promise<boolean>
  onStart: () => void
  onOpen: () => void
}) {
  const done = task.group === 'DONE'
  // Ticks at once; the row then moves to its new tab when the list refreshes (or springs back on an error).
  const [ticked, setTicked] = useState<boolean | null>(null)
  return (
    <li className="flex items-start gap-2 border-t border-gray-100 px-4 py-3 first:border-t-0 sm:px-5">
      {/* The padded label gives the small box a 44px tap area. */}
      <label className="-ml-1.5 flex h-11 w-11 flex-none cursor-pointer items-center justify-center">
        <input
          type="checkbox"
          checked={ticked ?? done}
          onChange={async () => {
            setTicked(!done)
            if (!(await onToggle())) setTicked(null)
          }}
          disabled={disabled}
          aria-label={done ? `Mark '${task.title}' not done` : `Mark '${task.title}' done`}
          className="h-5 w-5 rounded border-gray-400 text-primary-700 focus:ring-2 focus:ring-primary-600 focus:ring-offset-2"
        />
      </label>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-2 sm:gap-x-5">
        <button
          type="button"
          onClick={onOpen}
          aria-haspopup="dialog"
          className={`block min-h-[44px] min-w-0 flex-[1_1_320px] rounded-md py-0.5 text-left ${kit.ring}`}
        >
          <span className={cn('block break-words text-base font-semibold', done ? 'text-gray-600 line-through' : 'text-gray-900')}>{task.title}</span>
          <span className="mt-1 block text-[13px] text-gray-600">
            {showGroup && !done && (
              <span className={cn('mr-1.5 inline-block rounded-full px-2 py-px text-xs font-semibold', task.group === 'DOING' ? 'bg-primary-100 text-primary-800' : 'bg-gray-100 text-gray-800')}>
                {GROUP_LABELS[task.group]}
              </span>
            )}
            {projectLine(task.projectName, task.programName)} · {task.source}
            {task.spentMinutes > 0 && <> · Time logged {formatHM(task.spentMinutes)}</>}
            {task.waitingSince && !done && (
              <span className="font-semibold text-amber-800"> · Waiting on {task.waitingOn || 'someone'}</span>
            )}
          </span>
        </button>
        <div className="min-w-0 flex-1 sm:w-[120px] sm:flex-none">
          <DueText task={task} today={today} />
        </div>
        {canTime && !done && (
          isRunning ? (
            <span className="inline-flex h-11 w-[104px] items-center justify-center rounded-lg bg-primary-50 text-sm font-semibold text-primary-800">
              Running
            </span>
          ) : (
            <button
              type="button"
              onClick={onStart}
              disabled={disabled}
              aria-label={`Start the timer on '${task.title}'`}
              className={`h-11 w-[104px] flex-none rounded-lg bg-primary-700 text-sm font-semibold text-white hover:bg-primary-800 disabled:opacity-60 ${kit.ring}`}
            >
              Start
            </button>
          )
        )}
      </div>
    </li>
  )
}

function EmptyState({ basePath, locked, canTime }: { basePath: string; locked: boolean; canTime: boolean }) {
  return (
    <div className="flex flex-col items-center rounded-xl border border-gray-200 bg-white px-6 py-10 text-center">
      <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary-50 text-primary-700" aria-hidden>
        <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <rect x="4" y="4" width="16" height="16" rx="3" />
          <path d="M8.5 12l2.5 2.5 4.5-5" />
        </svg>
      </span>
      {/* Viewing as someone: always about them, in the third person. */}
      <h2 className="mt-4 text-lg font-semibold text-gray-900">{locked ? 'Nothing on their list yet' : 'Nothing on your list yet'}</h2>
      <p className="mt-2 max-w-md text-[15px] text-gray-600">
        {locked
          ? 'They have no tasks yet.'
          : canTime
            ? 'Type your first task in the box above and press Enter, like a call to make or notes to prepare. Then you can start the timer on it with one tap.'
            : 'Type your first task in the box above and press Enter, like a call to make or notes to prepare.'}
      </p>
      {!locked && (
        <Link href={`${basePath}/new`} className={cn(kit.secondary, 'mt-5 h-11 rounded-lg px-[18px] text-[15px]')}>
          <Plus className="h-4 w-4" aria-hidden /> Add a task with details
        </Link>
      )}
      <p className="mt-5 max-w-md text-[13px] text-gray-600">
        {locked
          ? 'When someone on the team gives them a task, it shows up here too, with that person\'s name on it.'
          : 'When someone on the team gives you a task, it shows up here too, with their name on it.'}
      </p>
    </div>
  )
}
