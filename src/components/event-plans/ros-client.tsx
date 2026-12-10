'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ConfirmDialog } from '@/components/tasks/confirm-dialog'
import { kit } from '@/components/ui/kit/styles'
import { deleteRosItem, deleteWhatIf, lockRunOfShow, moveRosItem, saveRosVersion } from '@/lib/actions/event-plan-run-of-show'
import { LOCK_NEEDS_OWNERS, ROS_STATUS_META, type RosStatus } from '@/lib/event-plans/run-of-show'
import type { RosDTO, RosRowDTO, RosWhatIfDTO } from '@/lib/event-plans/ros-server'
import { cn } from '@/lib/utils'
import { fmtDay } from './overview-format'
import { FirstAidForm, RosRowForm, WhatIfForm } from './ros-forms'
import { rosStateText, showDayFor } from './ros-format'
import { RosCheckInCard } from '@/components/event-desk/ros-check-in-card'
import type { GuestCountsDTO } from '@/lib/event-plans/types'
import { nb, NoBreak } from '@/components/ui/no-break'

const card = 'flex min-w-0 flex-col gap-3 rounded-xl border border-gray-200 bg-white p-4'
const btn = cn(kit.secondary, 'h-11 rounded-lg px-4 text-sm')
const btnPrimary = cn(kit.primary, 'h-11 rounded-lg px-4 text-sm')
const iconBtn =
  'inline-flex h-11 min-w-[44px] items-center justify-center rounded-lg border border-gray-300 bg-white px-2 text-sm font-semibold text-gray-800 hover:bg-gray-50 disabled:opacity-40 ' +
  kit.ring
const th = 'border-b border-gray-200 bg-gray-50 px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-gray-600'
const td = 'border-b border-gray-100 px-4 py-3.5 align-top leading-5'
// The schedule table: tighter cells so all its columns fit from 1280px wide (text wraps; nothing hidden).
/** The first element matching `sel` that is shown (rows exist twice: phone cards and the wide table). */
function firstVisible(sel: string): HTMLElement | null {
  for (const el of Array.from(document.querySelectorAll<HTMLElement>(sel))) if (el.getClientRects().length > 0) return el
  return null
}

const sth = 'border-b border-gray-200 bg-gray-50 px-2.5 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-gray-600'
const std = 'border-b border-gray-100 px-2.5 py-3 align-top leading-5 break-words'

export function RosStatusPill({ status }: { status: RosStatus }) {
  const m = ROS_STATUS_META[status]
  return (
    <span className={cn('whitespace-nowrap rounded-full px-2.5 py-1 text-[13px] font-semibold', m.className)}>
      <span aria-hidden="true">{m.shape}</span> <NoBreak>{m.word}</NoBreak>
    </span>
  )
}

export function RosSummaryLine({ ros }: { ros: Pick<RosDTO, 'summary'> }) {
  const s = ros.summary
  return (
    <span className="text-[13px] text-gray-700">
      <span className={cn('font-semibold', ROS_STATUS_META.READY.textClass)}>● Ready</span> {s.ready} ·{' '}
      <span className={cn('font-semibold', ROS_STATUS_META.NEEDS_OWNER.textClass)}>▲ Needs owner</span> <NoBreak>{s.needsOwner}</NoBreak>
      {s.sinceVersion !== null && (
        <>
          {' '}
          · <span className={cn('font-semibold', ROS_STATUS_META.CHANGED.textClass)}>■ Changed</span> {s.changed} since version {s.sinceVersion}
        </>
      )}
    </span>
  )
}

