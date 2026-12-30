'use client'

/**
 * Admin practice nights (Package B). One main button per page ("New practice night"); everything else is small.
 * Waiting coaches sit at the top with "Add to a night". Rules: src/lib/coach-path/practice-nights.ts.
 */
import { useId, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2, Plus } from 'lucide-react'
import { NightTime } from '@/components/practice-nights/night-time'
import { ResultBadge, ResultButtons } from '@/components/practice-nights/result-cell'
import { NIGHT_ZONES, fmtNight, isLink, nightFields } from '@/lib/coach-path/practice-nights'
import { addCoachesToNight, cancelPracticeNight, createPracticeNight, markPracticeResult, removeCoachFromNight, updatePracticeNight } from '@/lib/actions/practice-nights'
import type { adminPracticeData, NightView } from '@/lib/coach-path/practice-nights-server'

type Data = Awaited<ReturnType<typeof adminPracticeData>>
type Res = { ok: true; message: string } | { ok: false; error: string }

const ring = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 focus-visible:ring-offset-2'
const small = `h-9 px-3 rounded-lg border border-gray-300 bg-white text-sm font-semibold text-gray-800 hover:bg-gray-50 inline-flex items-center gap-1.5 disabled:opacity-60 ${ring}`
const primary = `h-10 px-4 rounded-lg bg-primary-700 hover:bg-primary-800 text-white text-sm font-semibold inline-flex items-center gap-1.5 disabled:opacity-60 ${ring}`
const inp = 'w-full h-10 rounded-lg border border-gray-300 bg-white px-3 text-sm'
const card = 'rounded-xl border border-gray-200 bg-white p-4 sm:p-5 min-w-0'

function useAct() {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  async function act(fn: () => Promise<Res>) {
    setBusy(true); setMsg(null)
    const r = await fn()
    setBusy(false)
    setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error })
    if (r.ok) router.refresh()
    return r.ok
  }
  const Msg = () => (msg ? <p role={msg.ok ? 'status' : 'alert'} className={`text-sm ${msg.ok ? 'text-green-700' : 'text-red-700'}`}>{msg.text}</p> : null)
  return { busy, act, Msg }
}

