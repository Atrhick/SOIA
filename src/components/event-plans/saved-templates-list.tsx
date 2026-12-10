'use client'

import { useId, useRef, useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ConfirmDialog } from '@/components/tasks/confirm-dialog'
import { archiveSavedTemplate, renameSavedTemplate, restoreSavedTemplate } from '@/lib/actions/event-plan-templates'
import { formatMoney } from '@/lib/event-plans/budget'
import { fmtClock, offsetLabel } from '@/lib/event-plans/dates'
import { TEMPLATE_NAME_MAX } from '@/lib/event-plans/saved-templates'
import type { SavedTemplateAdminRow } from '@/lib/event-plans/saved-templates-server'
import type { SavedTemplateData } from '@/lib/event-plans/types'
import { cn } from '@/lib/utils'
import { KIND_LABEL, fmtDay, plural } from './overview-format'
import { nb, NoBreak } from '@/components/ui/no-break'

const btn =
  'inline-flex min-h-[44px] items-center justify-center rounded-lg border border-gray-300 bg-white px-4 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-60'
const field =
  'min-h-[44px] w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-base text-gray-900 focus:border-primary-700 focus:outline-none focus:ring-2 focus:ring-primary-200 sm:text-sm'

const DECIDER: Record<SavedTemplateData['whatIfs'][number]['decider'], string> = {
  TEAM_LEAD: 'Team lead',
  EVENT_LEAD: 'Event lead',
  SAFEGUARDING_LEAD: 'Safeguarding lead',
}

function teamName(data: SavedTemplateData, key: string | null): string | null {
  return key ? data.teams.find((t) => t.key === key)?.name ?? null : null
}

