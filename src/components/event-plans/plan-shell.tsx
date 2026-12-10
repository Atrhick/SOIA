'use client'

import { useState } from 'react'
import Link from 'next/link'
import type { PlanAdultDTO, PlanShellProps, PlanTab, PlanTeamDTO } from '@/lib/event-plans/types'
import { PlanTaskForm } from '@/components/event-plans/task-form'
import { cn } from '@/lib/utils'
import { KIND_LABEL, daysToGoWords, fmtDay, plansListPath } from './overview-format'

/**
 * The plan header and tab bar every plan page sits in: breadcrumb, H1 + pills, days to go,
 * "Plan channel", "Files", "Add task", and the tabs. The app's own sidebar and header are around it.
 *
 * `addTask` is optional (not in the shared contract): pass `addTaskProps(plan)` from
 * overview-format.tsx to offer "Add task". Left out or null = no button.
 */
export type PlanShellFullProps = PlanShellProps & {
  addTask?: { teams: PlanTeamDTO[]; assignable: PlanAdultDTO['assignable'] } | null
}

const TABS: { key: PlanTab; label: string; path: string }[] = [
  { key: 'overview', label: 'Overview', path: '' },
  { key: 'check-in', label: 'Check-in', path: '/check-in' },
  { key: 'teams', label: 'Teams & tasks', path: '/teams' },
  { key: 'timeline', label: 'Timeline', path: '/timeline' },
  { key: 'people', label: 'People', path: '/people' },
  { key: 'run-of-show', label: 'Run of show', path: '/run-of-show' },
  { key: 'budget', label: 'Budget', path: '/budget' },
  { key: 'files', label: 'Files', path: '/files' },
]

// flex-1 on phones so the buttons share one row (never "Add task" alone on a line); natural width from sm.
const btnBase = 'inline-flex min-h-[44px] flex-1 items-center justify-center whitespace-nowrap rounded-lg px-3 text-sm sm:flex-none sm:px-4'
const btnOutline =
  `${btnBase} border border-gray-300 bg-white font-medium text-gray-700 hover:bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-700`

export function PlanShell({ header, current, children, addTask }: PlanShellFullProps) {
  const [taskOpen, setTaskOpen] = useState(false)
  const togo = daysToGoWords(header.daysToGo)
  const place = header.location ? ` · ${header.location}` : ''

  return (
    <div className="flex min-w-0 flex-col gap-5">
      {/* One layout for every role: below 1280px the days box and buttons always sit on their own row under
          the title; from 1280px they always sit to its right (the title column shrinks, it never wraps them). */}
      <div className="flex flex-col gap-3 xl:flex-row xl:items-start xl:justify-between">
        <div className="flex min-w-0 flex-col gap-2 xl:flex-1">
          <nav aria-label="Breadcrumb" className="text-[13px] text-gray-600">
            {/* Underlined (not colour alone) and at least 24px tall to tap. */}
            <Link
              href={plansListPath(header.basePath)}
              className="inline-flex min-h-[24px] items-center text-primary-700 underline underline-offset-2 hover:text-primary-900"
            >
              Event plans
            </Link>
            <span aria-hidden="true"> / </span>
            <span>{KIND_LABEL[header.kind]} plan</span>
          </nav>
          <h1 className="min-w-0 break-words text-2xl font-semibold text-gray-900">{header.eventName}</h1>
          <ul className="flex flex-wrap gap-2 text-[13px]" aria-label="About this plan">
            <li className="rounded-full bg-gray-100 px-2.5 py-1 text-gray-700">{KIND_LABEL[header.kind]}</li>
            <li className="rounded-full bg-gray-100 px-2.5 py-1 text-gray-700">
              {fmtDay(header.eventDay, { year: true })}
              {place}
            </li>
            <li className="rounded-full bg-gray-100 px-2.5 py-1 text-gray-700">Event lead: {header.eventLead.name}</li>
            <li className="rounded-full bg-gray-100 px-2.5 py-1 text-gray-700">
              Safeguarding lead: {header.safeguardingLead ? header.safeguardingLead.name : 'not set yet'}
            </li>
          </ul>
        </div>

        <div className="flex flex-wrap items-center gap-2 xl:flex-none xl:flex-nowrap">
          <div className="flex-none rounded-xl bg-primary-900 px-4 py-2.5 text-center text-white">
            <div className="text-2xl font-bold leading-none">{togo.big}</div>
            <div className="mt-1 text-xs text-primary-200">{togo.small}</div>
          </div>
          {/* No min-w-0: the group keeps its buttons' width, so on a narrow phone it moves under the days box as a whole. */}
          <div className="flex flex-1 gap-2 xl:flex-none">
          {header.channelHref && (
            <Link href={header.channelHref} className={btnOutline}>
              Plan channel
            </Link>
          )}
          {header.filesHref && (
            <Link href={header.filesHref} className={btnOutline}>
              Files
            </Link>
          )}
          {addTask && (
            <button
              type="button"
              onClick={() => setTaskOpen(true)}
              className={`${btnBase} bg-primary-700 font-semibold text-white hover:bg-primary-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-700`}
            >
              Add task
            </button>
          )}
          </div>
        </div>
      </div>

      {/* The tabs wrap onto a second row when they don't fit (phones), so none is hidden and nothing scrolls
          sideways; no overflow here, so the focus ring is never clipped. */}
      <nav aria-label="Plan sections" className="w-full min-w-0 border-b border-gray-200">
        <ul className="flex flex-wrap gap-x-1 text-sm">
          {/* Files is for adults only: hidden when there is no filesHref (minors never see the shell anyway). */}
          {TABS.filter((t) => t.key !== 'files' || header.filesHref).map((t) => {
            const active = t.key === current
            return (
              <li key={t.key}>
                <Link
                  href={`${header.basePath}${t.path}`}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'flex min-h-[44px] items-center whitespace-nowrap border-b-2 px-3 py-2.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-700 focus-visible:[outline-offset:-2px] sm:px-3.5',
                    active
                      ? 'border-primary-700 font-semibold text-primary-700'
                      : 'border-transparent text-gray-600 hover:text-gray-900'
                  )}
                >
                  {t.label}
                </Link>
              </li>
            )
          })}
        </ul>
      </nav>

      {children}

      {addTask && (
        <PlanTaskForm
          planId={header.planId}
          teams={addTask.teams}
          assignable={addTask.assignable}
          eventDay={header.eventDay}
          open={taskOpen}
          onClose={() => setTaskOpen(false)}
        />
      )}
    </div>
  )
}
