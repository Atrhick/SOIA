'use client'

import { useEffect, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { AlertTriangle, Download } from 'lucide-react'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { AlertBanner } from '@/components/ui/alert-banner'
import { kit } from '@/components/ui/kit/styles'
import { ConfirmDialog } from '@/components/tasks/confirm-dialog'
import { PersonPicker } from '@/components/tasks/assign-task-form'
import { TaskPanel } from '@/components/tasks/task-panel'
import { bulkUpdateTasks, exportAdminTasks, type AdminTaskRow, type AdminTasks } from '@/lib/actions/admin-tasks'
import type { AssigneeOption } from '@/lib/actions/tasks'
import { GROUP_LABELS, dueLabel, projectLine } from '@/lib/tasks/core'
import { useOpenTask } from '@/components/tasks/use-open-task'
import { formatHM } from '@/lib/time'
import { cn } from '@/lib/utils'

type Bulk = 'reassign' | 'due' | 'done'

const when = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

/** The admin list: bulk select (M3), CSV of the filtered list (M4) and the task panel. */
export function AdminTasksClient({ data }: { data: AdminTasks }) {
  const router = useRouter()
  const locked = data.readOnly
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [bulk, setBulk] = useState<Bulk | null>(null)
  const [person, setPerson] = useState<AssigneeOption | null>(null)
  const [dueDate, setDueDate] = useState('')
  const [bulkError, setBulkError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const panel = useOpenTask(data.rows)
  const [exporting, setExporting] = useState(false)

  // Drop ticks for rows no longer in the list (after a filter or a change).
  useEffect(() => {
    setSelected((s) => new Set(Array.from(s).filter((id) => data.rows.some((r) => r.id === id))))
  }, [data.rows])

  const allTicked = data.rows.length > 0 && data.rows.every((r) => selected.has(r.id))
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  const opened = panel.task
  const count = selected.size
  const plural = count === 1 ? 'task' : 'tasks'

  const runBulk = () =>
    startTransition(async () => {
      setBulkError(null)
      const ids = Array.from(selected)
      const r =
        bulk === 'reassign'
          ? person
            ? await bulkUpdateTasks({ action: 'reassign', ids, assigneeId: person.id })
            : { error: 'Pick who the tasks are for.' }
          : bulk === 'due'
            ? await bulkUpdateTasks({ action: 'due', ids, dueDate: dueDate || null })
            : await bulkUpdateTasks({ action: 'done', ids })
      if ('error' in r && r.error) return setBulkError(r.error)
      const changed = 'changed' in r ? r.changed : 0
      setMessage(
        changed === 0
          ? 'Nothing needed changing: those tasks were already set that way.'
          : bulk === 'reassign'
          ? `Re-assigned ${changed} ${changed === 1 ? 'task' : 'tasks'} to ${person?.name}. They got a notice.`
          : bulk === 'due'
            ? `Changed the due date on ${changed} ${changed === 1 ? 'task' : 'tasks'}.`
            : `Marked ${changed} ${changed === 1 ? 'task' : 'tasks'} done.`
      )
      setBulk(null)
      setPerson(null)
      setDueDate('')
      setSelected(new Set())
      router.refresh()
    })

  const exportCsv = async () => {
    setExporting(true)
    setError(null)
    const f = data.filters
    const r = await exportAdminTasks({
      person: f.person ?? undefined,
      role: f.role ?? undefined,
      status: f.status,
      due: f.due ?? undefined,
      program: f.program ?? undefined,
      q: f.q || undefined,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    })
    setExporting(false)
    if ('error' in r) return setError(r.error ?? 'Could not export.')
    // The browser's decoder drops a leading BOM on the way from the server action, so put it back here:
    // without it Excel reads accented names wrongly.
    const body = r.csv.startsWith('\uFEFF') ? r.csv : '\uFEFF' + r.csv
    const url = URL.createObjectURL(new Blob([body], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `tasks-${r.today}.csv`
    a.click()
    URL.revokeObjectURL(url)
    setMessage(`Exported ${r.count} ${r.count === 1 ? 'task' : 'tasks'}${r.capped ? ' (the first 5,000)' : ''}.`)
  }

  return (
    <div className="space-y-3">
      {error && <AlertBanner variant="error" message={error} dismissible onDismiss={() => setError(null)} />}
      {panel.missing && <AlertBanner variant="error" message={panel.missing} dismissible onDismiss={panel.close} />}
      <p role="status" className="min-h-[1.25rem] text-[15px] font-semibold text-green-800">
        {message}
      </p>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[15px] text-gray-700">
          {data.total === 0 ? 'No tasks match.' : data.total > data.rows.length ? `Showing ${data.rows.length} of ${data.total} tasks. Narrow the filters to see the rest.` : `${data.total} ${data.total === 1 ? 'task' : 'tasks'}.`}
        </p>
        <button type="button" onClick={exportCsv} disabled={exporting || data.total === 0} className={cn(kit.secondary, 'h-11')}>
          <Download className="h-4 w-4" aria-hidden /> {exporting ? 'Exporting…' : 'Export CSV'}
        </button>
      </div>

      {count > 0 && !locked && (
        <div role="region" aria-label="Change the ticked tasks" className="flex flex-wrap items-center gap-2 rounded-xl border border-primary-200 bg-primary-50 p-3">
          <span className="mr-1 text-[15px] font-semibold text-gray-900">
            {count} {plural} ticked
          </span>
          <button type="button" onClick={() => setBulk('reassign')} className={cn(kit.secondary, 'h-11')}>
            Re-assign
          </button>
          <button type="button" onClick={() => setBulk('due')} className={cn(kit.secondary, 'h-11')}>
            Change due date
          </button>
          <button type="button" onClick={() => setBulk('done')} className={cn(kit.secondary, 'h-11')}>
            Mark done
          </button>
          <button type="button" onClick={() => setSelected(new Set())} className={kit.quiet}>
            Clear ticks
          </button>
        </div>
      )}

      {data.rows.length === 0 ? (
        <p className={`${kit.card} text-base text-gray-700`}>
          {data.counts.ALL === 0 ? 'No tasks yet. Assign one with the form on this page.' : data.filters.status === 'OPEN' && data.counts.OPEN === 0 ? 'Nothing open right now: every task is done. Pick "All" or "Done" under Status to see finished ones.' : 'No tasks match these filters. Try clearing some of them.'}
        </p>
      ) : (
        <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
          {!locked && (
            <label className="flex min-h-[44px] cursor-pointer items-center gap-3 border-b border-gray-200 bg-gray-50 px-4 text-sm font-semibold text-gray-800 sm:px-5">
              <input
                type="checkbox"
                checked={allTicked}
                onChange={() => setSelected(allTicked ? new Set() : new Set(data.rows.map((r) => r.id)))}
                className="h-5 w-5 rounded border-gray-400 text-primary-700"
              />
              Tick all {data.rows.length} shown
            </label>
          )}
          <ul>
            {data.rows.map((t) => (
              <Row key={t.id} t={t} today={data.today} locked={locked} ticked={selected.has(t.id)} onTick={() => toggle(t.id)} onOpen={() => panel.open(t.id)} />
            ))}
          </ul>
        </div>
      )}

      <ConfirmDialog
        open={bulk === 'reassign'}
        title={`Re-assign ${count} ${plural}?`}
        description="They move to the person you pick, who gets one notice listing them."
        confirmLabel="Yes, re-assign"
        pending={pending}
        error={bulkError}
        onCancel={() => {
          setBulk(null)
          setBulkError(null)
        }}
        onConfirm={runBulk}
      >
        <PersonPicker value={person} onChange={setPerson} disabled={pending} label="Give them to" />
      </ConfirmDialog>
      <ConfirmDialog
        open={bulk === 'due'}
        title={`Change the due date on ${count} ${plural}?`}
        description="Leave the date empty to remove the due date."
        confirmLabel="Yes, change it"
        pending={pending}
        error={bulkError}
        onCancel={() => {
          setBulk(null)
          setBulkError(null)
        }}
        onConfirm={runBulk}
      >
        <div>
          <label htmlFor="bulk-due" className={kit.label}>
            New due date
          </label>
          <input id="bulk-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={kit.input} />
        </div>
      </ConfirmDialog>
      <ConfirmDialog
        open={bulk === 'done'}
        title={`Mark ${count} ${plural} done?`}
        description="They move to Done on each person's list. Each change is recorded in the task's history."
        confirmLabel="Yes, mark done"
        pending={pending}
        error={bulkError}
        onCancel={() => {
          setBulk(null)
          setBulkError(null)
        }}
        onConfirm={runBulk}
      />

      <Dialog open={opened !== null} onOpenChange={(o) => !o && panel.close()}>
        <DialogContent>
          {opened && (
            <TaskPanel
              key={opened.id}
              task={opened}
              today={data.today}
              locked={locked}
              options={{ projects: { shared: data.projects, mine: [] }, programs: data.programs }}
              reassign={{ kind: 'search' }}
              timer={null}
              onArchived={(title) => {
                panel.close()
                setMessage(`Archived "${title}".`)
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}

function Row({ t, today, locked, ticked, onTick, onOpen }: { t: AdminTaskRow; today: string; locked: boolean; ticked: boolean; onTick: () => void; onOpen: () => void }) {
  const done = t.group === 'DONE'
  const due = dueLabel(t.dueDate, today, done)
  return (
    <li className="flex items-start gap-2 border-t border-gray-100 px-4 py-3 first:border-t-0 sm:px-5">
      {!locked && (
        <label className="-ml-1.5 flex h-11 w-11 flex-none cursor-pointer items-center justify-center">
          <input type="checkbox" checked={ticked} onChange={onTick} aria-label={`Tick '${t.title}'`} className="h-5 w-5 rounded border-gray-400 text-primary-700" />
        </label>
      )}
      <div className="flex min-w-0 flex-1 flex-wrap items-start gap-x-5 gap-y-2">
        <button type="button" onClick={onOpen} aria-haspopup="dialog" className={`block min-h-[44px] min-w-0 flex-[1_1_300px] rounded-md text-left ${kit.ring}`}>
          <span className={cn('block break-words text-base font-semibold', done ? 'text-gray-600 line-through' : 'text-gray-900')}>{t.title}</span>
          <span className="mt-1 block text-[13px] text-gray-600">
            For {t.assigneeName} · {(t.assignedById ?? t.createdById) === t.assigneeId ? 'Added by them' : `From ${t.creatorName}`}
          </span>
          <span className="block text-[13px] text-gray-600">
            {projectLine(t.projectName, t.programName)}
            {t.spentMinutes > 0 && ` · Time logged ${formatHM(t.spentMinutes)}`}
          </span>
          {t.waitingSince && !done && (
            <span className="mt-1 block text-[13px] font-semibold text-amber-800">
              Waiting on {t.waitingOn || 'someone'} · since {new Date(t.waitingSince).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'America/Chicago' }).replace(',', '')}
            </span>
          )}
          {t.lastUpdate && <span className="block text-[13px] text-gray-600">Last update: {when(t.lastUpdate)}</span>}
        </button>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
          <span className="rounded-full bg-gray-100 px-2.5 py-0.5 font-semibold text-gray-800">{GROUP_LABELS[t.group]}</span>
          <span className={cn('inline-flex items-center gap-1', due.kind === 'overdue' ? 'font-semibold text-red-700' : due.kind === 'soon' ? 'font-semibold text-amber-700' : 'text-gray-700')}>
            {due.kind === 'overdue' && <AlertTriangle className="h-3.5 w-3.5" aria-hidden />}
            {due.text}
          </span>
        </div>
      </div>
    </li>
  )
}