/** "What's inside": teams and tasks, milestones, run of show, what-ifs, budget lines, report. */
function Inside({ row }: { row: SavedTemplateAdminRow }) {
  const data = row.data
  if (!data) return <p className="text-sm text-red-700">This template can&apos;t be read, so it isn&apos;t offered at <NoBreak>set-up</NoBreak>.</p>
  const h = 'text-sm font-semibold text-gray-900'
  const li = 'break-words text-sm text-gray-700'
  return (
    <div className="flex min-w-0 flex-col gap-4 border-t border-gray-100 pt-3">
      <div>
        <h3 className={h}>Teams and tasks</h3>
        {data.teams.length === 0 ? (
          <p className="text-sm text-gray-600">No teams.</p>
        ) : (
          <ul className="mt-1 flex flex-col gap-3">
            {data.teams.map((t) => (
              <li key={t.key} className="min-w-0 rounded-lg border border-gray-200 p-3">
                <div className="break-words font-medium text-gray-900">
                  {t.name} <span className="text-[13px] font-normal text-gray-600">· {plural(t.tasks.length, 'task')}{t.adultsOnly ? ' · Adults only' : ''}{t.handlesGuests ? ' · Runs guests' : ''}</span>
                </div>
                {t.owns && <div className="break-words text-[13px] text-gray-700">Owns: {t.owns}</div>}
                {t.doesntOwn && <div className="break-words text-[13px] text-gray-600">Doesn&apos;t own: {t.doesntOwn}</div>}
                {t.tasks.length > 0 && (
                  <ul className="mt-2 flex flex-col gap-1">
                    {t.tasks.map((task, i) => (
                      <li key={i} className={li}>
                        <span className="text-gray-900"><NoBreak>{task.title}</NoBreak></span>
                        <span className="text-gray-600"> · {offsetLabel(task.offset)}</span>
                        {task.note && <span className="block text-[13px] text-gray-700">Last time: <NoBreak>{task.note}</NoBreak></span>}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <h3 className={h}>Milestones</h3>
        {data.milestones.length === 0 ? (
          <p className="text-sm text-gray-600">None.</p>
        ) : (
          <ul className="mt-1 flex flex-col gap-1">
            {data.milestones.map((m, i) => (
              <li key={i} className={li}>
                {m.name} <span className="text-gray-600">· {offsetLabel(m.offset)}{teamName(data, m.teamKey) ? ` · ${teamName(data, m.teamKey)}` : ''}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <h3 className={h}>Run of show</h3>
        {data.runOfShow.length === 0 ? (
          <p className="text-sm text-gray-600">None.</p>
        ) : (
          <ul className="mt-1 flex flex-col gap-1">
            {data.runOfShow.map((r, i) => (
              <li key={i} className={li}>
                <span className="text-gray-600">{offsetLabel(r.dayOffset)} · {fmtClock(r.startTime)} · {r.minutes} min · </span>
                <NoBreak>{r.title}</NoBreak>
                {r.place ? <span className="text-gray-600"> · <NoBreak>{r.place}</NoBreak></span> : null}
                <span className="text-gray-600"> · On point: {teamName(data, r.ownerTeamKey) ? `${teamName(data, r.ownerTeamKey)} lead` : 'Not assigned'}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <h3 className={h}>If something goes wrong</h3>
        {data.whatIfs.length === 0 ? (
          <p className="text-sm text-gray-600">None.</p>
        ) : (
          <ul className="mt-1 flex flex-col gap-2">
            {data.whatIfs.map((w, i) => (
              <li key={i} className={li}>
                <span className="font-medium text-gray-900"><NoBreak>{w.situation}</NoBreak></span>
                <span className="block">{w.response}</span>
                <span className="block text-[13px] text-gray-600">
                  Decides: {w.decider === 'TEAM_LEAD' && teamName(data, w.deciderTeamKey) ? `${teamName(data, w.deciderTeamKey)} lead` : DECIDER[w.decider]}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <h3 className={h}>Budget lines</h3>
        {data.budgetLines.length === 0 ? (
          <p className="text-sm text-gray-600">None.</p>
        ) : (
          <ul className="mt-1 flex flex-col gap-1">
            {data.budgetLines.map((l, i) => (
              <li key={i} className={li}>
                {l.kind === 'INCOME' ? 'Income' : 'Cost'}: {l.name}
                <span className="text-gray-600">
                  {teamName(data, l.teamKey) ? ` · ${teamName(data, l.teamKey)}` : ''}
                  {l.isContingency ? ' · Contingency' : ''}
                  {l.plannedCents !== null ? ` · planned ${formatMoney(l.plannedCents)}` : ' · no amount'}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {row.report && (
        <div>
          <h3 className={h}>Debrief report</h3>
          {row.report.goals.length > 0 && (
            <ul className="mt-1 flex flex-col gap-1">
              {row.report.goals.map((g) => (
                <li key={g.id} className={li}>
                  <span className="text-gray-900"><NoBreak>{g.measure}</NoBreak></span>: goal {g.goal || '—'}, result {g.result || '—'}
                  {g.note ? <span className="block text-[13px] text-gray-600"><NoBreak>{g.note}</NoBreak></span> : null}
                </li>
              ))}
            </ul>
          )}
          {row.report.lessons.length > 0 && (
            <>
              <p className="mt-2 text-[13px] font-semibold text-gray-900">Lessons</p>
              <ul className="mt-1 list-disc pl-5">
                {row.report.lessons.map((l, i) => (
                  <li key={i} className={li}>{l}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  )
}

function TemplateCard({ row, readOnly }: { row: SavedTemplateAdminRow; readOnly: boolean }) {
  const router = useRouter()
  const uid = useId()
  const nameRef = useRef<HTMLInputElement>(null)
  const [showInside, setShowInside] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [name, setName] = useState(row.name)
  const [nameError, setNameError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirm, setConfirm] = useState(false)
  const [pending, startTransition] = useTransition()
  const archived = row.archivedOn !== null

  const rename = (e: React.FormEvent) => {
    e.preventDefault()
    const clean = name.replace(/\s+/g, ' ').trim()
    const problem = !clean ? 'Give the template a name' : clean.length > TEMPLATE_NAME_MAX ? `Keep the name under ${TEMPLATE_NAME_MAX} characters` : null
    setNameError(problem)
    if (problem) {
      nameRef.current?.focus()
      return
    }
    startTransition(async () => {
      const r = await renameSavedTemplate({ templateId: row.id, name: clean })
      if (!r.ok) {
        setNameError(r.error)
        nameRef.current?.focus()
        return
      }
      setRenaming(false)
      router.refresh()
    })
  }

  return (
    <li className={cn('flex min-w-0 flex-col gap-3 rounded-xl border bg-white p-4', archived ? 'border-gray-200 bg-gray-50' : 'border-gray-200')}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="break-words text-base font-semibold text-gray-900">
            {row.name}
            <span className="ml-2 rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-700">{KIND_LABEL[row.kind]}</span>
            {archived && <span className="ml-2 rounded-full bg-gray-200 px-2 py-0.5 text-xs font-medium text-gray-700">Archived</span>}
          </h2>
          <p className="mt-0.5 break-words text-[13px] text-gray-600">
            From{' '}
            {row.fromPlanId ? (
              <Link href={`/admin/plans/${row.fromPlanId}`} className="text-primary-700 underline underline-offset-2 hover:text-primary-900">
                {row.fromEventName}
              </Link>
            ) : (
              row.fromEventName
            )}{' '}
            · {fmtDay(row.fromEventDay, { year: true })} · saved {fmtDay(row.savedOn, { year: true })}
            {archived ? ` · archived ${fmtDay(row.archivedOn, { year: true })}` : ''}
          </p>
          <p className="text-[13px] text-gray-700">
            {plural(row.teamCount, 'team')} · {plural(row.taskCount, 'task')} · {plural(row.milestoneCount, 'milestone')}
            <NoBreak>{row.data ? nb(` · ${plural(row.data.runOfShow.length, 'run-of-show row')} · ${plural(row.data.budgetLines.length, 'budget line')}`) : ''}</NoBreak>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btn} aria-expanded={showInside} aria-controls={`${uid}-inside`} onClick={() => setShowInside((v) => !v)}>
            <NoBreak>{showInside ? 'Hide what’s inside' : 'What’s inside'}</NoBreak>
          </button>
          {!readOnly && !renaming && (
            <button
              type="button"
              className={btn}
              onClick={() => {
                setName(row.name)
                setNameError(null)
                setRenaming(true)
                setTimeout(() => nameRef.current?.focus(), 0)
              }}
            >
              Rename
            </button>
          )}
          {!readOnly && !archived && (
            <button type="button" className={btn} onClick={() => { setError(null); setConfirm(true) }}>
              Archive
            </button>
          )}
          {!readOnly && archived && (
            <button
              type="button"
              className={btn}
              disabled={pending}
              onClick={() =>
                startTransition(async () => {
                  setError(null)
                  const r = await restoreSavedTemplate({ templateId: row.id })
                  if (!r.ok) setError(r.error)
                  router.refresh()
                })
              }
            >
              Restore
            </button>
          )}
        </div>
      </div>

      {renaming && (
        <form onSubmit={rename} noValidate className="flex flex-col gap-2 sm:flex-row sm:items-start">
          <div className="min-w-0 flex-1">
            <label htmlFor={`${uid}-name`} className="sr-only">New name for {row.name}</label>
            <input
              id={`${uid}-name`}
              ref={nameRef}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={cn(field, nameError && 'border-red-700')}
              aria-invalid={nameError ? true : undefined}
              aria-describedby={nameError ? `${uid}-name-err` : undefined}
            />
            {nameError && (
              <p id={`${uid}-name-err`} className="mt-1 text-[13px] text-red-700">
                <span aria-hidden="true">▲ </span>
                {nameError}
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={pending}
              className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-primary-700 px-4 text-sm font-semibold text-white hover:bg-primary-800 disabled:opacity-60"
            >
              {pending ? 'Saving...' : 'Save name'}
            </button>
            <button type="button" className={btn} onClick={() => setRenaming(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {error && !confirm && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"><NoBreak>{error}</NoBreak></div>
      )}

      <div id={`${uid}-inside`} hidden={!showInside}>
        {showInside && <Inside row={row} />}
      </div>

      <ConfirmDialog
        open={confirm}
        title={`Archive the template ${row.name}?`}
        confirmLabel="Yes, archive it"
        pending={pending}
        error={error}
        onCancel={() => setConfirm(false)}
        onConfirm={() =>
          startTransition(async () => {
            const r = await archiveSavedTemplate({ templateId: row.id })
            if (!r.ok) {
              setError(r.error)
              return
            }
            setConfirm(false)
            router.refresh()
          })
        }
      >
        <ul className="list-disc space-y-1.5 pl-5 text-[15px] text-gray-700">
          <li>It leaves the &quot;Saved&quot; list when you plan an event.</li>
          <li>Plans already made from it keep working: they have their own copy.</li>
          <li>You can restore it from this page.</li>
        </ul>
      </ConfirmDialog>
    </li>
  )
}

export function SavedTemplatesList({ rows, readOnly }: { rows: SavedTemplateAdminRow[]; readOnly: boolean }) {
  if (rows.length === 0) {
    return (
      <div className="rounded-xl border border-gray-200 bg-white p-6 text-sm text-gray-700">
        No saved templates yet. Once an event day has passed, open the plan&apos;s Debrief and use &quot;Save as template&quot;.
      </div>
    )
  }
  return (
    <>
      {readOnly && (
        <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          Viewing as another user: you can look, but not rename or archive.
        </p>
      )}
      <ul className="flex flex-col gap-4">
        {rows.map((r) => (
          <TemplateCard key={r.id} row={r} readOnly={readOnly} />
        ))}
      </ul>
    </>
  )
}