export function RosClient({
  ros,
  printBase,
  checkIn,
}: {
  ros: RosDTO
  printBase: string
  /** Phase 3: the Check-in card (counts only; deskHref for FULL and DESK viewers). */
  checkIn?: { counts: GuestCountsDTO; deskHref: string | null }
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [rowForm, setRowForm] = useState<{ row?: RosRowDTO } | null>(null)
  const [whatIfForm, setWhatIfForm] = useState<{ whatIf?: RosWhatIfDTO } | null>(null)
  const [confirm, setConfirm] = useState<
    | { kind: 'lock' }
    | { kind: 'version' }
    | { kind: 'delete-row'; row: RosRowDTO }
    | { kind: 'delete-whatif'; whatIf: RosWhatIfDTO }
    | null
  >(null)
  const [confirmError, setConfirmError] = useState<string | null>(null)
  const [firstAidOpen, setFirstAidOpen] = useState(false)

  // Focus (WCAG 2.4.3): the dialogs here open from state, so remember the button that opened them and go back
  // to it on close; if its row is gone, to a neighbour, then "Add", then the section heading.
  const opener = useRef<HTMLElement | null>(null)
  const openWith = (el: HTMLElement, then: () => void) => {
    opener.current = el
    then()
  }
  const live = (el: HTMLElement | null) => (el && el.isConnected && el.getClientRects().length > 0 ? el : null)
  const rowHome = () => firstVisible('[data-ros-add-row]') ?? document.getElementById('ros-schedule')
  const whatIfHome = () => firstVisible('[data-ros-add-whatif]') ?? document.getElementById('ros-whatif')
  const rowFallback = () => live(opener.current) ?? rowHome()
  const whatIfFallback = () => live(opener.current) ?? whatIfHome()
  // After a confirmed delete: once the refreshed page no longer has the item, focus the next one (or the one before).
  const afterDelete = useRef<{ gone: string; next: () => HTMLElement | null } | null>(null)
  useEffect(() => {
    const a = afterDelete.current
    if (!a || ros.rows.some((r) => r.id === a.gone) || ros.whatIfs.some((w) => w.id === a.gone)) return
    afterDelete.current = null
    setTimeout(() => a.next()?.focus(), 0)
  }, [ros])
  function neighbourAfterDelete(kind: 'row' | 'whatif', itemId: string) {
    const list: { id: string }[] = kind === 'row' ? ros.rows : ros.whatIfs
    const i = list.findIndex((x) => x.id === itemId)
    const near = list[i + 1] ?? list[i - 1]
    const attr = kind === 'row' ? 'data-ros-edit' : 'data-whatif-edit'
    afterDelete.current = {
      gone: itemId,
      next: () =>
        (near ? firstVisible(`[${attr}="${CSS.escape(near.id)}"]`) : null) ?? (kind === 'row' ? rowHome() : whatIfHome()),
    }
  }
  // The first aid form is inline: closing it (Save, Cancel, Esc) puts focus back on "Add" / "Change".
  const firstAidBtn = useRef<HTMLButtonElement | null>(null)
  const firstAidWasOpen = useRef(false)
  useEffect(() => {
    if (!firstAidOpen && firstAidWasOpen.current) firstAidBtn.current?.focus()
    firstAidWasOpen.current = firstAidOpen
  }, [firstAidOpen])

  const missing = ros.rows.filter((r) => !r.owner).length
  const showLock = ros.canLock && !ros.locked
  const place = ros.location ? ` · ${ros.location}` : ''
  const anyWhatIfEditable = ros.whatIfs.some((w) => w.canEdit)

  function run(fn: () => Promise<{ ok: true; data?: unknown } | { ok: false; error: string }>, done?: string) {
    setConfirmError(null)
    startTransition(async () => {
      const r = await fn()
      if (!r.ok) {
        afterDelete.current = null
        if (confirm) setConfirmError(r.error)
        else setError(r.error)
        return
      }
      setConfirm(null)
      setError(null)
      if (done) setNotice(done)
      router.refresh()
    })
  }

  function move(row: RosRowDTO, direction: 'up' | 'down') {
    setError(null)
    setNotice(null)
    startTransition(async () => {
      const r = await moveRosItem({ itemId: row.id, direction })
      if (!r.ok) return setError(r.error)
      router.refresh()
    })
  }

  return (
    <div className="flex min-w-0 flex-col gap-5">
      {/* Header line, print buttons, lock */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-xl font-semibold text-gray-900">Run of show · {fmtDay(ros.eventDay, { year: true })}</h2>
            <span className="rounded-full bg-gray-100 px-2.5 py-1 text-[13px] font-semibold text-gray-700">{rosStateText(ros)}</span>
          </div>
          <p className="text-sm text-gray-700">
            {ros.range ?? 'No times yet'}
            <NoBreak>{place}</NoBreak> · {ros.eventLead.name} runs the day (show caller).
            <NoBreak>{!ros.locked && ' Every row needs one person on point before the lock.'}</NoBreak>
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1">
            <span id="ros-print-label" className="text-xs font-semibold text-gray-600">
              Print per role
            </span>
            <div role="group" aria-labelledby="ros-print-label" className="flex flex-wrap gap-2">
              <Link href={`${printBase}?for=all`} className={btn}>
                Full team
              </Link>
              <Link href={`${printBase}?for=speakers`} className={btn}>
                Speakers
              </Link>
              <Link href={`${printBase}?for=check-in`} className={btn}>
                <span><NoBreak>Check-in</NoBreak> desk</span>
              </Link>
              <Link href={`${printBase}?for=${encodeURIComponent(ros.viewerId)}`} className={btn}>
                My rows
              </Link>
            </div>
          </div>
          {ros.canLock && (
            <button type="button" className={btn} onClick={() => { setConfirmError(null); setConfirm({ kind: 'version' }) }}>
              Save as version {ros.version + 1}
            </button>
          )}
          {showLock && (
            <button
              type="button"
              className={btnPrimary}
              onClick={() => {
                setNotice(null)
                if (missing) return setError(LOCK_NEEDS_OWNERS(missing))
                setConfirmError(null)
                setConfirm({ kind: 'lock' })
              }}
            >
              Lock now
            </button>
          )}
        </div>
      </div>

      {error && (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-800">
          <NoBreak>{error}</NoBreak>
        </p>
      )}
      {notice && (
        <p role="status" className="rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm font-semibold text-[#15803D]">
          <NoBreak>{notice}</NoBreak>
        </p>
      )}
      {ros.locked && !ros.canEdit && (
        <p className="text-sm text-gray-700">The run of show is locked. Ask {ros.eventLead.name} for any change.</p>
      )}

      {/* Contacts + safeguarding */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <section aria-labelledby="ros-contacts" className={card}>
          <h2 id="ros-contacts" className="text-base font-semibold text-gray-900">
            Contacts on the day
          </h2>
          <dl className="grid grid-cols-1 gap-3 min-[400px]:grid-cols-2">
            {ros.contacts.map((c) => (
              <div key={c.label} className="min-w-0">
                <dt className="text-xs text-gray-600"><NoBreak>{c.label}</NoBreak></dt>
                <dd className="break-words text-sm font-medium text-gray-900">{c.person ? c.person.name : 'Not set yet'}</dd>
              </div>
            ))}
            {(ros.firstAid.name || ros.canEditFirstAid) && (
              <div className="min-w-0">
                <dt className="text-xs text-gray-600">First aid</dt>
                <dd className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium text-gray-900">
                  <span className="min-w-0 break-words">{ros.firstAid.name ?? 'Not set yet'}</span>
                  {/* The phone reaches the browser only for admin and the event lead (the ones who can change it). */}
                  {ros.firstAid.name && ros.firstAid.phone && (
                    <a
                      href={`tel:${ros.firstAid.phone.replace(/[^\d+]/g, '')}`}
                      className={cn('inline-flex min-h-[44px] items-center rounded px-1 text-sm font-medium text-primary-700 underline', kit.ring)}
                    >
                      {ros.firstAid.phone}
                    </a>
                  )}
                  {ros.canEditFirstAid && !firstAidOpen && (
                    <button
                      ref={firstAidBtn}
                      type="button"
                      onClick={() => setFirstAidOpen(true)}
                      className={cn(
                        'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded px-2 text-sm font-semibold text-primary-700 hover:underline',
                        kit.ring,
                      )}
                      aria-label={ros.firstAid.name ? 'Change the first aid contact' : 'Add a first aid contact'}
                    >
                      {ros.firstAid.name ? 'Change' : 'Add'}
                    </button>
                  )}
                </dd>
              </div>
            )}
          </dl>
          {ros.canEditFirstAid && firstAidOpen && (
            <FirstAidForm planId={ros.planId} name={ros.firstAid.name} phone={ros.firstAid.phone ?? null} onDone={() => setFirstAidOpen(false)} />
          )}
          <p className="text-[13px] text-gray-600">
            {ros.firstAid.phone
              ? nb('Only admins and the event lead see the first aid phone here; everyone else gets it on the adults’ printed copy. Under-18s reach the team through the Team channel.')
              : nb('Phone numbers are on the adults’ printed copy only. Under-18s reach the team through the Team channel.')}
          </p>
        </section>

        {checkIn && <RosCheckInCard counts={checkIn.counts} deskHref={checkIn.deskHref} rows={ros.rows} eventDay={ros.eventDay} zone={ros.zone} />}

        <section aria-labelledby="ros-safe" className={card}>
          <h2 id="ros-safe" className="text-base font-semibold text-gray-900">
            Safeguarding
          </h2>
          {ros.minors.length === 0 ? (
            <p className="text-sm text-gray-700">No <NoBreak>under-18s</NoBreak> are on this plan.</p>
          ) : (
            <>
              <p className="text-sm text-gray-700">Every <NoBreak>under-18</NoBreak> ambassador has a named adult supervisor for the whole day.</p>
              <ul className="flex flex-col">
                {ros.minors.map((m, i) => (
                  <li
                    key={m.id}
                    className={cn('flex flex-wrap justify-between gap-x-3 gap-y-1 py-2 text-sm', i < ros.minors.length - 1 && 'border-b border-gray-100')}
                  >
                    <div>
                      <div className="font-medium text-gray-900">{m.firstName}</div>
                      <div className="text-xs text-gray-600">Ambassador · <NoBreak>Under 18</NoBreak></div>
                    </div>
                    <div className="text-right">
                      <div className="text-gray-900">Supervisor: {m.supervisor ?? <span className="font-semibold text-[#B91C1C]">▲ not named</span>}</div>
                      {m.consentOnFile === undefined ? null : m.consentOnFile ? (
                        <div className="text-[13px] font-semibold text-[#15803D]">Parent consent ✓ on file</div>
                      ) : (
                        <div className="text-[13px] font-semibold text-[#B91C1C]">▲ Parent consent missing</div>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      </div>

      {/* Schedule */}
      <section aria-labelledby="ros-schedule" className="min-w-0 rounded-xl border border-gray-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 pb-3 pt-4">
          <h2 id="ros-schedule" tabIndex={-1} className="text-base font-semibold text-gray-900 focus:outline-none">
            Schedule
          </h2>
          <div className="flex flex-wrap items-center gap-3">
            <RosSummaryLine ros={ros} />
            {ros.canEdit && (
              <button type="button" data-ros-add-row className={btnPrimary} onClick={(e) => openWith(e.currentTarget, () => setRowForm({}))}>
                Add a row
              </button>
            )}
          </div>
        </div>
        {ros.rows.length === 0 ? (
          <p className="px-4 pb-4 text-sm text-gray-700">No rows yet.<NoBreak>{ros.canEdit ? ' Add the first one: when the team arrives.' : ''}</NoBreak></p>
        ) : (
          <>
          {/* Phones, tablets and small laptops: one card per row. The table from 1280px (xl). */}
          <ol className="divide-y divide-gray-100 border-t border-gray-100 xl:hidden">
            {ros.rows.map((r, i) => (
              <li key={r.id} className="px-4 py-3">
                {/* No wrap: the text takes the room left and wraps inside itself, so the pill stays top right on
                    every row (the first row's day label used to push it below the title at 375px). */}
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm text-gray-700">
                      {showDayFor(ros.rows, i, ros.eventDay) && <span className="mr-1">{fmtDay(r.day)} ·</span>}
                      <span className="font-semibold text-gray-900">{r.timeLabel}</span> · {r.minutes} min<NoBreak>{r.place ? ` · ${r.place}` : ''}</NoBreak>
                    </div>
                    <h3 className="mt-0.5 break-words font-semibold text-gray-900"><NoBreak>{r.title}</NoBreak></h3>
                  </div>
                  <span className="shrink-0"><RosStatusPill status={r.status} /></span>
                </div>
                <dl className="mt-1.5 grid grid-cols-1 gap-1 text-sm">
                  <div>
                    <dt className="inline text-gray-600">On point: </dt>
                    <dd className="inline">{r.owner ? r.owner.name : <span className="font-semibold text-[#B91C1C]">Not assigned</span>}</dd>
                  </div>
                  {r.support && (
                    <div>
                      <dt className="inline text-gray-600">Support: </dt>
                      <dd className="inline"><NoBreak>{r.support}</NoBreak></dd>
                    </div>
                  )}
                </dl>
                {r.notes && <p className="mt-1 break-words text-[13px] text-gray-700"><NoBreak>{r.notes}</NoBreak></p>}
                {r.changedNote && <p className="mt-1 text-[13px] font-medium text-[#0369A1]">{r.changedNote}</p>}
                {ros.canEdit && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      data-ros-edit={r.id}
                      className={iconBtn}
                      onClick={(e) => openWith(e.currentTarget, () => setRowForm({ row: r }))}
                      aria-label={`Edit ${r.title}`}
                    >
                      Edit
                    </button>
                    <button type="button" className={iconBtn} disabled={pending || i === 0} onClick={() => move(r, 'up')} aria-label={`Move ${r.title} up`}>
                      <span aria-hidden="true">↑</span>
                    </button>
                    <button
                      type="button"
                      className={iconBtn}
                      disabled={pending || i === ros.rows.length - 1}
                      onClick={() => move(r, 'down')}
                      aria-label={`Move ${r.title} down`}
                    >
                      <span aria-hidden="true">↓</span>
                    </button>
                    <button
                      type="button"
                      className={cn(iconBtn, 'text-red-700')}
                      onClick={() => { setConfirmError(null); setConfirm({ kind: 'delete-row', row: r }) }}
                      aria-label={`Remove ${r.title}`}
                    >
                      Remove
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ol>
          <div className="relative hidden overflow-x-auto xl:block">
            <table className="w-full border-separate border-spacing-0 text-sm">
              <thead>
                <tr>
                  <th scope="col" className={cn(sth, 'w-[1%]')}>Time</th>
                  <th scope="col" className={cn(sth, 'w-[1%]')}>Length</th>
                  <th scope="col" className={cn(sth, 'w-[16%]')}>What happens</th>
                  <th scope="col" className={sth}>Where</th>
                  <th scope="col" className={sth}>On point</th>
                  <th scope="col" className={sth}>Support</th>
                  <th scope="col" className={cn(sth, 'w-[22%]')}>Notes</th>
                  <th scope="col" className={cn(sth, 'w-[1%]')}>Status</th>
                  {ros.canEdit && (
                    <th scope="col" className={cn(sth, 'w-[1%]')}>
                      <span className="sr-only">Change</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {ros.rows.map((r, i) => (
                  <tr key={r.id}>
                    <td className={std}>
                      {showDayFor(ros.rows, i, ros.eventDay) && <div className="whitespace-nowrap text-gray-700">{fmtDay(r.day)}</div>}
                      <div className="whitespace-nowrap font-medium text-gray-900">{r.timeLabel}</div>
                    </td>
                    <td className={cn(std, 'whitespace-nowrap')}>{r.minutes} min</td>
                    <th scope="row" className={cn(std, 'text-left font-semibold text-gray-900')}>
                      <NoBreak>{r.title}</NoBreak>
                    </th>
                    <td className={std}><NoBreak>{r.place ?? ''}</NoBreak></td>
                    <td className={std}>{r.owner ? r.owner.name : <span className="font-semibold text-[#B91C1C]">Not assigned</span>}</td>
                    <td className={std}><NoBreak>{r.support ?? ''}</NoBreak></td>
                    <td className={cn(std, 'text-[13px] text-gray-700')}>
                      <NoBreak>{r.notes}</NoBreak>
                      {r.audiences.length > 0 && (
                        <div className="mt-1 text-xs text-gray-600">
                          Printed for: <NoBreak>{r.audiences.map((a) => (a === 'SPEAKERS' ? 'Speakers' : a === 'CHECK_IN' ? 'Check-in desk' : a)).join(', ')}</NoBreak>
                        </div>
                      )}
                    </td>
                    <td className={std}>
                      <RosStatusPill status={r.status} />
                      {r.changedNote && <div className="mt-1.5 text-[13px] font-medium text-[#0369A1]">{r.changedNote}</div>}
                    </td>
                    {ros.canEdit && (
                      <td className={std}>
                        {/* Stacked so the column stays narrow: Edit, Remove, then up and down side by side. */}
                        <div className="grid w-[94px] grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            data-ros-edit={r.id}
                            className={cn(iconBtn, 'col-span-2')}
                            onClick={(e) => openWith(e.currentTarget, () => setRowForm({ row: r }))}
                            aria-label={`Edit ${r.title}`}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className={cn(iconBtn, 'col-span-2 text-red-700')}
                            onClick={() => { setConfirmError(null); setConfirm({ kind: 'delete-row', row: r }) }}
                            aria-label={`Remove ${r.title}`}
                          >
                            Remove
                          </button>
                          <button type="button" className={iconBtn} disabled={pending || i === 0} onClick={() => move(r, 'up')} aria-label={`Move ${r.title} up`}>
                            <span aria-hidden="true">↑</span>
                          </button>
                          <button
                            type="button"
                            className={iconBtn}
                            disabled={pending || i === ros.rows.length - 1}
                            onClick={() => move(r, 'down')}
                            aria-label={`Move ${r.title} down`}
                          >
                            <span aria-hidden="true">↓</span>
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
        {ros.canEdit && ros.rows.length > 1 && (
          <p className="border-t border-gray-100 px-4 py-3 text-xs text-gray-600">
            Moving a row up or down swaps it with its neighbor: it takes the earlier start, and the other row follows it.
          </p>
        )}
      </section>

      {/* If something goes wrong */}
      <section aria-labelledby="ros-whatif" className="min-w-0 rounded-xl border border-gray-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 pb-3 pt-4">
          <h2 id="ros-whatif" tabIndex={-1} className="text-base font-semibold text-gray-900 focus:outline-none">
            If something goes wrong
          </h2>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-[13px] text-gray-600">Each one has one named person who decides</span>
            {ros.canAddWhatIf && (
              <button type="button" data-ros-add-whatif className={btn} onClick={(e) => openWith(e.currentTarget, () => setWhatIfForm({}))}>
                Add one
              </button>
            )}
          </div>
        </div>
        {ros.whatIfs.length === 0 ? (
          <p className="px-4 pb-4 text-sm text-gray-700">Nothing here yet.</p>
        ) : (
          <>
          <ul className="divide-y divide-gray-100 border-t border-gray-100 lg:hidden">
            {ros.whatIfs.map((w) => (
              <li key={w.id} className="px-4 py-3 text-sm">
                <h3 className="break-words font-semibold text-gray-900">If: <NoBreak>{w.situation}</NoBreak></h3>
                <p className="mt-1 break-words text-gray-800">{w.response}</p>
                <p className="mt-1 text-gray-700">
                  Who decides: {w.decider.name}
                  {w.deciderNote ? ` (${w.deciderNote})` : ''}
                </p>
                {w.canEdit && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      data-whatif-edit={w.id}
                      className={iconBtn}
                      onClick={(e) => openWith(e.currentTarget, () => setWhatIfForm({ whatIf: w }))}
                      aria-label={`Edit: ${w.situation}`}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className={cn(iconBtn, 'text-red-700')}
                      onClick={() => { setConfirmError(null); setConfirm({ kind: 'delete-whatif', whatIf: w }) }}
                      aria-label={`Delete: ${w.situation}`}
                    >
                      Delete
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          <div className="relative hidden overflow-x-auto lg:block">
            <table className="w-full min-w-[720px] border-separate border-spacing-0 text-sm">
              <thead>
                <tr>
                  <th scope="col" className={cn(th, 'w-[26%]')}>If</th>
                  <th scope="col" className={th}>Do this</th>
                  <th scope="col" className={cn(th, 'w-[22%]')}>Who decides</th>
                  {anyWhatIfEditable && (
                    <th scope="col" className={cn(th, 'w-[1%] whitespace-nowrap')}>
                      <span className="sr-only">Change</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {ros.whatIfs.map((w) => (
                  <tr key={w.id}>
                    <th scope="row" className={cn(td, 'text-left font-semibold text-gray-900')}>
                      <NoBreak>{w.situation}</NoBreak>
                    </th>
                    <td className={td}>{w.response}</td>
                    <td className={td}>
                      {w.decider.name}
                      {w.deciderNote ? ` (${w.deciderNote})` : ''}
                    </td>
                    {anyWhatIfEditable && (
                      <td className={cn(td, 'whitespace-nowrap')}>
                        {w.canEdit && (
                        <div className="flex flex-nowrap items-center gap-1.5">
                          <button
                      type="button"
                      data-whatif-edit={w.id}
                      className={iconBtn}
                      onClick={(e) => openWith(e.currentTarget, () => setWhatIfForm({ whatIf: w }))}
                      aria-label={`Edit: ${w.situation}`}
                    >
                            Edit
                          </button>
                          <button
                            type="button"
                            className={cn(iconBtn, 'text-red-700')}
                            onClick={() => { setConfirmError(null); setConfirm({ kind: 'delete-whatif', whatIf: w }) }}
                            aria-label={`Delete: ${w.situation}`}
                          >
                            Delete
                          </button>
                        </div>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
      </section>

      {rowForm && (
        <RosRowForm
          key={rowForm.row?.id ?? 'new'}
          planId={ros.planId}
          eventDay={ros.eventDay}
          adults={ros.adults}
          locked={ros.locked}
          row={rowForm.row}
          open
          onClose={() => setRowForm(null)}
          returnFocusTo={rowFallback}
        />
      )}
      {whatIfForm && (
        <WhatIfForm key={whatIfForm.whatIf?.id ?? 'new'} planId={ros.planId} adults={ros.adults} whatIf={whatIfForm.whatIf}
          open
          onClose={() => setWhatIfForm(null)}
          returnFocusTo={whatIfFallback}
        />
      )}

      <ConfirmDialog
        open={confirm !== null}
        title={
          confirm?.kind === 'lock'
            ? 'Lock the run of show now?'
            : confirm?.kind === 'version'
              ? `Save this as version ${ros.version + 1}?`
              : confirm?.kind === 'delete-row'
                ? `Remove "${confirm.row.title}" from the run of show?`
                : confirm?.kind === 'delete-whatif'
                  ? `Delete "${confirm.whatIf.situation}"?`
                  : ''
        }
        description={
          confirm?.kind === 'lock'
            ? `After this only an admin and ${ros.eventLead.name} can change it. It would lock by itself on ${fmtDay(ros.lockDay)}.`
            : confirm?.kind === 'version'
              ? `Rows changed from now on are marked "Changed since version ${ros.version}", with their earlier start time.`
              : confirm?.kind === 'delete-row'
                ? 'It comes off the schedule and every printed copy.'
                : confirm?.kind === 'delete-whatif'
                  ? 'It is deleted for good. To have it again, add it again.'
                  : ''
        }
        confirmLabel={
          confirm?.kind === 'lock' ? 'Lock now' : confirm?.kind === 'version' ? `Save version ${ros.version + 1}` : confirm?.kind === 'delete-row' ? 'Remove' : 'Delete'
        }
        danger={confirm?.kind === 'delete-row' || confirm?.kind === 'delete-whatif'}
        pending={pending}
        error={confirmError}
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          if (!confirm) return
          if (confirm.kind === 'lock') run(() => lockRunOfShow({ planId: ros.planId }), 'The run of show is locked.')
          else if (confirm.kind === 'version') run(() => saveRosVersion({ planId: ros.planId }), `Saved. You are now working on version ${ros.version + 1}.`)
          else if (confirm.kind === 'delete-row') {
            neighbourAfterDelete('row', confirm.row.id)
            run(() => deleteRosItem({ itemId: confirm.row.id }))
          } else {
            neighbourAfterDelete('whatif', confirm.whatIf.id)
            run(() => deleteWhatIf({ whatIfId: confirm.whatIf.id }))
          }
        }}
      />
    </div>
  )
}
