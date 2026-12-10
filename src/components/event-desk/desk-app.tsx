'use client'

// The Check-in desk (SPEC P3-7, P3-7a; PhoneDay.dc.html). The page HTML holds no guest data: the list comes from
// the JSON API and lives in IndexedDB (desk-store.ts), so the desk keeps working offline. Every action is a
// DeskOp put in the queue first and synced when there is a network (every 20 seconds, on reconnect, after each
// action). The server decides; this screen shows the queue on top of the last list (mergeQueue).
//
// The wipe: a `purge` answer from the server deletes this plan's list and queue before anything else, and the
// desk says "This event's guest list has been removed from this device." The device's own clock is a second
// safety net: once its today (plan zone) is past purgeAfter, the list is deleted after one last try to sync.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { signOut } from 'next-auth/react'
import { CalendarClock, Clock, ListOrdered, LogOut, MessageSquare, Plus, UserCheck } from 'lucide-react'
import {
  DESK_MAX_OPS, DESK_POLL_MS, PURGED_MESSAGE, applySyncResponse, deskNotOpenMessage, deskNotOpenYet, mergeQueue, pastPurgeDay, refusalAmong,
  type DeskGuestView,
} from '@/lib/event-plans/desk'
import type { DeskOp, DeskOpOutcome } from '@/lib/event-plans/types'
import type { DeskShellDTO } from '@/lib/event-plans/desk-server'
import { deskAddAnyway } from '@/lib/actions/event-desk'
import { resendGuestConsent } from '@/lib/actions/event-plan-guests'
import { kit } from '@/components/ui/kit/styles'
import { cn } from '@/lib/utils'
import {
  clearDeskData, enqueue, getDeviceId, getSnapshot, listQueue, newId, putSnapshot, settleQueue, snapshotKey, wipePlan, type StoredSnapshot,
} from './desk-store'
import { FULL_REFRESH_EVERY, fetchDeskSnapshot, looksOnline, postDeskSync, prepareOffline, type NetOutcome } from './desk-sync'
import { DeskStatus, type DeskNetState } from './desk-status'
import { DeskSearch } from './desk-search'
import { DeskToday } from './desk-today'
import { DeskWalkUp } from './desk-walk-up'
import { DeskRunOfShow } from './desk-ros'
import { nb, NoBreak } from '@/components/ui/no-break'

type Tab = 'today' | 'ros' | 'checkin'
type DeskSyncResult = { opId: string; outcome: DeskOpOutcome; message: string | null }
type Announce = { text: string; tone: 'ok' | 'refused'; who: string; opIds: string[]; alreadyFine?: string[] }
const MY_OPS_KEPT = 2000

/**
 * One bottom-bar item (QA A6): icons top-aligned in a row, a single-line 12px label under each, padding below the
 * label, and the whole item at least 56px tall (over the 44px target) at 360px wide.
 */
const TAB_ITEM =
  'flex min-h-[56px] w-full flex-col items-center justify-start gap-1 whitespace-nowrap px-1 pb-2 pt-2 text-center text-xs font-semibold leading-none'

