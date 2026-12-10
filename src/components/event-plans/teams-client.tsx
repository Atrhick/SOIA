'use client'

import { firstName } from './overview-format'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { StatusPill } from '@/components/event-plans/status-pill'
import { kit } from '@/components/ui/kit/styles'
import { STATUS_META } from '@/lib/event-plans/status'
import { daysToGo } from '@/lib/event-plans/dates'
import type { PlanAdultDTO, PlanTaskDTO, PlanTeamDTO } from '@/lib/event-plans/types'
import { cn } from '@/lib/utils'
import { PlanTaskForm } from './task-form'
import { daysAwayText, formatDay, formatShortDay, lateText, TaskGroupList, todayKeyFrom } from './task-row'
import { TeamMembers } from './teams-members'
import { TeamStatusSummary } from './teams-status'
import { TemplateTasksDialog } from './teams-template'
import { suggestedTasksFor } from '@/lib/event-plans/templates'
import { PlanTaskPanel } from './teams-task-panel'
import { TeamFormDialog } from './teams-team-form'
import { NoBreak } from '@/components/ui/no-break'

/** The viewer's own team (lead first, then member), else the first team. */
function pickTeam(teams: PlanTeamDTO[], viewerId: string, param: string | null): PlanTeamDTO | null {
  if (param) {
    const t = teams.find((x) => x.id === param)
    if (t) return t
  }
  return (
    teams.find((t) => t.lead.id === viewerId) ??
    teams.find((t) => t.members.some((m) => m.userId === viewerId)) ??
    teams[0] ??
    null
  )
}

const byDueTitle = (a: PlanTaskDTO, b: PlanTaskDTO) => (a.dueDay ?? '9999').localeCompare(b.dueDay ?? '9999') || a.title.localeCompare(b.title)

/** The status legend, one unbreakable piece per status so a shape never sits on a line apart from its word. */
function StatusLegend() {
  const parts = (['ON_TRACK', 'AT_RISK', 'BEHIND'] as const).map((s) => {
    const m = STATUS_META[s]
    const why = s === 'AT_RISK' ? ': a task is overdue' : s === 'BEHIND' ? ': a milestone is overdue' : ''
    return `${m.shape}\u00A0${m.word}${why}`
  })
  return (
    <p className="mt-3 text-[13px] text-gray-600">
      {parts.map((p, i) => (
        <span key={p}>
          <span className="inline-flex whitespace-nowrap">
            {p}
            {i < parts.length - 1 ? '\u00A0·' : '.'}
          </span>{' '}
        </span>
      ))}
      Leads set the status at the weekly <NoBreak>check-in</NoBreak>; the app suggests one.
    </p>
  )
}

/** The open task lives in the URL (?task=<id>), like My tasks: Back closes it and the link can be shared. */
function useOpenPlanTask() {
  const params = useSearchParams()
  const openId = params.get('task')
  const pushed = useRef(false)
  // What opened the task (its title or comments button), so focus can go back there later.
  const opener = useRef<HTMLElement | null>(null)
  const open = (id: string) => {
    const a = document.activeElement
    opener.current = a instanceof HTMLElement && a !== document.body ? a : null
    const url = new URL(window.location.href)
    url.searchParams.set('task', id)
    window.history.pushState(null, '', url)
    pushed.current = true
  }
  const close = () => {
    if (pushed.current) {
      pushed.current = false
      window.history.back()
      return
    }
    const url = new URL(window.location.href)
    url.searchParams.delete('task')
    window.history.replaceState(null, '', url)
  }
  return { openId, open, close, opener }
}

