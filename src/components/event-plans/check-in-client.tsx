'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { logDecision, saveCheckInNotes, setTeamStatus, updatePlan } from '@/lib/actions/event-plans'
import { TimeZoneSelect } from '@/components/get-involved/time-zone-select'
import { STATUS_LEGEND, STATUS_META } from '@/lib/event-plans/status'
import type { PlanDecisionDTO, TeamStatusValue, TeamUpdateDTO } from '@/lib/event-plans/types'
import { cn } from '@/lib/utils'
import { StatusPill } from './status-pill'
import { firstName, fmtDay, fmtIsoDay } from './overview-format'
import { NoBreak } from '@/components/ui/no-break'

const STATUSES: TeamStatusValue[] = ['ON_TRACK', 'AT_RISK', 'BEHIND']
const card = 'rounded-xl border border-gray-200 bg-white'
const primaryBtn =
  'inline-flex min-h-[44px] items-center justify-center rounded-lg bg-primary-700 px-4 text-sm font-semibold text-white hover:bg-primary-800 disabled:opacity-60'
const outlineBtn =
  'inline-flex min-h-[44px] items-center justify-center rounded-lg border border-gray-300 bg-white px-4 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-60'
const field = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-primary-700 focus:outline-none focus:ring-2 focus:ring-primary-200'

function ErrorBox({ error }: { error: string | null }) {
  if (!error) return null
  return (
    <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
      <NoBreak>{error}</NoBreak>
    </div>
  )
}

type TeamMeta = { id: string; canEdit: boolean; statusSetAt: string | null; statusSetBy: string | null; overdue: number }

// ---------- Team updates ----------