export function DeskApp({ shell }: { shell: DeskShellDTO }) {
  const key = snapshotKey(shell.viewer.id, shell.planId)
  const [snap, setSnap] = useState<StoredSnapshot | null>(null)
  const [queue, setQueue] = useState<DeskOp[]>([])
  const [loaded, setLoaded] = useState(false)
  const [net, setNet] = useState<DeskNetState>('starting')
  const [netError, setNetError] = useState<string | null>(null)
  const [purged, setPurged] = useState<'server' | 'manual' | 'clock' | null>(null)
  const [notes, setNotes] = useState<Map<string, string>>(new Map())
  // Opens on Today (PhoneDay): Now/Next, the count and search together, then my jobs.
  const [tab, setTab] = useState<Tab>('today')
  const [query, setQuery] = useState('')
  const [walkUpOpen, setWalkUpOpen] = useState(false)
  // The line after an action. QA A7: when the server refuses the op it names, the refusal replaces it.
  const [announce, setAnnounceState] = useState<Announce | null>(null)
  const announceRef = useRef<Announce | null>(null)
  // Recent sync answers, for an op that synced (a poll) before its success line was even shown.
  const recentResults = useRef<DeskSyncResult[]>([])
  const setAnnounce = useCallback((a: Announce | null) => {
    announceRef.current = a
    setAnnounceState(a)
  }, [])
  const [now, setNow] = useState(() => new Date())
  const [online, setOnline] = useState(true)
  const [storageError, setStorageError] = useState<string | null>(null)
  const [confirmRemove, setConfirmRemove] = useState<'remove' | 'signout' | null>(null)
  const [bottomNote, setBottomNote] = useState<string | null>(null)

  const snapRef = useRef<StoredSnapshot | null>(null)
  const deviceRef = useRef<string | null>(null)
  const syncing = useRef(false)
  const again = useRef(false)
  const syncCount = useRef(0)
  const purgedRef = useRef(false)
  const searchRef = useRef<HTMLInputElement>(null)

  const saveSnap = useCallback(
    async (s: StoredSnapshot) => {
      snapRef.current = s
      setSnap(s)
      await putSnapshot(key, s)
    },
    [key]
  )

  const reloadQueue = useCallback(async () => {
    const q = await listQueue(key)
    setQueue(q)
    return q
  }, [key])

  const wipe = useCallback(
    async (why: 'server' | 'manual' | 'clock') => {
      purgedRef.current = true
      try {
        await wipePlan(shell.planId)
      } catch {
        await clearDeskData()
      }
      snapRef.current = null
      setSnap(null)
      setQueue([])
      setNotes(new Map())
      setPurged(why)
    },
    [shell.planId]
  )

  /** Second safety net: the device clock says the list's time is over. */
  const clockCheck = useCallback(async () => {
    const s = snapRef.current
    if (s && pastPurgeDay(s.purgeAfter, s.timeZone, new Date())) await wipe('clock')
  }, [wipe])

  /** Turns a failed call into the status strip; true = carry on. */
  const handle = useCallback(<T,>(r: NetOutcome<T>): r is { kind: 'ok'; data: T } => {
    if (r.kind === 'ok') return true
    if (r.kind === 'offline') setNet('offline')
    else if (r.kind === 'signed-out') setNet('signin')
    else if (r.kind === 'unavailable') setNet('unavailable')
    else if (r.kind === 'error') {
      setNet('error')
      setNetError(r.message)
    }
    return false
  }, [])

  const syncNow = useCallback(async () => {
    if (purgedRef.current) return
    if (syncing.current) {
      again.current = true
      return
    }
    syncing.current = true
    try {
      do {
        again.current = false
        if (!deviceRef.current) deviceRef.current = await getDeviceId()
        const all = await listQueue(key)
        const batch = all.slice(0, DESK_MAX_OPS)
        let current = snapRef.current

        // Queued ops always go first, so check-ins from the event day reach the server before any wipe.
        if (batch.length || current) {
          const r = await postDeskSync(shell.planId, { deviceId: deviceRef.current, cursor: current?.cursor ?? null, ops: batch })
          if (r.kind === 'purge') {
            await wipe('server')
            return
          }
          if (r.kind === 'error' && r.status === 400 && batch.length) {
            // A change the server can't read would block the queue for ever: drop the oldest one and say so.
            await settleQueue(key, [batch[0].opId], new Map())
            setNetError(`one change couldn't be saved and was removed (${r.message})`)
            setNet('error')
            again.current = true
            continue
          }
          if (!handle(r)) return
          const res = r.data
          const merged = applySyncResponse(current?.guests ?? [], res, batch)
          recentResults.current = [...recentResults.current, ...res.results].slice(-50)
          const shown = announceRef.current
          const refused = shown?.tone === 'ok' ? refusalAmong(res.results, shown.opIds, shown.alreadyFine) : null
          if (shown && refused) setAnnounce({ ...shown, text: `${shown.who}: ${refused}`, tone: 'refused' })
          await settleQueue(key, batch.map((o) => o.opId), merged.remap)
          if (merged.notes.size) {
            setNotes((n) => {
              const next = new Map(n)
              merged.notes.forEach((v, k) => next.set(k, v))
              return next
            })
          }
          if (current) {
            current = {
              ...current,
              guests: merged.guests,
              cursor: res.cursor,
              counts: res.counts,
              myOpIds: Array.from(new Set([...current.myOpIds, ...merged.appliedCheckIns])).slice(-MY_OPS_KEPT),
            }
          }
          if (all.length > batch.length) again.current = true
        }

        syncCount.current++
        if (!current || syncCount.current % FULL_REFRESH_EVERY === 0) {
          const g = await fetchDeskSnapshot(shell.planId)
          if (g.kind === 'purge') {
            await wipe('server')
            return
          }
          if (!handle(g)) {
            if (current) await saveSnap(current)
            return
          }
          if (g.data.purge) {
            await wipe('server')
            return
          }
          current = { ...g.data, myOpIds: current?.myOpIds ?? [], downloadedAt: new Date().toISOString() }
        }
        if (current) await saveSnap(current)
        setNet('live')
        setNetError(null)
        await reloadQueue()
      } while (again.current)
    } catch (error) {
      console.error('[DESK] sync', error)
      setStorageError('This phone could not save the guest list. Keep this page open, or try another browser.')
    } finally {
      syncing.current = false
      await clockCheck().catch(() => {})
    }
  }, [key, shell.planId, handle, wipe, saveSnap, reloadQueue, clockCheck, setAnnounce])

  // Open: the list on this phone first, then the server.
  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const [s, q] = await Promise.all([getSnapshot(key), listQueue(key)])
        if (!alive) return
        snapRef.current = s
        setSnap(s)
        setQueue(q)
      } catch {
        setStorageError('This phone could not open its stored guest list. The desk works only while online here.')
      }
      setLoaded(true)
      setOnline(looksOnline())
      void syncNow()
      void prepareOffline()
    })()
    return () => {
      alive = false
    }
  }, [key, syncNow])

  // Poll while open; sync again on reconnect and when the page comes back.
  useEffect(() => {
    const poll = setInterval(() => void syncNow(), DESK_POLL_MS)
    const tick = setInterval(() => setNow(new Date()), 30_000)
    const on = () => {
      setOnline(true)
      void syncNow()
    }
    const off = () => {
      setOnline(false)
      setNet('offline')
    }
    const vis = () => {
      if (document.visibilityState === 'visible') void syncNow()
    }
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    document.addEventListener('visibilitychange', vis)
    return () => {
      clearInterval(poll)
      clearInterval(tick)
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
      document.removeEventListener('visibilitychange', vis)
    }
  }, [syncNow])

  // QA N4: before the start of the event day (plan zone, this device's clock) the desk takes no attendance. The
  // server refuses it anyway, by its own clock; this only stops the screen offering it.
  const notOpenYet = deskNotOpenYet(snap?.eventDay ?? shell.eventDay, snap?.timeZone ?? shell.timeZone, now)
  const view = useMemo(
    () => (snap ? mergeQueue(snap.guests, queue, { firstName: shell.viewer.firstName }, { notOpenYet }) : null),
    [snap, queue, shell.viewer.firstName, notOpenYet]
  )
  const myOpIds = useMemo(() => new Set(snap?.myOpIds ?? []), [snap])

  const afterAction = (message: string, who: string, opIds: string[], alreadyFine: string[] = []) => {
    const refused = refusalAmong(recentResults.current, opIds, alreadyFine)
    setAnnounce({ text: refused ? `${who}: ${refused}` : message, tone: refused ? 'refused' : 'ok', who, opIds, alreadyFine })
    setQuery('')
    requestAnimationFrame(() => searchRef.current?.focus())
    void syncNow()
  }

  const queueOp = async (op: DeskOp, mine: boolean): Promise<string> => {
    try {
      await enqueue(key, op)
      if (mine && snapRef.current) {
        await saveSnap({ ...snapRef.current, myOpIds: [...snapRef.current.myOpIds, op.opId].slice(-MY_OPS_KEPT) })
      }
      await reloadQueue()
    } catch {
      setStorageError('This phone could not save that. Try again.')
    }
    return op.opId
  }

  const clearNote = (id: string) =>
    setNotes((n) => {
      if (!n.has(id)) return n
      const next = new Map(n)
      next.delete(id)
      return next
    })

  const onCheckIn = async (g: DeskGuestView) => {
    if (deskNotOpenYet(shell.eventDay, shell.timeZone, new Date())) return
    clearNote(g.id)
    const opId = await queueOp({ opId: newId(), kind: 'CHECK_IN', guestId: g.id, at: new Date().toISOString() }, true)
    afterAction(`Checked in ${g.firstName} ${g.lastName}`, `${g.firstName} ${g.lastName}`, [opId])
  }
  const onUndo = async (g: DeskGuestView) => {
    // Never undo over a safeguarding sign-out (the server refuses it too).
    if (!g.checkedInOpId || g.checkedOutAt) return
    clearNote(g.id)
    const opId = await queueOp({ opId: newId(), kind: 'UNDO_CHECK_IN', guestId: g.id, at: new Date().toISOString(), undoOfOpId: g.checkedInOpId }, false)
    afterAction(`Check-in undone for ${g.firstName} ${g.lastName}`, `${g.firstName} ${g.lastName}`, [opId])
  }
  const onCheckOut = async (g: DeskGuestView) => {
    if (deskNotOpenYet(shell.eventDay, shell.timeZone, new Date())) return
    clearNote(g.id)
    const opId = await queueOp({ opId: newId(), kind: 'CHECK_OUT', guestId: g.id, at: new Date().toISOString() }, false)
    afterAction(`${g.firstName} ${g.lastName} signed out to ${g.pickupName ?? 'their pickup adult'}`, `${g.firstName} ${g.lastName}`, [opId])
  }
  const onWalkUp = async (w: NonNullable<DeskOp['walkUp']>, checkInNow: boolean) => {
    const guestId = newId()
    const opIds = [await queueOp({ opId: newId(), kind: 'WALK_UP', guestId, at: new Date().toISOString(), walkUp: w }, false)]
    if (checkInNow && !deskNotOpenYet(shell.eventDay, shell.timeZone, new Date())) {
      opIds.push(await queueOp({ opId: newId(), kind: 'CHECK_IN', guestId, at: new Date().toISOString() }, true))
    }
    setWalkUpOpen(false)
    const name = `${w.firstName} ${w.lastName}`
    afterAction(
      w.isMinor
        ? `Added ${name}. They can be checked in once their parent confirms.`
        : checkInNow
          ? `Added and checked in ${name}`
          : `Added ${name}`,
      name,
      opIds,
      // A walk-up already on the list is fine when a check-in went with it.
      opIds.length > 1 ? [opIds[0]] : []
    )
  }
  const onAddAnyway = async (g: DeskGuestView) => {
    const r = await deskAddAnyway(shell.planId, g.id).catch(() => ({ ok: false as const, error: 'That needs a connection. Try again.' }))
    if (!r.ok) return r.error
    syncCount.current = FULL_REFRESH_EVERY - 1 // the next sync downloads the full list
    await syncNow()
    return `${g.firstName} is on the list now. Tap Check in.`
  }
  const onResend = async (g: DeskGuestView) => {
    const r = await resendGuestConsent(g.id).catch(() => ({ ok: false as const, error: 'That needs a connection. Try again.' }))
    return r.ok ? `We've emailed ${g.firstName}'s parent a new link.` : r.error
  }

  const removeFromPhone = async () => {
    setConfirmRemove(null)
    await wipe('manual')
  }
  const doSignOut = async () => {
    await clearDeskData()
    await signOut({ callbackUrl: '/login' })
  }
  const askSignOut = () => {
    if (queue.length) setConfirmRemove('signout')
    else void doSignOut()
  }

  const firstOfSg = snap?.safeguardingLead?.name ?? shell.safeguardingLeadName
  const channelHref = snap?.teamChannelHref ?? snap?.planChannelHref ?? null
  const pending = queue.length

  // ---------- render ----------

  /** Count + progress bar + sync state, search and walk-up: on Today (as in PhoneDay) and, with the full list, on Check-in. */
  const checkInPanel = (browse: boolean) =>
    snap && view ? (
      <section aria-labelledby="desk-ci-h" className="flex flex-col gap-3 rounded-xl border border-gray-200 bg-white p-3">
        <h2 id="desk-ci-h" className="sr-only">
          <NoBreak>Check-in</NoBreak>
        </h2>
        <DeskStatus state={net} counts={view.counts} pending={pending} planId={shell.planId} error={netError} />
        {notOpenYet && (
          <p className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900">
            <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              <NoBreak>{deskNotOpenMessage(snap.eventDay)}</NoBreak>
              <span className="block font-normal">You can look people up and add <NoBreak>walk-ups</NoBreak> now.</span>
            </span>
          </p>
        )}
        <DeskSearch
          guests={view.guests}
          query={query}
          onQuery={setQuery}
          searchRef={searchRef}
          access={snap.viewer.access}
          myOpIds={myOpIds}
          notes={notes}
          safeguardingLead={firstOfSg}
          guestTeamLead={snap.guestTeamLead?.name ?? null}
          online={online && net !== 'offline'}
          timeZone={snap.timeZone}
          notOpenYet={notOpenYet}
          onCheckIn={onCheckIn}
          onUndo={onUndo}
          onCheckOut={onCheckOut}
          onAddAnyway={onAddAnyway}
          onResend={onResend}
          browse={browse}
        />
        {walkUpOpen ? (
          <DeskWalkUp
            online={online && net !== 'offline'}
            minorsAllowed={!!snap.safeguardingLead}
            checkInOpen={!notOpenYet}
            onAdd={onWalkUp}
            onClose={() => {
              setWalkUpOpen(false)
              requestAnimationFrame(() => searchRef.current?.focus())
            }}
          />
        ) : (
          <button type="button" className={cn(kit.secondary, 'w-full justify-center')} onClick={() => setWalkUpOpen(true)}>
            <Plus className="h-5 w-5" aria-hidden="true" />
            <span>Add a <NoBreak>walk-up</NoBreak> guest</span>
          </button>
        )}
      </section>
    ) : null

  const header = (
    <header className="sticky top-0 z-20 border-b border-gray-200 bg-white">
      <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-semibold text-gray-900">{shell.eventName}</p>
          <p className="truncate text-sm text-gray-700"><NoBreak>Check-in</NoBreak> desk · {shell.viewer.firstName}</p>
        </div>
        <button type="button" onClick={askSignOut} className={cn(kit.quiet, 'text-gray-800')}>
          <LogOut className="h-5 w-5" aria-hidden="true" />
          Sign out
        </button>
      </div>
    </header>
  )

  if (purged) {
    return (
      <div className="flex min-h-[100dvh] flex-col bg-gray-50">
        {header}
        <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-4 px-4 py-6">
          <p role="status" className="rounded-xl border border-gray-200 bg-white p-4 text-base font-semibold text-gray-900">
            {purged === 'manual' ? 'The guest list has been removed from this phone.' : PURGED_MESSAGE}
          </p>
          {purged === 'manual' && (
            <button
              type="button"
              className={cn(kit.secondary, 'self-start')}
              onClick={() => {
                purgedRef.current = false
                setPurged(null)
                void syncNow()
              }}
            >
              Download it again
            </button>
          )}
          <a href="/" className={cn(kit.quiet, 'self-start')}>
            Back to my dashboard
          </a>
        </main>
      </div>
    )
  }

  return (
    <div className="flex min-h-[100dvh] flex-col bg-gray-50">
      {header}
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-4 px-4 pb-28 pt-4">
        {!snap && <DeskStatus state={net} counts={null} pending={pending} planId={shell.planId} error={netError} />}
        {storageError && (
          <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-semibold text-red-800">
            {storageError}
          </p>
        )}
        <p
          aria-live="polite"
          className={cn('text-base font-semibold', announce?.tone === 'refused' ? 'text-red-700' : 'text-green-700', !announce && 'sr-only')}
        >
          <NoBreak>{announce ? `${announce.tone === 'refused' ? '▲' : '✓'} ${announce.text}` : ''}</NoBreak>
        </p>

        {!snap && loaded && net !== 'starting' && net !== 'live' && (
          <p className="rounded-xl border border-gray-200 bg-white p-4 text-base text-gray-800">
            <NoBreak>{net === 'offline'
              ? "You're offline and this phone hasn't downloaded the guest list yet. Open the desk once with a connection."
              : 'The guest list is not on this phone yet.'}</NoBreak>
          </p>
        )}

        {snap && view && tab === 'today' && (
          <DeskToday
            jobs={snap.myJobs}
            eventDay={snap.eventDay}
            timeZone={snap.timeZone}
            now={now}
            supervises={snap.supervises}
            safeguardingLead={firstOfSg}
            eventLead={snap.eventLead.name}
            issueHref={snap.planChannelHref}
            online={online && net !== 'offline'}
            checkIn={checkInPanel(false)}
          />
        )}

        {snap && tab === 'ros' && <DeskRunOfShow rows={snap.runOfShow} eventDay={snap.eventDay} timeZone={snap.timeZone} now={now} />}

        {snap && view && tab === 'checkin' && (
          <>
            {checkInPanel(true)}

            <div className="mt-6 border-t border-gray-200 pt-4">
              {confirmRemove === 'remove' ? (
                <div className="flex flex-col gap-3 rounded-xl border border-red-200 bg-white p-4">
                  <p className="text-base text-gray-900">
                    {pending
                      ? nb(`${pending} ${pending === 1 ? 'check-in hasn’t' : 'check-ins haven’t'} synced yet and will be lost. Remove the guest list anyway?`)
                      : 'Remove the guest list from this phone?'}
                  </p>
                  <div className="flex flex-wrap gap-3">
                    <button type="button" className={kit.danger} onClick={removeFromPhone}>
                      Remove it
                    </button>
                    <button type="button" className={kit.secondary} onClick={() => setConfirmRemove(null)}>
                      Keep it
                    </button>
                  </div>
                </div>
              ) : (
                <button type="button" className={cn(kit.quiet, 'text-gray-800')} onClick={() => setConfirmRemove('remove')}>
                  Remove the guest list from this phone
                </button>
              )}
            </div>
          </>
        )}

        {confirmRemove === 'signout' && (
          <div role="alertdialog" aria-labelledby="desk-so" className="flex flex-col gap-3 rounded-xl border border-red-200 bg-white p-4">
            <p id="desk-so" className="text-base text-gray-900">
              {pending} {pending === 1 ? nb('check-in hasn’t') : nb('check-ins haven’t')} synced yet. Signing out removes them from this phone. Sign out anyway?
            </p>
            <div className="flex flex-wrap gap-3">
              <button type="button" className={kit.danger} onClick={() => void doSignOut()}>
                Sign out
              </button>
              <button type="button" className={kit.secondary} onClick={() => setConfirmRemove(null)}>
                Stay signed in
              </button>
            </div>
          </div>
        )}
        {bottomNote && <p className="text-sm text-gray-700">{bottomNote}</p>}
      </main>

      <nav aria-label="Check-in desk" className="fixed inset-x-0 bottom-0 z-20 border-t border-gray-200 bg-white pb-[env(safe-area-inset-bottom)]">
        <ul className="mx-auto grid max-w-3xl grid-cols-4">
          <li>
            <button
              type="button"
              aria-current={tab === 'today' ? 'page' : undefined}
              onClick={() => setTab('today')}
              className={cn(TAB_ITEM, tab === 'today' ? 'text-primary-700' : 'text-gray-700', kit.ring)}
            >
              <CalendarClock className="h-5 w-5" aria-hidden="true" />
              Today
            </button>
          </li>
          <li>
            <button
              type="button"
              aria-current={tab === 'ros' ? 'page' : undefined}
              onClick={() => setTab('ros')}
              className={cn(TAB_ITEM, tab === 'ros' ? 'text-primary-700' : 'text-gray-700', kit.ring)}
            >
              <ListOrdered className="h-5 w-5" aria-hidden="true" />
              Run of show
            </button>
          </li>
          <li>
            <button
              type="button"
              aria-current={tab === 'checkin' ? 'page' : undefined}
              onClick={() => {
                setTab('checkin')
                requestAnimationFrame(() => searchRef.current?.focus())
              }}
              className={cn(TAB_ITEM, tab === 'checkin' ? 'text-primary-700' : 'text-gray-700', kit.ring)}
            >
              <UserCheck className="h-5 w-5" aria-hidden="true" />
              <NoBreak>Check-in</NoBreak>
            </button>
          </li>
          <li>
            {channelHref && online && net !== 'offline' ? (
              <a href={channelHref} className={cn(TAB_ITEM, 'text-gray-700', kit.ring)}>
                <MessageSquare className="h-5 w-5" aria-hidden="true" />
                <span>
                  <span className="sr-only">Team </span>Channel
                </span>
              </a>
            ) : (
              <button
                type="button"
                onClick={() => setBottomNote(channelHref ? 'The team channel needs a connection.' : 'There is no team channel for this plan yet.')}
                className={cn(TAB_ITEM, 'text-gray-600', kit.ring)}
              >
                <MessageSquare className="h-5 w-5" aria-hidden="true" />
                <span>
                  <span className="sr-only">Team </span>Channel
                </span>
              </button>
            )}
          </li>
        </ul>
      </nav>
    </div>
  )
}
