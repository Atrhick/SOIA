'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import Link from 'next/link'
import type { PlanAdultDTO, PlanShellProps, PlanTab, PlanTeamDTO } from '@/lib/event-plans/types'
import { PlanTaskForm } from '@/components/event-plans/task-form'
import { cn } from '@/lib/utils'
import { AlertBanner } from '@/components/ui/alert-banner'
import { KIND_LABEL, daysToGoWords, fmtDay, plansListPath } from './overview-format'
import { NoBreak } from '@/components/ui/no-break'

/**
 * The plan header and tab bar every plan page sits in: breadcrumb, H1 + pills, days to go,
 * "Plan channel", "Files", "Add task", and the tabs. The app's own sidebar and header are around it.
 *
 * `addTask` is optional (not in the shared contract): pass `addTaskProps(plan)` from
 * overview-format.tsx to offer "Add task". Left out or null = no button.
 * `readOnly` (an admin viewing as this person): the same notice as My tasks, and no "Add task". The pages
 * also turn every edit flag off (read-only.ts), so the tabs offer no changes; the actions refuse them anyway.
 */
export type PlanShellFullProps = PlanShellProps & {
  addTask?: { teams: PlanTeamDTO[]; assignable: PlanAdultDTO['assignable'] } | null
  readOnly?: boolean
}

const TABS: { key: PlanTab; label: string; path: string }[] = [
  { key: 'overview', label: 'Overview', path: '' },
  { key: 'check-in', label: 'Check-in', path: '/check-in' },
  { key: 'teams', label: 'Teams & tasks', path: '/teams' },
  { key: 'timeline', label: 'Timeline', path: '/timeline' },
  { key: 'people', label: 'People', path: '/people' },
  { key: 'run-of-show', label: 'Run of show', path: '/run-of-show' },
  { key: 'budget', label: 'Budget', path: '/budget' },
  { key: 'guests', label: 'Guests', path: '/guests' },
  { key: 'debrief', label: 'Debrief', path: '/debrief' },
  { key: 'files', label: 'Files', path: '/files' },
]

// flex-1 on phones so the buttons share one row (never "Add task" alone on a line); natural width from sm.
const btnBase = 'inline-flex min-h-[44px] flex-1 items-center justify-center whitespace-nowrap rounded-lg px-3 text-sm sm:flex-none sm:px-4'
const btnOutline =
  `${btnBase} border border-gray-300 bg-white font-medium text-gray-700 hover:bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-700`

export function PlanShell({ header, current, children, addTask: addTaskIn, readOnly = false }: PlanShellFullProps) {
  const addTask = readOnly ? null : addTaskIn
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
            {/* Underlined (not colour alone) and 44px tall to tap. */}
            <Link
              href={plansListPath(header.basePath)}
              className="inline-flex min-h-[44px] items-center text-primary-700 underline underline-offset-2 hover:text-primary-900"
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
              <NoBreak>{place}</NoBreak>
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

      <PlanTabs
        current={current}
        tabs={TABS.filter(
          (t) =>
            // Files is for adults only: hidden when there is no filesHref (minors never see the shell anyway).
            // Guests: hidden when the viewer has no guest access (NONE); counts-only adults still get the tab.
            (t.key !== 'files' || header.filesHref) &&
            (t.key !== 'guests' || (header.guestAccess != null && header.guestAccess !== 'NONE'))
        ).map((t) => ({ key: t.key, label: t.label, href: `${header.basePath}${t.path}` }))}
      />

      {readOnly && (
        <AlertBanner
          variant="warning"
          title="Viewing as this user"
          message="You can see this plan, but changing it is turned off while viewing as someone else."
        />
      )}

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

// useLayoutEffect warns during server rendering; the scroll work only matters in the browser.
const useBrowserLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

/**
 * The plan tab bar: one row that scrolls sideways when the tabs don't fit (phones), never wrapping and never
 * making the page itself scroll sideways (the nav is min-w-0 and the list owns the overflow).
 * - The active tab is scrolled into view when the page loads (the list only, never the page).
 * - A fade shows at an edge while there is more to scroll that way.
 * - A tab focused with the keyboard is scrolled fully clear of the fade (F14, QA round 3): scrollIntoView with
 *   'nearest', and scroll-padding-inline on the list as wide as the fade (w-8 = 2rem), so it stops 2rem in.
 * - Each tab is 44px tall. A15 (QA round 4): the scroll area clips anything drawn outside it, so the tab's focus
 *   ring is drawn INSET (ring-inset, no offset), replacing the app-wide ring-offset-2 ring (globals.css) that
 *   reached 4px outside the tab and lost its top and bottom on phones.
 */
function PlanTabs({ tabs, current }: { tabs: { key: PlanTab; label: string; href: string }[]; current: PlanTab }) {
  const listRef = useRef<HTMLUListElement>(null)
  const [more, setMore] = useState<{ left: boolean; right: boolean }>({ left: false, right: false })

  const measure = useCallback(() => {
    const el = listRef.current
    if (!el) return
    const left = el.scrollLeft > 1
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1
    setMore((m) => (m.left === left && m.right === right ? m : { left, right }))
  }, [])

  useBrowserLayoutEffect(() => {
    const el = listRef.current
    const active = el?.querySelector<HTMLElement>('[aria-current="page"]')
    if (el && active && el.scrollWidth > el.clientWidth) {
      // Centre the active tab in the list (scrollLeft, not scrollIntoView, so the page never moves).
      const target = active.offsetLeft - (el.clientWidth - active.offsetWidth) / 2
      el.scrollLeft = Math.max(0, Math.min(target, el.scrollWidth - el.clientWidth))
    }
    measure()
  }, [current, measure])

  useEffect(() => {
    const el = listRef.current
    if (!el) return
    el.addEventListener('scroll', measure, { passive: true })
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    ro?.observe(el)
    window.addEventListener('resize', measure)
    return () => {
      el.removeEventListener('scroll', measure)
      ro?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [measure])

  return (
    <nav aria-label="Plan sections" className="relative w-full min-w-0 border-b border-gray-200">
      <ul
        ref={listRef}
        className="relative flex flex-nowrap gap-x-1 overflow-x-auto overscroll-x-contain px-0.5 pt-0.5 text-sm [scroll-padding-inline:2rem] max-sm:[scrollbar-width:none] max-sm:[&::-webkit-scrollbar]:hidden sm:[scrollbar-width:thin]"
      >
        {tabs.map((t) => {
          const active = t.key === current
          return (
            <li key={t.key} className="flex-none">
              <Link
                href={t.href}
                aria-current={active ? 'page' : undefined}
                onFocus={(e) => e.currentTarget.scrollIntoView({ inline: 'nearest', block: 'nearest' })}
                className={cn(
                  'flex min-h-[44px] items-center whitespace-nowrap rounded-t-md border-b-2 px-3 py-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-700 focus-visible:ring-offset-0 sm:px-3.5',
                  active ? 'border-primary-700 font-semibold text-primary-700' : 'border-transparent text-gray-600 hover:text-gray-900'
                )}
              >
                <NoBreak>{t.label}</NoBreak>
              </Link>
            </li>
          )
        })}
      </ul>
      {/* Fades over the edges while more tabs are hidden that way (page background colour; decoration only; taps pass through). */}
      <div
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute inset-y-0 left-0 w-8 bg-gradient-to-r from-gray-50 to-transparent transition-opacity',
          more.left ? 'opacity-100' : 'opacity-0'
        )}
      />
      <div
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-gray-50 to-transparent transition-opacity',
          more.right ? 'opacity-100' : 'opacity-0'
        )}
      />
    </nav>
  )
}