export function PracticeNightsAdmin({ data, me, readOnly }: { data: Data; me: string; readOnly: boolean }) {
  const [creating, setCreating] = useState(false)
  const [allWaiting, setAllWaiting] = useState(false)
  const SHOWN = 8
  const waitingShown = allWaiting ? data.waiting : data.waiting.slice(0, SHOWN)
  return (
    <div className="space-y-6">
      {readOnly && <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">You&apos;re viewing as someone. Switch back to make changes.</p>}

      <section aria-labelledby="waiting-h" className={card}>
        <h2 id="waiting-h" className="text-lg font-semibold text-gray-900">Waiting for a practice night ({data.waiting.length})</h2>
        {data.waiting.length === 0 ? <p className="mt-1 text-sm text-gray-600">Nobody is waiting right now.</p> : (
          <ul className="mt-3 divide-y divide-gray-100">
            {waitingShown.map((w) => <WaitingRow key={w.userId} w={w} nights={data.upcoming} readOnly={readOnly} />)}
          </ul>
        )}
        {!allWaiting && data.waiting.length > SHOWN && (
          <button type="button" className={`mt-2 ${small}`} onClick={() => setAllWaiting(true)}>Show {data.waiting.length - SHOWN} more</button>
        )}
      </section>

      {!readOnly && (creating
        ? <NightForm hosts={data.hosts} waiting={data.waiting} onDone={() => setCreating(false)} />
        : <button type="button" className={primary} onClick={() => setCreating(true)}><Plus className="h-4 w-4" aria-hidden />New practice night</button>)}

      <section aria-labelledby="upcoming-h" className="space-y-3">
        <h2 id="upcoming-h" className="text-lg font-semibold text-gray-900">Coming up</h2>
        {data.upcoming.length === 0 && <p className="text-sm text-gray-600">No practice nights planned.</p>}
        {data.upcoming.map((n) => <NightCard key={n.id} n={n} hosts={data.hosts} waiting={data.waiting} me={me} readOnly={readOnly} others={data.upcoming.filter((o) => o.id !== n.id && !o.cancelled && !o.started)} />)}
      </section>

      {data.past.length > 0 && (
        <section aria-labelledby="past-h" className="space-y-3">
          <h2 id="past-h" className="text-lg font-semibold text-gray-900">Last 30 days</h2>
          {data.past.map((n) => <NightCard key={n.id} n={n} hosts={data.hosts} waiting={data.waiting} me={me} readOnly={readOnly} others={[]} />)}
        </section>
      )}
    </div>
  )
}

function WaitingRow({ w, nights, readOnly }: { w: Data['waiting'][number]; nights: NightView[]; readOnly: boolean }) {
  const id = useId()
  const [night, setNight] = useState('')
  const { busy, act, Msg } = useAct()
  const open = nights.filter((n) => !n.cancelled && !n.started && n.hostUserId !== w.userId)
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 py-2.5">
      <p className="min-w-0 text-sm text-gray-900"><span className="font-semibold">{w.name}</span>{!w.courseDone && <span className="ml-2 rounded-full bg-gray-100 px-2 py-0.5 text-xs font-semibold text-gray-700">Coach Ready not finished</span>}{w.secondTry && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">Second try</span>}</p>
      {!readOnly && (open.length === 0 ? <p className="text-xs text-gray-600">Make a night first to add them.</p> : (
        <div className="flex w-full items-center gap-2 sm:w-auto">
          <label htmlFor={`${id}-n`} className="sr-only">Night for {w.name}</label>
          <select id={`${id}-n`} value={night} onChange={(e) => setNight(e.target.value)} className="h-9 min-w-0 flex-1 rounded-lg border border-gray-300 bg-white px-2 text-sm sm:w-56 sm:flex-none">
            <option value="">Choose a night</option>
            {open.map((n) => <option key={n.id} value={n.id}>{fmtNight(n.startsAt, n.timeZone)} · {n.hostName ?? 'no host'}</option>)}
          </select>
          <button type="button" className={small} disabled={!night || busy} onClick={() => act(() => addCoachesToNight(night, [w.userId]))} aria-label={`Add ${w.name} to a night`}>{busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}<span className="whitespace-nowrap">Add to a night</span></button>
        </div>
      ))}
      <div className="w-full empty:hidden"><Msg /></div>
    </li>
  )
}

function NightForm({ hosts, waiting, n, onDone }: { hosts: Data['hosts']; waiting: Data['waiting']; n?: NightView; onDone: () => void }) {
  const id = useId()
  const start = n ? nightFields(n.startsAt, n.timeZone) : { day: '', time: '19:00' }
  const [day, setDay] = useState(start.day)
  const [time, setTime] = useState(start.time)
  const [minutes, setMinutes] = useState(n?.minutes ?? 90)
  const [timeZone, setZone] = useState(n?.timeZone ?? 'America/Chicago')
  const [place, setPlace] = useState(n?.place ?? '')
  const [hostUserId, setHost] = useState(n?.hostUserId ?? '')
  const [coaches, setCoaches] = useState<string[]>([])
  const { busy, act, Msg } = useAct()
  const invitedIds = new Set(n?.invites.map((i) => i.coachUserId) ?? [])
  const hostChoices = hosts.filter((h) => !invitedIds.has(h.userId) && !coaches.includes(h.userId))
  async function save() {
    const input = { day, time, minutes, timeZone, place, hostUserId }
    const ok = await act(() => (n ? updatePracticeNight(n.id, input) : createPracticeNight(input, coaches)))
    if (ok) onDone()
  }
  return (
    <form className={`${card} space-y-3`} onSubmit={(e) => { e.preventDefault(); save() }} aria-label={n ? 'Change practice night' : 'New practice night'}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div><label htmlFor={`${id}-d`} className="block text-sm font-semibold text-gray-800">Date</label><input id={`${id}-d`} type="date" required value={day} onChange={(e) => setDay(e.target.value)} className={inp} /></div>
        <div><label htmlFor={`${id}-t`} className="block text-sm font-semibold text-gray-800">Time</label><input id={`${id}-t`} type="time" required value={time} onChange={(e) => setTime(e.target.value)} className={inp} /></div>
        <div><label htmlFor={`${id}-z`} className="block text-sm font-semibold text-gray-800">Time zone</label>
          <select id={`${id}-z`} value={timeZone} onChange={(e) => setZone(e.target.value)} className={inp}>{NIGHT_ZONES.map((z) => <option key={z.id} value={z.id}>{z.label}</option>)}</select>
        </div>
        <div><label htmlFor={`${id}-m`} className="block text-sm font-semibold text-gray-800">Length</label>
          <select id={`${id}-m`} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} className={inp}>{[60, 90, 120].map((m) => <option key={m} value={m}>{m} minutes</option>)}</select>
        </div>
      </div>
      <div><label htmlFor={`${id}-p`} className="block text-sm font-semibold text-gray-800">Meeting link or place</label><input id={`${id}-p`} required value={place} onChange={(e) => setPlace(e.target.value)} placeholder="https://… or an address" className={inp} /></div>
      <div><label htmlFor={`${id}-h`} className="block text-sm font-semibold text-gray-800">Host</label>
        <select id={`${id}-h`} required value={hostUserId} onChange={(e) => setHost(e.target.value)} className={inp}>
          <option value="">Choose an admin or a Ready coach</option>
          {hostChoices.map((h) => <option key={h.userId} value={h.userId}>{h.name}{h.kind === 'ADMIN' ? ' (admin)' : ''}</option>)}
        </select>
      </div>
      {!n && waiting.length > 0 && (
        <fieldset>
          <legend className="text-sm font-semibold text-gray-800">Coaches to invite</legend>
          <div className="mt-1 grid grid-cols-1 gap-1 sm:grid-cols-2">
            {waiting.filter((w) => w.userId !== hostUserId).map((w) => (
              <label key={w.userId} className="flex items-center gap-2 text-sm text-gray-900"><input type="checkbox" className="h-4 w-4" checked={coaches.includes(w.userId)} onChange={(e) => setCoaches((c) => (e.target.checked ? [...c, w.userId] : c.filter((x) => x !== w.userId)))} />{w.name}</label>
            ))}
          </div>
        </fieldset>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" className={n ? small : primary} disabled={busy}>{busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}{n ? 'Save changes' : 'Save and tell them'}</button>
        <button type="button" className={small} onClick={onDone}>Close</button>
      </div>
      <Msg />
    </form>
  )
}

function NightCard({ n, hosts, waiting, me, readOnly, others }: { n: NightView; hosts: Data['hosts']; waiting: Data['waiting']; me: string; readOnly: boolean; others: NightView[] }) {
  const [editing, setEditing] = useState(false)
  const { busy, act, Msg } = useAct()
  const coming = n.invites.filter((i) => !i.cantMakeIt)
  const cant = n.invites.filter((i) => i.cantMakeIt)
  if (editing) return <NightForm hosts={hosts} waiting={waiting} n={n} onDone={() => setEditing(false)} />
  return (
    <article className={`${card} space-y-3 ${n.cancelled ? 'opacity-75' : ''}`} aria-label={`Practice night ${n.startsAt}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold text-gray-900"><NightTime iso={n.startsAt} zone={n.timeZone} />{n.cancelled && <span className="ml-2 rounded-full bg-gray-200 px-2 py-0.5 text-xs font-semibold text-gray-700">Cancelled</span>}</p>
          <p className="text-sm text-gray-700 break-words">Host: {n.hostName ?? 'none'} · {isLink(n.place) ? <a href={n.place} className="font-semibold text-primary-700 underline" target="_blank" rel="noreferrer">Meeting link</a> : n.place} · {n.minutes} minutes</p>
          {n.hostProblem && !n.cancelled && <p className="mt-1 text-sm font-semibold text-amber-800">Needs a new host: {n.hostProblem}</p>}
        </div>
        {!readOnly && n.upcoming && (
          <div className="flex flex-wrap gap-2">
            <button type="button" className={small} onClick={() => setEditing(true)}>Change</button>
            <button type="button" className={small} disabled={busy} onClick={() => { if (window.confirm('Cancel this practice night? The host and the coaches will be told.')) act(() => cancelPracticeNight(n.id)) }}>Cancel night</button>
          </div>
        )}
      </div>
      <div>
        <h3 className="text-sm font-semibold text-gray-800">Coming ({coming.length})</h3>
        {coming.length === 0 ? <p className="text-sm text-gray-600">Nobody yet. Add coaches from the waiting list above.</p> : (
          <ul className="mt-1 divide-y divide-gray-100">
            {coming.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="min-w-0 text-sm text-gray-900">{i.name}{i.result && <ResultBadge result={i.result} />}</span>
                {!readOnly && (
                  <span className="flex flex-wrap gap-2">
                    <ResultButtons name={i.name} result={i.result} busy={busy} canMark={!n.cancelled && i.coachUserId !== me && (n.started || !!i.result)} onMark={(r) => act(() => markPracticeResult(i.id, r))} />
                    {n.upcoming && !i.result && <MoveCoach coachUserId={i.coachUserId} name={i.name} others={others.filter((o) => o.hostUserId !== i.coachUserId)} />}
                    {n.upcoming && !i.result && <button type="button" className={small} disabled={busy} onClick={() => act(() => removeCoachFromNight(n.id, i.coachUserId))}>Take off</button>}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        {cant.length > 0 && <p className="mt-1 text-xs text-gray-600">Can&apos;t make it: {cant.map((c) => c.name).join(', ')}</p>}
      </div>
      <Msg />
    </article>
  )
}

/** "Move" a coach to another upcoming night: the move code (one "moved" email). Only when there's somewhere to go. */
function MoveCoach({ coachUserId, name, others }: { coachUserId: string; name: string; others: NightView[] }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [to, setTo] = useState('')
  const { busy, act, Msg } = useAct()
  if (others.length === 0) return null
  if (!open) return <button type="button" className={small} onClick={() => setOpen(true)}>Move</button>
  return (
    <span className="flex w-full flex-wrap items-center gap-2">
      <label htmlFor={`${id}-to`} className="sr-only">Move {name} to</label>
      <select id={`${id}-to`} value={to} onChange={(e) => setTo(e.target.value)} className="h-9 min-w-0 flex-1 rounded-lg border border-gray-300 bg-white px-2 text-sm">
        <option value="">Move to…</option>
        {others.map((o) => <option key={o.id} value={o.id}>{fmtNight(o.startsAt, o.timeZone)} · {o.hostName ?? 'no host'}</option>)}
      </select>
      <button type="button" className={small} disabled={!to || busy} onClick={async () => { if (await act(() => addCoachesToNight(to, [coachUserId]))) setOpen(false) }}>{busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}Move</button>
      <button type="button" className={small} onClick={() => setOpen(false)}>Close</button>
      <span className="w-full empty:hidden"><Msg /></span>
    </span>
  )
}