export function TeamsClient({ plan, viewerId, teamParam }: { plan: PlanAdultDTO; viewerId: string; teamParam: string | null }) {
  const { header } = plan
  const todayKey = todayKeyFrom(header.eventDay, header.daysToGo)
  const team = pickTeam(plan.teams, viewerId, teamParam)
  const router = useRouter()
  const { openId, open, close, opener } = useOpenPlanTask()
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<PlanTaskDTO | undefined>(undefined)
  const [showDone, setShowDone] = useState(false)
  const [templateOpen, setTemplateOpen] = useState(false)
  const [teamFormOpen, setTeamFormOpen] = useState(false)
  const [editTeamOpen, setEditTeamOpen] = useState(false)
  const addTeamBtn = useRef<HTMLButtonElement>(null)
  const canAddTeam = header.canEditPlan
  // "Add a team" from the Overview links here as /teams#add-team: open the form straight away.
  useEffect(() => {
    if (canAddTeam && window.location.hash === '#add-team') {
      setTeamFormOpen(true)
      const url = new URL(window.location.href)
      url.hash = ''
      window.history.replaceState(null, '', url)
    }
  }, [canAddTeam])
  // After "Add from template" the button that opened it may be gone (no suggestions left, or the empty state
  // replaced by the list). Once the new tasks are in, put focus back on that button or on the first new task.
  const templateOpener = useRef<HTMLElement | null>(null)
  const tasksBeforeTemplate = useRef<Set<string> | null>(null)

  const openTask = openId ? plan.tasks.find((t) => t.id === openId) ?? null : null
  const teamTasks = useMemo(() => (team ? plan.tasks.filter((t) => t.teamId === team.id) : []), [plan.tasks, team])
  const byDue = byDueTitle
  // Grouped by when, as in the mock-up: Overdue / Next 2 weeks / Later (no date = Later). Done stays folded away.
  const openTasks = teamTasks.filter((t) => t.group !== 'DONE')
  const overdue = openTasks.filter((t) => t.overdue).sort(byDue)
  const soon = openTasks.filter((t) => !t.overdue && t.dueDay !== null && daysToGo(t.dueDay, todayKey) <= 14).sort(byDue)
  const soonIds = new Set(soon.map((t) => t.id))
  const later = openTasks.filter((t) => !t.overdue && !soonIds.has(t.id)).sort(byDue)
  const done = teamTasks.filter((t) => t.group === 'DONE').sort(byDue)
  const openCount = teamTasks.length - done.length
  const canAdd = plan.teams.some((t) => t.canEdit)
  // Template tasks this team doesn't have yet (none for a custom team with no template match).
  const suggestions = useMemo(
    () => (team && team.canEdit ? suggestedTasksFor(header.kind, team.name, teamTasks.map((t) => t.title)) : []),
    [header.kind, team, teamTasks]
  )

  useEffect(() => {
    const before = tasksBeforeTemplate.current
    if (!before) return
    const added = teamTasks.filter((t) => !before.has(t.id))
    if (added.length === 0) return
    const first = [...added].sort(byDueTitle)[0]
    // Wait for the dialog's closing animation (it returns focus itself if its opener is still there).
    const timer = window.setTimeout(() => {
      tasksBeforeTemplate.current = null
      const active = document.activeElement
      if (active && active !== document.body && active.isConnected) return
      const opener = templateOpener.current
      if (opener && opener.isConnected) return opener.focus()
      // The task's row (table from sm, card on phones): focus the title button of the one on screen.
      const selects = Array.from(document.querySelectorAll<HTMLElement>(`[id$="-status-${CSS.escape(first.id)}"]`))
      for (const sel of selects) {
        const row = sel.closest('tr, li, article')
        const btn = row?.querySelector<HTMLButtonElement>('button')
        if (btn && btn.offsetParent !== null) return btn.focus()
      }
      document.querySelector<HTMLElement>('#tasks-h')?.focus()
    }, 300)
    return () => window.clearTimeout(timer)
  }, [teamTasks])

  const openTemplate = () => {
    const a = document.activeElement
    templateOpener.current = a instanceof HTMLElement && a !== document.body ? a : null
    setTemplateOpen(true)
  }

  const startAdd = () => {
    setEditing(undefined)
    setFormOpen(true)
  }

  const teamForm = canAddTeam && (
    <TeamFormDialog open={teamFormOpen} onClose={() => setTeamFormOpen(false)} plan={plan} returnFocusTo={() => addTeamBtn.current} />
  )

  if (plan.teams.length === 0) {
    return (
      <section className={cn(kit.card, 'mt-4')}>
        <h2 className="text-lg font-semibold text-gray-900">No teams yet</h2>
        <p className="mt-1 text-gray-700">
          <NoBreak>{canAddTeam
            ? 'Add the first team: give it a name, an adult lead and what it owns. Each team gets its own channel.'
            : 'This plan has no teams yet. The event lead or an admin adds them here.'}</NoBreak>
        </p>
        {canAddTeam && (
          <button ref={addTeamBtn} type="button" onClick={() => setTeamFormOpen(true)} className={cn(kit.primary, 'mt-3 h-11')}>
            Add a team
          </button>
        )}
        {teamForm}
      </section>
    )
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {/* Team picker: a select on phones (one line instead of a stack of cards), cards from sm up. */}
      <div className="sm:hidden">
        <label htmlFor="team-picker" className="mb-1 block text-sm font-semibold text-gray-900">
          Team
        </label>
        <select
          id="team-picker"
          value={team?.id ?? ''}
          onChange={(e) => router.push(`${header.basePath}/teams?team=${e.target.value}`, { scroll: false })}
          className={cn(kit.input, 'h-11 rounded-lg font-semibold')}
        >
          {plan.teams.map((t) => {
            const st = t.status ?? t.suggested
            return (
              <option key={t.id} value={t.id}>
                {t.name} · {STATUS_META[st].shape} {t.status ? STATUS_META[st].word : `Suggested: ${STATUS_META[st].word}`}
              </option>
            )
          })}
        </select>
        {canAddTeam && (
          <button type="button" onClick={() => setTeamFormOpen(true)} className={cn(kit.secondary, 'mt-2 h-11 w-full')}>
            Add a team
          </button>
        )}
      </div>
      <nav aria-label="Teams" className="hidden grid-cols-1 gap-2 sm:grid sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4">
        {plan.teams.map((t) => {
          const current = team?.id === t.id
          return (
            <Link
              key={t.id}
              href={`${header.basePath}/teams?team=${t.id}`}
              aria-current={current ? 'true' : undefined}
              scroll={false}
              className={cn(
                'flex min-h-[44px] min-w-0 flex-col items-start gap-1 rounded-lg border px-3 py-2 text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600',
                current ? 'border-2 border-primary-700 bg-primary-50 text-primary-900' : 'border-gray-200 bg-white text-gray-900 hover:bg-gray-50'
              )}
            >
              <span className="break-words">{t.name}</span>
              {t.status ? (
                <StatusPill status={t.status} size="sm" />
              ) : (
                <span className="flex flex-wrap items-center gap-1 text-[13px] font-normal text-gray-600">
                  Suggested: <StatusPill status={t.suggested} size="sm" />
                </span>
              )}
            </Link>
          )
        })}
        {canAddTeam && (
          <button
            ref={addTeamBtn}
            type="button"
            onClick={() => setTeamFormOpen(true)}
            className="flex min-h-[44px] min-w-0 items-center justify-center rounded-lg border border-dashed border-gray-300 bg-white px-3 py-2 text-sm font-semibold text-primary-700 hover:bg-gray-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600"
          >
            + Add a team
          </button>
        )}
      </nav>

      {team && (
        <>
          {/* Team card */}
          <section aria-labelledby="team-h" className={kit.card}>
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 flex-1 basis-[280px]">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 id="team-h" className="text-lg font-semibold text-gray-900">
                    {team.name}
                  </h2>
                  {team.status && <StatusPill status={team.status} />}
                  <span className="text-sm text-gray-700">
                    <NoBreak>{team.done}</NoBreak> of {team.total} done
                  </span>
                </div>
                {(team.owns || team.doesntOwn) && (
                  <div className="mt-2 space-y-0.5 text-sm text-gray-700">
                    {team.owns && (
                      <p>
                        <strong className="text-gray-900">Owns:</strong> {team.owns}
                      </p>
                    )}
                    {team.doesntOwn && (
                      <p>
                        <strong className="text-gray-900">Doesn&apos;t own:</strong> {team.doesntOwn}
                      </p>
                    )}
                  </div>
                )}
                <div className="mt-3 flex flex-wrap gap-3">
                  {team.channelHref && (
                    <Link href={team.channelHref} className={cn(kit.secondary, 'h-11')}>
                      Team channel
                    </Link>
                  )}
                  {team.canEdit && (
                    <button type="button" onClick={() => setEditTeamOpen(true)} className={cn(kit.secondary, 'h-11')}>
                      Edit team
                    </button>
                  )}
                </div>
              </div>
              <div className="min-w-0 flex-1 basis-[260px]">
                <TeamStatusSummary team={team} checkIn={plan.checkIn} />
              </div>
            </div>

            <div className="mt-4">
              <TeamMembers team={team} assignable={plan.assignable} canTakeMinors={!team.adultsOnly && header.safeguardingLead !== null} />
            </div>

            <div className="mt-4 flex flex-wrap gap-3">
              {team.statusNote && (
                <div className="min-w-0 flex-[2_1_260px] rounded-lg border border-gray-200 bg-gray-50 px-3.5 py-3 text-sm">
                  <div className="text-[13px] font-semibold text-gray-700">
                    Status note
                    <NoBreak>{team.statusSetBy ? ` · ${firstName(team.statusSetBy.name)}` : ''}</NoBreak>
                    <NoBreak>{team.statusSetAt ? ` · ${formatShortDay(team.statusSetAt.slice(0, 10))}` : ''}</NoBreak>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap break-words text-gray-900"><NoBreak>{team.statusNote}</NoBreak></p>
                </div>
              )}
              <div className="min-w-0 flex-[1_1_200px] rounded-lg border border-gray-200 bg-gray-50 px-3.5 py-3 text-sm">
                <div className="text-[13px] font-semibold text-gray-700">Next milestone</div>
                {team.nextMilestone ? (
                  <>
                    <div className="mt-1 font-medium text-gray-900"><NoBreak>{team.nextMilestone.name}</NoBreak></div>
                    {team.nextMilestone.dueDay &&
                      (team.nextMilestone.overdue ? (
                        <div className="text-[13px] font-semibold text-[#B91C1C]">
                          <span aria-hidden>▲ </span>Was due <NoBreak>{formatDay(team.nextMilestone.dueDay)}</NoBreak> · <NoBreak>{lateText(team.nextMilestone.dueDay, todayKey)}</NoBreak>
                        </div>
                      ) : (
                        <div className="text-[13px] text-gray-700">
                          <NoBreak>{formatDay(team.nextMilestone.dueDay)}</NoBreak> · <NoBreak>{daysAwayText(team.nextMilestone.dueDay, todayKey)}</NoBreak>
                        </div>
                      ))}
                  </>
                ) : (
                  <div className="mt-1 text-gray-700">No milestone for this team yet.</div>
                )}
              </div>
            </div>
            <StatusLegend />
          </section>

          {/* Tasks */}
          <section aria-labelledby="tasks-h" className="min-w-0 rounded-2xl border border-gray-200 bg-white py-4">
            <div className="flex flex-wrap items-start justify-between gap-3 px-4">
              <div className="min-w-0">
                <h2 id="tasks-h" tabIndex={-1} className="text-lg focus:outline-none font-semibold text-gray-900">
                  Tasks
                </h2>
                <p className="text-sm text-gray-700">
                  {openCount} open · one owner per task · dates count back from {formatShortDay(header.eventDay)}
                </p>
              </div>
              {team.canEdit && (
                <div className="flex flex-wrap gap-3">
                  {teamTasks.length > 0 && suggestions.length > 0 && (
                    <button type="button" onClick={openTemplate} className={cn(kit.secondary, 'h-11')}>
                      Add from template
                    </button>
                  )}
                  <button type="button" onClick={startAdd} className={cn(kit.primary, 'h-11')}>
                    Add task
                  </button>
                </div>
              )}
            </div>

            {teamTasks.length === 0 ? (
              <div className="mx-4 mt-4 rounded-lg border border-dashed border-gray-300 p-4">
                <h3 className="font-semibold text-gray-900">No tasks yet</h3>
                <p className="mt-1 text-sm text-gray-700">
                  <NoBreak>{team.owns ? `What this team owns: ${team.owns.replace(/\.$/, '')}. ` : ''}</NoBreak>
                  {!team.canEdit
                    ? 'The team lead adds the first tasks.'
                    : suggestions.length > 0
                      ? `Start from the ${suggestions.length} suggested tasks for this team, or add your own.`
                      : 'Add the first task to get started.'}
                </p>
                {team.canEdit && (
                  <div className="mt-3 flex flex-wrap gap-3">
                    {suggestions.length > 0 && (
                      <button type="button" onClick={openTemplate} className={cn(kit.primary, 'h-11')}>
                        Use suggested tasks
                      </button>
                    )}
                    <button type="button" onClick={startAdd} className={cn(kit.secondary, 'h-11')}>
                      Add first task
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <>
                <TaskGroupList heading="▲ Overdue" headingClass="text-[#B91C1C]" tasks={overdue} todayKey={todayKey} onOpen={open} openId={openId} />
                <TaskGroupList heading="Next 2 weeks" tasks={soon} todayKey={todayKey} onOpen={open} openId={openId} />
                <TaskGroupList heading="Later" tasks={later} todayKey={todayKey} onOpen={open} openId={openId} />
                {openTasks.length === 0 && <p className="mx-4 mt-4 text-sm text-gray-700">Every task on this team is done.</p>}
                {done.length > 0 &&
                  (showDone ? (
                    <TaskGroupList heading="Done" tasks={done} todayKey={todayKey} onOpen={open} openId={openId} />
                  ) : (
                    <div className="mt-4 px-4">
                      <button type="button" onClick={() => setShowDone(true)} className={cn(kit.secondary, 'h-11')}>
                        <span>Show {done.length} done <NoBreak>{done.length === 1 ? 'task' : 'tasks'}</NoBreak></span>
                      </button>
                    </div>
                  ))}
              </>
            )}
          </section>
        </>
      )}

      {team && team.canEdit && (
        <TemplateTasksDialog
          open={templateOpen}
          onClose={() => setTemplateOpen(false)}
          teamId={team.id}
          teamName={team.name}
          eventDay={header.eventDay}
          todayKey={todayKey}
          suggestions={suggestions}
          onAdded={() => {
            tasksBeforeTemplate.current = new Set(teamTasks.map((t) => t.id))
          }}
        />
      )}
      {teamForm}
      {team && team.canEdit && (
        <TeamFormDialog open={editTeamOpen} onClose={() => setEditTeamOpen(false)} plan={plan} team={team} />
      )}
      <PlanTaskPanel
        task={openTask}
        plan={plan}
        todayKey={todayKey}
        onClose={close}
        returnFocusTo={() => opener.current}
        onEdit={(t) => {
          close()
          setEditing(t)
          setFormOpen(true)
        }}
      />
      {(canAdd || editing) && (
        <PlanTaskForm
          planId={header.planId}
          teams={plan.teams}
          assignable={plan.assignable}
          eventDay={header.eventDay}
          task={editing}
          defaultTeamId={team?.id}
          returnFocusTo={() => opener.current}
          open={formOpen}
          onClose={() => {
            setFormOpen(false)
            setEditing(undefined)
          }}
        />
      )}
    </div>
  )
}