export function TeamUpdates({
  planId,
  updates,
  teams,
  updateBy,
}: {
  planId: string
  updates: TeamUpdateDTO[]
  teams: TeamMeta[]
  updateBy: string
}) {
  const [editing, setEditing] = useState<string | null>(null)
  const meta = new Map(teams.map((t) => [t.id, t]))
  const updatedCount = updates.filter((u) => u.updated).length
  const editingUpdate = updates.find((u) => u.teamId === editing) ?? null

  // Under the pill: who confirmed it, and the app's suggestion when the lead's status differs (as the Overview does).
  const statusNote = (u: TeamUpdateDTO) => {
    const m = meta.get(u.teamId)
    const shown = u.status ?? u.suggested
    const sug = STATUS_META[u.suggested]
    const first = u.updated
      ? `Confirmed by ${firstName(m?.statusSetBy ?? u.lead.name)}`
      : u.status === null
        ? 'Suggested · not confirmed yet'
        : 'Not confirmed for this check-in yet'
    return (
      <>
        <div className="mt-1 text-[13px] text-gray-600"><NoBreak>{first}</NoBreak></div>
        {shown !== u.suggested && (
          <div className="mt-0.5 text-[13px] text-gray-700">
            Suggested: <span aria-hidden="true">{sug.shape}&nbsp;</span>
            <NoBreak>{sug.word}</NoBreak>
          </div>
        )}
      </>
    )
  }

  const updateButton = (u: TeamUpdateDTO) =>
    meta.get(u.teamId)?.canEdit ? (
      <button
        type="button"
        className={cn(outlineBtn, 'mt-2 px-3')}
        aria-expanded={editing === u.teamId}
        aria-controls={editing === u.teamId ? 'team-update-form' : undefined}
        onClick={() => setEditing(editing === u.teamId ? null : u.teamId)}
      >
        {u.updated ? 'Change update' : 'Update'}
        <span className="sr-only"> for {u.teamName}</span>
      </button>
    ) : null

  const updatedCell = (u: TeamUpdateDTO) =>
    u.updated ? (
      <span className="text-gray-900">{fmtIsoDay(meta.get(u.teamId)?.statusSetAt) || 'This week'}</span>
    ) : (
      <>
        <span className="inline-block rounded-full bg-[#FFFBEB] px-2.5 py-1 text-[13px] font-semibold text-[#B45309]">
          <span aria-hidden="true">◆ </span>Not yet
        </span>
        <div className="mt-1 text-[13px] text-gray-600">Due {updateBy}</div>
      </>
    )

  return (
    <section className={cn(card, 'min-w-0')} aria-labelledby="upd-h">
      <div className="flex flex-wrap items-start justify-between gap-3 px-4 pb-3 pt-4">
        <div className="min-w-0">
          <h2 id="upd-h" className="text-base font-semibold text-gray-900">Team updates for this <NoBreak>check-in</NoBreak></h2>
          <p className="mt-1 text-[13px] text-gray-600">The app suggests a status and the lead confirms or changes it: {STATUS_LEGEND}</p>
        </div>
        <span className="text-sm font-medium text-gray-700">
          {updatedCount} of {updates.length} updated
        </span>
      </div>

      {updates.length === 0 ? (
        <p className="px-4 pb-4 text-sm text-gray-600">No teams yet.</p>
      ) : (
        <>
          {/* Below xl: stacked cards (as People and Budget). */}
          <ul className="divide-y divide-gray-100 border-t border-gray-100 xl:hidden">
            {updates.map((u) => (
              <li key={u.teamId} className="flex flex-col gap-2 px-4 py-3 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-gray-900">{u.teamName}</div>
                    <div className="text-gray-600">Lead: {u.lead.name}</div>
                  </div>
                  <div className="text-right">
                    <StatusPill status={u.status ?? u.suggested} />
                    <NoBreak>{statusNote(u)}</NoBreak>
                  </div>
                </div>
                {u.updated ? (
                  <dl className="grid grid-cols-1 gap-1">
                    <div><dt className="inline font-medium text-gray-700">Done: </dt><dd className="inline text-gray-900"><NoBreak>{u.done || 'Nothing noted'}</NoBreak></dd></div>
                    <div><dt className="inline font-medium text-gray-700">Next: </dt><dd className="inline text-gray-900"><NoBreak>{u.next || 'Nothing noted'}</NoBreak></dd></div>
                    <div><dt className="inline font-medium text-gray-700">Needs help with: </dt><dd className="inline text-gray-900"><NoBreak>{u.needsHelp || 'Nothing this week'}</NoBreak></dd></div>
                  </dl>
                ) : (
                  <div className="text-gray-600">No update yet</div>
                )}
                <div>{updatedCell(u)}</div>
                {updateButton(u)}
              </li>
            ))}
          </ul>

          {/* xl and up: the table, sized to fit the card (long text wraps; no sideways scroll). */}
          <div className="relative hidden xl:block">
            <table className="w-full table-fixed border-separate border-spacing-0 text-sm [overflow-wrap:anywhere]">
              <colgroup>
                <col className="w-[13%]" />
                <col className="w-[11%]" />
                <col className="w-[17%]" />
                <col className="w-[16%]" />
                <col className="w-[15%]" />
                <col className="w-[14%]" />
                <col className="w-[14%]" />
              </colgroup>
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-gray-600">
                  {['Team', 'Lead', 'Status this week', "What's done", "What's next", 'Needs help with', 'Updated'].map((h) => (
                    <th key={h} scope="col" className="border-b border-gray-200 bg-gray-50 px-3 py-2.5 font-semibold">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {updates.map((u, i) => {
                  const b = i === updates.length - 1 ? '' : 'border-b border-gray-100'
                  const td = `${b} px-3 py-3.5 align-top`
                  return (
                    <tr key={u.teamId}>
                      <th scope="row" className={`${td} text-left font-semibold text-gray-900`}>{u.teamName}</th>
                      <td className={`${td} text-gray-900`}>{u.lead.name}</td>
                      <td className={td}>
                        <StatusPill status={u.status ?? u.suggested} />
                        <NoBreak>{statusNote(u)}</NoBreak>
                      </td>
                      <td className={`${td} ${u.updated ? 'text-gray-900' : 'text-gray-600'}`}><NoBreak>{u.updated ? u.done || '' : 'No update yet'}</NoBreak></td>
                      <td className={`${td} text-gray-900`}><NoBreak>{u.updated ? u.next || '' : ''}</NoBreak></td>
                      <td className={`${td} text-gray-900`}><NoBreak>{u.updated ? u.needsHelp || 'Nothing this week' : ''}</NoBreak></td>
                      <td className={td}>
                        {updatedCell(u)}
                        {updateButton(u)}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {editingUpdate && (
        <StatusForm
          key={editingUpdate.teamId}
          planId={planId}
          update={editingUpdate}
          onDone={() => setEditing(null)}
        />
      )}
    </section>
  )
}

function StatusForm({ update, onDone }: { planId: string; update: TeamUpdateDTO; onDone: () => void }) {
  const router = useRouter()
  const [status, setStatus] = useState<TeamStatusValue>(update.status ?? update.suggested)
  const [done, setDone] = useState(update.updated ? update.done ?? '' : '')
  const [next, setNext] = useState(update.updated ? update.next ?? '' : '')
  const [needsHelp, setNeedsHelp] = useState(update.updated ? update.needsHelp ?? '' : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const sug = STATUS_META[update.suggested]
  const idp = `tu-${update.teamId}`

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const res = await setTeamStatus({
        teamId: update.teamId,
        status,
        done: done.trim() || undefined,
        next: next.trim() || undefined,
        needsHelp: needsHelp.trim() || undefined,
      })
      if (!res.ok) {
        setError(res.error)
      } else {
        onDone()
        router.refresh()
      }
    } catch {
      setError('Could not save the update. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form id="team-update-form" onSubmit={submit} className="flex flex-col gap-4 border-t border-gray-200 bg-gray-50 px-4 py-4">
      <h3 className="text-sm font-semibold text-gray-900">Update for {update.teamName}</h3>
      <fieldset>
        <legend className="text-sm font-medium text-gray-700">Status this week</legend>
        <p className="mt-0.5 text-[13px] text-gray-600">
          Suggested: <span aria-hidden="true">{sug.shape} </span><NoBreak>{sug.word}</NoBreak>
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          {STATUSES.map((s) => {
            const m = STATUS_META[s]
            const checked = status === s
            return (
              <label
                key={s}
                className={cn(
                  'inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-full border-2 px-3.5 text-sm font-semibold',
                  m.className,
                  checked ? 'border-current' : 'border-transparent'
                )}
              >
                <input
                  type="radio"
                  name={`${idp}-status`}
                  value={s}
                  checked={checked}
                  onChange={() => setStatus(s)}
                  className="h-4 w-4"
                />
                <span aria-hidden="true">{m.shape}</span>
                <NoBreak>{m.word}</NoBreak>
              </label>
            )
          })}
        </div>
      </fieldset>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <div>
          <label htmlFor={`${idp}-done`} className="mb-1 block text-sm font-medium text-gray-700">What&apos;s done</label>
          <textarea id={`${idp}-done`} rows={3} value={done} onChange={(e) => setDone(e.target.value)} className={field} maxLength={1000} />
        </div>
        <div>
          <label htmlFor={`${idp}-next`} className="mb-1 block text-sm font-medium text-gray-700">What&apos;s next</label>
          <textarea id={`${idp}-next`} rows={3} value={next} onChange={(e) => setNext(e.target.value)} className={field} maxLength={1000} />
        </div>
        <div>
          <label htmlFor={`${idp}-help`} className="mb-1 block text-sm font-medium text-gray-700">Needs help with</label>
          <textarea
            id={`${idp}-help`}
            rows={3}
            value={needsHelp}
            onChange={(e) => setNeedsHelp(e.target.value)}
            className={field}
            maxLength={1000}
            aria-describedby={`${idp}-help-hint`}
          />
          <p id={`${idp}-help-hint`} className="mt-1 text-[13px] text-gray-600">Anything here goes on the agenda as a decision needed.</p>
        </div>
      </div>
      <ErrorBox error={error} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primaryBtn} disabled={busy}>{busy ? 'Saving...' : 'Save update'}</button>
        <button type="button" className={outlineBtn} onClick={onDone} disabled={busy}>Cancel</button>
      </div>
    </form>
  )
}

// ---------- Meeting notes ----------

export function CheckInNotes({
  planId,
  heldOn,
  initialNotes,
  posted = false,
}: {
  planId: string
  heldOn: string
  initialNotes: string
  posted?: boolean
}) {
  const router = useRouter()
  const [notes, setNotes] = useState(initialNotes)
  const [busy, setBusy] = useState<null | 'save' | 'post'>(null)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)

  const save = async (post: boolean) => {
    setError(null)
    setSaved(null)
    if (!notes.trim()) {
      setError('Write the notes first.')
      return
    }
    setBusy(post ? 'post' : 'save')
    try {
      const res = await saveCheckInNotes({ planId, heldOn, notes: notes.trim(), post })
      if (!res.ok) setError(res.error)
      else {
        setSaved(post ? 'Saved and posted to the plan channel.' : 'Notes saved.')
        router.refresh()
      }
    } catch {
      setError('Could not save the notes. Please try again.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div id="notes" className="flex scroll-mt-24 flex-col gap-2 border-t border-gray-200 pt-4">
      <label htmlFor="checkin-notes" className="text-sm font-semibold text-gray-900">
        Meeting notes · {fmtDay(heldOn)}
      </label>
      <textarea
        id="checkin-notes"
        rows={5}
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        className={field}
        maxLength={10000}
        placeholder="The event lead or a note-taker types here during the call"
        aria-describedby="checkin-notes-hint"
      />
      <p id="checkin-notes-hint" className="text-[13px] text-gray-600">
        Post the notes the same evening, so anyone who missed the call is up to date. The post includes every decision logged since the last <NoBreak>check-in</NoBreak> was posted.
        <NoBreak>{posted && ' These notes are already in the plan channel; posting again adds a new post.'}</NoBreak>
      </p>
      <ErrorBox error={error} />
      {saved && <p role="status" className="text-sm text-green-700"><NoBreak>{saved}</NoBreak></p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={outlineBtn} onClick={() => save(false)} disabled={busy !== null}>
          <NoBreak>{busy === 'save' ? 'Saving...' : 'Save notes'}</NoBreak>
        </button>
        <button type="button" className={primaryBtn} onClick={() => save(true)} disabled={busy !== null}>
          <NoBreak>{busy === 'post' ? 'Posting...' : 'Save and post to the plan channel'}</NoBreak>
        </button>
      </div>
    </div>
  )
}

// ---------- Decisions log ----------

export function CheckInDecisions({
  planId,
  decisions,
  canLog,
  teams,
  wholePlanAllowed,
  people,
  today,
}: {
  planId: string
  decisions: PlanDecisionDTO[]
  canLog: boolean
  teams: { id: string; name: string }[]
  wholePlanAllowed: boolean
  people: { id: string; name: string }[]
  today: string
}) {
  const router = useRouter()
  const [showAll, setShowAll] = useState(false)
  const [open, setOpen] = useState(false)
  const [decision, setDecision] = useState('')
  const [teamId, setTeamId] = useState<string>(wholePlanAllowed ? '' : teams[0]?.id ?? '')
  const [decidedById, setDecidedById] = useState<string>('')
  const [decidedOn, setDecidedOn] = useState(today)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const sectionRef = useRef<HTMLElement>(null)
  const textRef = useRef<HTMLTextAreaElement>(null)
  const openBtnRef = useRef<HTMLButtonElement>(null)
  const wasOpen = useRef(false)

  // Focus follows the form: into the Decision field when it opens, back to "Log a decision" when it closes.
  useEffect(() => {
    if (open) textRef.current?.focus()
    else if (wasOpen.current) openBtnRef.current?.focus()
    wasOpen.current = open
  }, [open])

  // The Overview's "Log a decision" link lands on #log-decision: scroll here and open the form.
  // The hash is then cleared, so closing the form or reloading doesn't reopen it.
  useEffect(() => {
    if (!canLog) return
    const fromHash = () => {
      if (window.location.hash !== '#log-decision') return
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
      sectionRef.current?.scrollIntoView({ block: 'start' })
      setOpen(true)
      textRef.current?.focus() // already open: the effect above won't run again
    }
    fromHash()
    window.addEventListener('hashchange', fromHash)
    return () => window.removeEventListener('hashchange', fromHash)
  }, [canLog])

  const close = () => {
    if (busy) return
    setOpen(false)
    setError(null)
  }

  const sorted = [...decisions].sort((a, b) => b.decidedOn.localeCompare(a.decidedOn))
  const shown = showAll ? sorted : sorted.slice(0, 3)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    if (!decision.trim()) return setError('Write the decision.')
    if (!decidedById) return setError('Choose who decided.')
    if (!wholePlanAllowed && !teamId) return setError('Choose the team.')
    setBusy(true)
    try {
      const res = await logDecision({ planId, teamId: teamId || null, decision: decision.trim(), decidedById, decidedOn })
      if (!res.ok) setError(res.error)
      else {
        setDecision('')
        setOpen(false)
        router.refresh()
      }
    } catch {
      setError('Could not log the decision. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section ref={sectionRef} id="decisions" className={`${card} flex min-w-0 scroll-mt-24 flex-col gap-3 self-start p-5`} aria-labelledby="declog-h">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="declog-h" className="text-base font-semibold text-gray-900">
          Decisions log{!showAll && sorted.length > 3 ? ' · latest 3' : ''}
        </h2>
        <div className="flex flex-wrap gap-2">
          {sorted.length > 3 && (
            <button type="button" className="min-h-[44px] px-1 text-sm font-medium text-primary-700 hover:underline" onClick={() => setShowAll(!showAll)}>
              <NoBreak>{showAll ? 'Show the latest 3' : `See all ${sorted.length} decisions`}</NoBreak>
            </button>
          )}
          {canLog && !open && (
            <button ref={openBtnRef} type="button" className={outlineBtn} onClick={() => setOpen(true)}>Log a decision</button>
          )}
        </div>
      </div>

      {open && (
        <form
          id="log-decision-form"
          onSubmit={submit}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault()
              close()
            }
          }}
          aria-label="Log a decision"
          className="flex flex-col gap-3 rounded-lg border border-gray-200 bg-gray-50 p-3">
          <div>
            <label htmlFor="dec-text" className="mb-1 block text-sm font-medium text-gray-700">Decision</label>
            <textarea ref={textRef} id="dec-text" rows={3} value={decision} onChange={(e) => setDecision(e.target.value)} className={field} maxLength={2000} />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[repeat(auto-fit,minmax(12rem,1fr))]">
            <div>
              <label htmlFor="dec-team" className="mb-1 block text-sm font-medium text-gray-700">Team</label>
              <select id="dec-team" value={teamId} onChange={(e) => setTeamId(e.target.value)} className={cn(field, 'min-h-[44px]')}>
                {wholePlanAllowed && <option value="">Whole plan</option>}
                {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="dec-by" className="mb-1 block text-sm font-medium text-gray-700">Decided by</label>
              <select id="dec-by" value={decidedById} onChange={(e) => setDecidedById(e.target.value)} className={cn(field, 'min-h-[44px]')}>
                <option value="">Choose a person</option>
                {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="dec-on" className="mb-1 block text-sm font-medium text-gray-700">Date</label>
              <input id="dec-on" type="date" value={decidedOn} max={today} onChange={(e) => setDecidedOn(e.target.value)} className={cn(field, 'min-h-[44px]')} />
            </div>
          </div>
          <ErrorBox error={error} />
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={primaryBtn} disabled={busy}><NoBreak>{busy ? 'Saving...' : 'Log the decision'}</NoBreak></button>
            <button type="button" className={outlineBtn} onClick={close} disabled={busy}>Cancel</button>
          </div>
        </form>
      )}

      {shown.length === 0 ? (
        <p className="text-sm text-gray-600">No decisions logged yet.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-gray-100">
          {shown.map((d) => (
            <li key={d.id} className="py-2.5 text-sm">
              <div className="font-medium text-gray-900"><NoBreak>{d.decision}</NoBreak></div>
              <div className="text-[13px] text-gray-600">
                {d.decidedBy.name} · {fmtDay(d.decidedOn)}
                {d.teamName ? ` · ${d.teamName}` : ''}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

// ---------- Check-in settings (admin and event lead) ----------

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** Day, time, time zone and link of the weekly check-in. Small: folded away until opened. */
export function CheckInSettings({
  planId,
  weekday,
  time,
  timeZone,
  link,
}: {
  planId: string
  weekday: number
  time: string
  timeZone: string
  link: string | null
}) {
  const router = useRouter()
  const [day, setDay] = useState(weekday)
  const [at, setAt] = useState(time)
  const [zone, setZone] = useState(timeZone)
  const [url, setUrl] = useState(link ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    setSaved(false)
    const r = await updatePlan({ planId, checkInWeekday: day, checkInTime: at, timeZone: zone, checkInLink: url.trim() || null })
    setBusy(false)
    if (!r.ok) return setError(r.error)
    setSaved(true)
    router.refresh()
  }

  return (
    <details className="text-sm">
      <summary className="inline-flex min-h-[44px] cursor-pointer items-center font-medium text-primary-700"><span><NoBreak>Check-in</NoBreak> settings</span></summary>
      <form onSubmit={save} className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="ci-day" className="mb-1 block font-semibold text-gray-900">Day</label>
          <select id="ci-day" value={day} onChange={(e) => setDay(Number(e.target.value))} className={cn(field, 'min-h-[44px]')}>
            {WEEKDAY_NAMES.map((n, i) => (
              <option key={n} value={i}>{n}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="ci-time" className="mb-1 block font-semibold text-gray-900">Time</label>
          <input id="ci-time" type="time" value={at} onChange={(e) => setAt(e.target.value)} required className={cn(field, 'min-h-[44px]')} />
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="ci-zone" className="mb-1 block font-semibold text-gray-900">Time zone</label>
          <TimeZoneSelect id="ci-zone" value={zone} onChange={setZone} className={cn(field, 'min-h-[44px]')} />
          <p className="mt-1 text-[13px] text-gray-600"><NoBreak>Check-in</NoBreak> and <NoBreak>run-of-show</NoBreak> times show in this zone.</p>
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="ci-link" className="mb-1 block font-semibold text-gray-900">Meeting link (optional)</label>
          <input id="ci-link" type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" className={cn(field, 'min-h-[44px]')} />
        </div>
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <button type="submit" disabled={busy} className={outlineBtn}>
            {busy ? 'Saving…' : 'Save settings'}
          </button>
          {saved && !error && (
            <span role="status" className="font-semibold text-[#15803D]">Saved.</span>
          )}
        </div>
        <div className="sm:col-span-2">
          <ErrorBox error={error} />
        </div>
      </form>
    </details>
  )
}
