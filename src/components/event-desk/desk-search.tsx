'use client'

// Search and check in (SPEC P3-7 "Checking in"). Search runs on the list stored on this phone; rows are 48px.
// The Check in button shows only for REGISTERED guests and, for an under-18, only with CONFIRMED parent consent.
// The server checks the same rules again (applyDeskOp); this screen refuses first.
import { useState } from 'react'
import { canCheckIn, clockInZone, deskConsentLabel, matchesSearch, type DeskGuestView } from '@/lib/event-plans/desk'
import { kit } from '@/components/ui/kit/styles'
import { cn } from '@/lib/utils'
import { nb, NoBreak } from '@/components/ui/no-break'

const MAX_RESULTS = 30
const MAX_BROWSE = 60

type Browse = 'todo' | 'in' | 'minors'
const TONE = { ok: 'text-green-700', wait: 'text-amber-700', stop: 'text-red-700' } as const

type Open = { id: string; kind: 'consent' | 'status' | 'signout' | 'undo' } | null

export function DeskSearch({
  guests,
  query,
  onQuery,
  searchRef,
  access,
  myOpIds,
  notes,
  safeguardingLead,
  guestTeamLead,
  online,
  timeZone,
  notOpenYet = false,
  onCheckIn,
  onUndo,
  onCheckOut,
  onAddAnyway,
  onResend,
  browse = false,
}: {
  guests: DeskGuestView[]
  query: string
  onQuery: (q: string) => void
  searchRef: React.RefObject<HTMLInputElement | null>
  access: 'FULL' | 'DESK'
  myOpIds: Set<string>
  notes: Map<string, string>
  safeguardingLead: string | null
  guestTeamLead: string | null
  online: boolean
  timeZone: string
  /** QA N4: before the event day no one is checked in or signed out (the server refuses it too). */
  notOpenYet?: boolean
  onCheckIn: (g: DeskGuestView) => void
  onUndo: (g: DeskGuestView) => void
  onCheckOut: (g: DeskGuestView) => void
  onAddAnyway: (g: DeskGuestView) => Promise<string | null>
  onResend: (g: DeskGuestView) => Promise<string | null>
  /** Check-in tab: with no name typed, list the guests (still to arrive / checked in / under 18). */
  browse?: boolean
}) {
  const [filter, setFilter] = useState<Browse>('todo')
  const [open, setOpen] = useState<Open>(null)
  const [panelMsg, setPanelMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const typed = !!query.trim()
  const results = typed ? guests.filter((g) => matchesSearch(g, query)) : []
  const lists: Record<Browse, DeskGuestView[]> = {
    todo: guests.filter((g) => g.status === 'REGISTERED' && !g.checkedInAt),
    in: guests.filter((g) => !!g.checkedInAt),
    minors: guests.filter((g) => g.isMinor && g.status === 'REGISTERED'),
  }
  const browsing = browse && !typed
  const shown = browsing ? lists[filter].slice(0, MAX_BROWSE) : results.slice(0, MAX_RESULTS)
  const toggle = (id: string, kind: NonNullable<Open>['kind']) => {
    setPanelMsg(null)
    setOpen((o) => (o && o.id === id && o.kind === kind ? null : { id, kind }))
  }
  const run = async (fn: () => Promise<string | null>) => {
    setBusy(true)
    const err = await fn()
    setPanelMsg(err ?? 'Done.')
    setBusy(false)
  }
  const sgLead = safeguardingLead ?? 'the safeguarding lead'

  return (
    <section aria-labelledby="desk-search-h" className="flex flex-col gap-3">
      <h2 id="desk-search-h" className="sr-only">
        Check in
      </h2>
      <div>
        <label htmlFor="desk-search" className={kit.label}>
          Search by name, then tap Check in
        </label>
        <input
          id="desk-search"
          ref={searchRef}
          type="search"
          inputMode="search"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          className={kit.input}
          placeholder="Type a guest's name"
        />
      </div>

      {browsing && (
        <div role="group" aria-label="Show" className="flex flex-wrap gap-2">
          {(
            [
              ['todo', 'Still to arrive'],
              ['in', 'Checked in'],
              ['minors', 'Under 18'],
            ] as const
          ).map(([k, word]) => (
            <button
              key={k}
              type="button"
              aria-pressed={filter === k}
              onClick={() => setFilter(k)}
              className={cn(
                'min-h-[44px] rounded-full border px-3.5 text-sm font-semibold',
                filter === k ? 'border-primary-700 bg-primary-700 text-white' : 'border-gray-300 bg-white text-gray-800',
                kit.ring
              )}
            >
              <NoBreak>{word}</NoBreak> ({lists[k].length})
            </button>
          ))}
        </div>
      )}
      {browsing && lists[filter].length > MAX_BROWSE && (
        <p className="text-sm text-gray-700">
          Showing {MAX_BROWSE} of {lists[filter].length}. Type a name to find someone.
        </p>
      )}
      {browsing && lists[filter].length === 0 && (
        <p className="text-sm text-gray-700">
          {filter === 'todo' ? 'Everyone on the list is checked in.' : filter === 'in' ? 'No one is checked in yet.' : nb('No under-18s on the list.')}
        </p>
      )}

      {query.trim() && (
        <p className="text-sm text-gray-700">
          {results.length === 0 ? nb('No one by that name. Check the spelling, or add them as a walk-up.') : results.length > MAX_RESULTS ? `Showing ${MAX_RESULTS} of ${results.length}. Type more of the name.` : null}
        </p>
      )}

      <ul className="flex flex-col gap-2">
        {shown.map((g) => {
          const name = `${g.firstName} ${g.lastName}`
          const isOpen = (k: NonNullable<Open>['kind']) => open?.id === g.id && open.kind === k
          const consentOk = g.consent === 'CONFIRMED'
          const consent = deskConsentLabel(g.consent)
          // No Undo once an under-18 has been signed out to their pickup adult: it would clear the sign-out.
          const canUndo = !!g.checkedInOpId && !g.checkedOutAt && (access === 'FULL' || myOpIds.has(g.checkedInOpId))
          const note = notes.get(g.id)
          const showCheckIn = !notOpenYet && !g.checkedInAt && canCheckIn(g)
          const showConsentHelp = !g.checkedInAt && g.status === 'REGISTERED' && g.isMinor && !consentOk
          const showStatusHelp = !g.checkedInAt && g.status !== 'REGISTERED'
          const showSignOut = !notOpenYet && !!g.checkedInAt && g.isMinor && !g.checkedOutAt
          const showUndo = !!g.checkedInAt && canUndo
          const actions = showCheckIn || showConsentHelp || showStatusHelp || showSignOut || showUndo
          return (
            <li key={g.id} className="rounded-xl border border-gray-200 bg-white px-3.5 py-2.5">
              {/* QA F9: the details get the full width; the actions sit on their own row underneath. */}
              <div className="flex min-h-[48px] flex-col justify-center">
                <div className="min-w-0">
                  <p className="break-words text-base font-semibold text-gray-900">{name}</p>
                  <p className="flex flex-wrap gap-x-2 text-sm text-gray-700">
                    {g.isMinor && (
                      <span>
                        <NoBreak>Under 18</NoBreak> ·{' '}
                        <span className={cn('whitespace-nowrap font-semibold', TONE[consent.tone])}><NoBreak>{consent.text}</NoBreak></span>
                      </span>
                    )}
                    {g.isMinor && g.pickupName && <span>Pickup: {g.pickupName}</span>}
                    {g.photoConsent === false && <span className="font-semibold text-gray-900">No photos</span>}
                    {g.status === 'WAITLISTED' && <span className="font-semibold text-amber-800">◷ Waiting list</span>}
                    {g.status === 'CANCELLED' && <span className="font-semibold text-red-700">✕ Cancelled</span>}
                    {g.checkedInAt && (
                      <span className="font-semibold text-green-700">
                        ✓ Checked in {clockInZone(timeZone, g.checkedInAt)}
                        {g.checkedInByName ? ` by ${g.checkedInByName}` : ''}
                        {g.pending ? ' (not synced yet)' : ''}
                      </span>
                    )}
                    {g.checkedOutAt && <span className="font-semibold text-gray-900">Signed out {clockInZone(timeZone, g.checkedOutAt)}</span>}
                  </p>
                  {g.needs && <p className="text-sm text-gray-700">Needs: <NoBreak>{g.needs}</NoBreak></p>}
                  {note && <p className="text-sm text-gray-700"><NoBreak>{note}</NoBreak></p>}
                </div>
              </div>

              {actions && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {showCheckIn && (
                    <button type="button" className={cn(kit.primary, 'h-12 min-w-[112px]')} onClick={() => onCheckIn(g)} aria-label={`Check in ${name}`}>
                      Check in
                    </button>
                  )}
                  {showConsentHelp && (
                    <button type="button" className={kit.secondary} aria-expanded={isOpen('consent')} onClick={() => toggle(g.id, 'consent')}>
                      What to do
                    </button>
                  )}
                  {showStatusHelp && (
                    <button type="button" className={kit.secondary} aria-expanded={isOpen('status')} onClick={() => toggle(g.id, 'status')}>
                      Not on the list
                    </button>
                  )}
                  {showSignOut && (
                    <button type="button" className={kit.secondary} aria-expanded={isOpen('signout')} onClick={() => toggle(g.id, 'signout')}>
                      Sign out
                    </button>
                  )}
                  {showUndo && (
                    <button type="button" className={kit.quiet} aria-expanded={isOpen('undo')} onClick={() => toggle(g.id, 'undo')}>
                      Undo
                    </button>
                  )}
                </div>
              )}

              {!g.checkedInAt && g.isMinor && !consentOk && g.status === 'REGISTERED' && !isOpen('consent') && (
                <p className={cn('mt-1 text-sm font-semibold', TONE[consent.tone])}><NoBreak>{consent.blocked}</NoBreak></p>
              )}

              {isOpen('consent') && (
                <div className="mt-3 flex flex-col gap-3 rounded-lg bg-gray-50 p-3 text-base text-gray-900">
                  <p>
                    Don&apos;t let {g.firstName} in yet. Ask {sgLead} (safeguarding lead) to help.{' '}
                    <NoBreak>{g.consent === 'PENDING'
                      ? 'We have emailed their parent; they can confirm now from their phone.'
                      : 'Their parent can confirm now from their phone.'}</NoBreak>
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {online ? (
                      <button type="button" className={kit.secondary} disabled={busy} onClick={() => run(() => onResend(g))}>
                        Send the consent email again
                      </button>
                    ) : (
                      <p className="text-sm text-gray-700">Sending the consent email again needs a connection.</p>
                    )}
                    {access === 'FULL' && g.parentPhone && (
                      <a href={`tel:${g.parentPhone.replace(/[^\d+]/g, '')}`} className={kit.secondary}>
                        Call parent: {g.parentPhone}
                      </a>
                    )}
                  </div>
                </div>
              )}

              {isOpen('status') && (
                <div className="mt-3 flex flex-col gap-3 rounded-lg bg-gray-50 p-3 text-base text-gray-900">
                  <p>
                    Not on the list for today<NoBreak>{g.status === 'WAITLISTED' ? ' (on the waiting list)' : ' (their place was cancelled)'}</NoBreak>. Ask{' '}
                    {guestTeamLead ?? 'the Registration lead'}.
                  </p>
                  {access === 'FULL' &&
                    (online ? (
                      <button type="button" className={cn(kit.secondary, 'self-start')} disabled={busy} onClick={() => run(() => onAddAnyway(g))}>
                        Add them anyway
                      </button>
                    ) : (
                      <p className="text-sm text-gray-700">Adding them anyway needs a connection.</p>
                    ))}
                </div>
              )}

              {isOpen('signout') && (
                <div className="mt-3 flex flex-col gap-3 rounded-lg bg-gray-50 p-3 text-base text-gray-900">
                  <p className="font-semibold">
                    {g.pickupName ? `Hand ${g.firstName} only to ${g.pickupName}.` : `No pickup adult is named for ${g.firstName}. Ask ${sgLead} before they leave.`}
                  </p>
                  {g.pickupName && <p className="text-sm text-gray-700">A <NoBreak>sign-out</NoBreak> can&apos;t be undone here. Check who is collecting them first.</p>}
                  {g.parentPhone && <p className="text-sm text-gray-700">Parent&apos;s phone: {g.parentPhone}</p>}
                  {g.pickupName && (
                    <button
                      type="button"
                      className={cn(kit.primary, 'self-start')}
                      onClick={() => {
                        setOpen(null)
                        onCheckOut(g)
                      }}
                    >
                      {g.pickupName} has collected them
                    </button>
                  )}
                </div>
              )}

              {isOpen('undo') && (
                <div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg bg-gray-50 p-3 text-base text-gray-900">
                  <p className="min-w-0 flex-1">Undo {g.firstName}&apos;s <NoBreak>check-in</NoBreak>?</p>
                  <button
                    type="button"
                    className={kit.danger}
                    onClick={() => {
                      setOpen(null)
                      onUndo(g)
                    }}
                  >
                    <span>Undo <NoBreak>check-in</NoBreak></span>
                  </button>
                </div>
              )}

              {open?.id === g.id && panelMsg && (
                <p role="status" className="mt-2 text-sm font-semibold text-gray-900">
                  <NoBreak>{panelMsg}</NoBreak>
                </p>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
