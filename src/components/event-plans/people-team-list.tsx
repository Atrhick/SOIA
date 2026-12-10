'use client'

import { useId, useRef, useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Plus, ShieldCheck } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { kit } from '@/components/ui/kit/styles'
import { setMinorDayDetails } from '@/lib/actions/event-plans'
import type { MinorPlaceDTO, PeopleDTO, PeopleRowDTO } from '@/lib/event-plans/contacts'
import { cn } from '@/lib/utils'
import { fmtDay, plural } from './overview-format'
import { NoBreak } from '@/components/ui/no-break'

const pill = 'inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-1 text-[13px] font-semibold'
const small = 'text-[13px] text-gray-600'

/** "Who's on each team" (People.dc.html, first section). Members never come with an email or phone. */
export function PeopleTeamList({ data }: { data: PeopleDTO }) {
  const [editing, setEditing] = useState<{ row: PeopleRowDTO; place: MinorPlaceDTO } | null>(null)
  // The "Change" button that opened the dialog gets focus back when it closes (WCAG 2.4.3).
  const opener = useRef<HTMLElement | null>(null)
  const openEditor = (row: PeopleRowDTO, place: MinorPlaceDTO, el: HTMLElement) => {
    opener.current = el
    setEditing({ row, place })
  }
  const last = data.people.length - 1
  const cell = (i: number) => cn('px-4 py-3.5', i < last && 'border-b border-gray-100')
  const count = data.people.length
  const subtitle = [
    plural(count, 'person', 'people'),
    `${plural(data.teamCount, 'team')}${data.teamCount > 0 ? ', one lead each' : ''}`,
    `${data.minorCount} under 18`,
  ].join(' · ')

  return (
    <section aria-labelledby="who-h" className="min-w-0 rounded-xl border border-gray-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="min-w-0">
          <h2 id="who-h" className="text-base font-semibold text-gray-900">
            Who&apos;s on each team
          </h2>
          <p className="mt-1 text-[13px] text-gray-600"><NoBreak>{subtitle}</NoBreak></p>
        </div>
        <Link
          href={data.teamsPath}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-gray-300 bg-white px-4 text-sm font-medium text-gray-700 hover:bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-700"
        >
          <Plus aria-hidden className="h-4 w-4" />
          Add people
          <span className="sr-only"> (on Teams &amp; tasks: people are added per team)</span>
        </Link>
      </div>

      <SafeguardingBanner data={data} />

      {count === 0 ? (
        <p className="px-4 pb-4 text-sm text-gray-700">No one is on this plan yet. Add people on Teams &amp; tasks.</p>
      ) : (
        <>
          {/* Phones, tablets and small laptops (below 1280px): one card per person, every column shown */}
          <ul className="flex flex-col divide-y divide-gray-100 border-t border-gray-100 xl:hidden">
            {data.people.map((row) => (
              <li key={row.person.id} className="flex min-w-0 flex-col gap-2 p-4">
                <PersonCell row={row} />
                <dl className="grid grid-cols-1 gap-x-6 gap-y-1.5 text-sm md:grid-cols-2">
                  <Pair label="Teams">
                    <TeamsCell row={row} />
                  </Pair>
                  <Pair label="Role">
                    <RoleCell row={row} />
                  </Pair>
                  <Pair label="Can see">
                    <CanSeeCell row={row} />
                  </Pair>
                  <Pair label="Supervisor on the day">
                    <SupervisorCell row={row} canEdit={data.canEditMinorDetails} onEdit={(place, el) => openEditor(row, place, el)} />
                  </Pair>
                  <Pair label="Parent consent">
                    <ConsentCell row={row} />
                  </Pair>
                </dl>
              </li>
            ))}
          </ul>

          {/* 1280px and up: the table, sized to fit its box (no sideways scrolling, no hidden columns) */}
          <div className="relative hidden xl:block">
            <table className="w-full border-separate border-spacing-0 text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-gray-600">
                  {['Person', 'Teams', 'Role', 'Can see', 'Supervisor on the day', 'Parent consent'].map((h) => (
                    <th key={h} scope="col" className="border-b border-gray-200 bg-gray-50 px-4 py-2.5 font-semibold">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.people.map((row, i) => (
                  <tr key={row.person.id} className="align-middle">
                    <th scope="row" className={cn(cell(i), 'text-left font-semibold text-gray-900')}>
                      <PersonCell row={row} />
                    </th>
                    <td className={cell(i)}>
                      <TeamsCell row={row} />
                    </td>
                    <td className={cell(i)}>
                      <RoleCell row={row} />
                    </td>
                    <td className={cell(i)}>
                      <CanSeeCell row={row} />
                    </td>
                    <td className={cell(i)}>
                      <SupervisorCell row={row} canEdit={data.canEditMinorDetails} onEdit={(place, el) => openEditor(row, place, el)} />
                    </td>
                    <td className={cell(i)}>
                      <ConsentCell row={row} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {editing && (
        <MinorDetailsDialog
          key={`${editing.row.person.id}-${editing.place.teamId}`}
          row={editing.row}
          place={editing.place}
          choices={data.supervisorChoices}
          onClose={() => setEditing(null)}
          returnFocusTo={() => opener.current}
        />
      )}
    </section>
  )
}

function Pair({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-wrap gap-x-2">
      <dt className="text-gray-600"><NoBreak>{label}</NoBreak>:</dt>
      <dd className="min-w-0 text-gray-900">{children}</dd>
    </div>
  )
}

function SafeguardingBanner({ data }: { data: PeopleDTO }) {
  const s = data.safeguarding
  const leadName = s.lead?.name ?? null
  const missing = s.consentOnFile !== null ? s.places - s.consentOnFile : null
  return (
    <div className="mx-4 mb-4 flex gap-2.5 rounded-lg border border-[#BAE6FD] bg-[#F0F9FF] px-3.5 py-3 text-sm text-[#0C4A6E]">
      <ShieldCheck aria-hidden className="mt-0.5 h-5 w-5 flex-none" />
      <div className="min-w-0">
        {leadName ? (
          <p>
            <strong className="font-semibold">Safeguarding lead: {leadName}</strong>, reachable all day on <span className="whitespace-nowrap">{fmtDay(data.eventDay)}</span>. <NoBreak>Under-18s</NoBreak> see only their own tasks and the team channel, and are contacted through the team channel only. {leadName} is added
            to every channel with an <NoBreak>under-18</NoBreak>, so at least two adults are always in it. They never see anyone&apos;s contact details or own a
            contact, and each has an adult supervisor and a parent consent form.
          </p>
        ) : (
          <p>
            <strong className="font-semibold">No safeguarding lead is set yet.</strong> Set one before anyone <NoBreak>under 18</NoBreak> joins. <NoBreak>Under-18s</NoBreak> see
            only their own tasks and the team channel, never anyone&apos;s contact details, and each needs an adult supervisor and a parent
            consent form.
          </p>
        )}
        <p className="mt-1.5">
          <strong className="font-semibold"><NoBreak>Under-18s</NoBreak> on this plan:</strong>{' '}
          {s.minors === 0 ? (
            'none'
          ) : (
            <>
              {s.minors}
              {s.consentOnFile !== null && missing !== null && s.supervised !== null && (
                <>
                  {' · parent consent: '}
                  <NoBreak>{s.consentOnFile}</NoBreak> ✓{missing > 0 ? <> · {missing} missing ▲</> : null}
                  {' · supervisor named: '}
                  {s.supervised} of <NoBreak>{s.places}</NoBreak>
                  {s.supervised < s.places ? ' ▲' : ' ✓'}
                </>
              )}
            </>
          )}
        </p>
        {/* Phase 3 (GUESTS): guests coming to the event, from guestCounts (counts only). */}
        {(data as PeopleDTO & { guestLine?: string | null }).guestLine && (
          <p className="mt-1.5"><NoBreak>{(data as PeopleDTO & { guestLine?: string | null }).guestLine}</NoBreak></p>
        )}
      </div>
    </div>
  )
}

function PersonCell({ row }: { row: PeopleRowDTO }) {
  return (
    <div className="min-w-0">
      <div className="break-words font-semibold text-gray-900">{row.person.name}</div>
      {row.notes.length > 0 && <div className={cn(small, 'font-normal')}><NoBreak>{row.notes.join(' · ')}</NoBreak></div>}
    </div>
  )
}

function TeamsCell({ row }: { row: PeopleRowDTO }) {
  if (row.teams.length === 0) return <span className={small}>No team</span>
  const [first, ...rest] = row.teams
  return (
    <div className="min-w-0 text-gray-900">
      {first.name}
      {rest.length > 0 && <div className={small}>and {rest.map((t) => t.name).join(', ')}</div>}
    </div>
  )
}

function RoleCell({ row }: { row: PeopleRowDTO }) {
  return (
    <div>
      {row.roleLabel === 'Lead' ? (
        <span className={cn(pill, 'bg-[#E0F2FE] text-[#0C4A6E]')}>Lead</span>
      ) : row.roleLabel === 'Ambassador · Under 18' ? (
        <span className={cn(pill, 'bg-[#FEF3C7] text-[#92400E]')}><span>Ambassador · <NoBreak>Under 18</NoBreak></span></span>
      ) : (
        <span className="text-gray-900"><NoBreak>{row.roleLabel}</NoBreak></span>
      )}
      {row.accountRole && (
        <span className="text-gray-600">
          <span aria-hidden> · </span>
          <span className="sr-only">, account: </span>
          {row.accountRole}
        </span>
      )}
      {row.leadCount > 1 && <div className={cn(small, 'mt-1')}>{row.leadCount} teams</div>}
      {row.dayRole && <div className={cn(small, 'mt-1')}>{row.dayRole}</div>}
    </div>
  )
}

function CanSeeCell({ row }: { row: PeopleRowDTO }) {
  if (row.isMinor) return <span className="font-medium text-[#92400E]">Own tasks + team channel only</span>
  return <span className="text-gray-900">Whole plan</span>
}

function placeLabel(row: PeopleRowDTO, place: MinorPlaceDTO): string | null {
  return row.minor.length > 1 ? `${place.teamName}: ` : null
}

function SupervisorCell({ row, canEdit, onEdit }: { row: PeopleRowDTO; canEdit: boolean; onEdit: (place: MinorPlaceDTO, el: HTMLElement) => void }) {
  if (!row.isMinor) return <span className={small}>Not needed</span>
  return (
    <ul className="flex flex-col gap-1">
      {row.minor.map((place) => (
        <li key={place.teamId} className="flex flex-wrap items-center gap-x-2">
          <span>
            <NoBreak>{placeLabel(row, place)}</NoBreak>
            {!place.shown ? (
              <span className={small}>Not shown</span>
            ) : place.supervisor ? (
              <span className="text-gray-900"><NoBreak>{place.supervisor.name}</NoBreak></span>
            ) : (
              <span className="font-semibold text-[#B91C1C]">▲ Not set</span>
            )}
          </span>
          {canEdit && place.shown && (
            <button
              type="button"
              onClick={(e) => onEdit(place, e.currentTarget)}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg px-2 text-sm font-semibold text-primary-700 hover:bg-primary-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600"
            >
              Change<span className="sr-only"> supervisor and consent for {row.person.name}</span>
            </button>
          )}
        </li>
      ))}
    </ul>
  )
}

function ConsentCell({ row }: { row: PeopleRowDTO }) {
  if (!row.isMinor) return <span className={small}>Not needed</span>
  return (
    <ul className="flex flex-col gap-1">
      {row.minor.map((place) => (
        <li key={place.teamId}>
          <NoBreak>{placeLabel(row, place)}</NoBreak>
          {!place.shown || place.consentOnFile === null ? (
            <span className={small}>Not shown</span>
          ) : place.consentOnFile ? (
            <>
              <span className={cn(pill, 'bg-[#F0FDF4] text-[#15803D]')}>✓ On file</span>
              {place.consentRecordedOn && <div className={cn(small, 'mt-1 whitespace-nowrap')}>Recorded {fmtDay(place.consentRecordedOn)}</div>}
            </>
          ) : (
            <span className={cn(pill, 'bg-[#FEF2F2] text-[#B91C1C]')}>▲ Missing</span>
          )}
        </li>
      ))}
    </ul>
  )
}

/** Record consent and change the supervisor (admin, event lead, safeguarding lead). Reuses setMinorDayDetails. */
function MinorDetailsDialog({
  row,
  place,
  choices,
  onClose,
  returnFocusTo,
}: {
  row: PeopleRowDTO
  place: MinorPlaceDTO
  choices: PeopleDTO['supervisorChoices']
  onClose: () => void
  /** The button that opened this dialog; focus goes back to it on close. */
  returnFocusTo: () => HTMLElement | null
}) {
  const router = useRouter()
  const id = useId()
  const [supervisorId, setSupervisorId] = useState(place.supervisor?.id ?? '')
  const [consent, setConsent] = useState(Boolean(place.consentOnFile))
  const [error, setError] = useState<string | null>(null)
  const [supError, setSupError] = useState<string | null>(null)
  const supRef = useRef<HTMLSelectElement>(null)
  const [pending, startTransition] = useTransition()
  const options = place.supervisor && !choices.some((c) => c.id === place.supervisor?.id) ? [{ id: place.supervisor.id, name: place.supervisor.name }, ...choices] : choices

  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent
        className="max-h-[90vh] max-w-md overflow-y-auto"
        onCloseAutoFocus={(e) => {
          const el = returnFocusTo()
          if (el && el.isConnected) {
            e.preventDefault()
            el.focus()
          }
        }}
      >
        <DialogHeader className="pr-10 text-left">
          <DialogTitle className="break-words text-lg font-semibold">{row.person.name} on <NoBreak>{place.teamName}</NoBreak></DialogTitle>
          <DialogDescription className="text-sm text-gray-700">
            <NoBreak>Under 18</NoBreak>: name the adult who supervises them on the day, and record the parent consent form.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            setError(null)
            setSupError(null)
            if (!supervisorId) {
              setSupError('Pick the adult who supervises them on the day.')
              supRef.current?.focus()
              return
            }
            startTransition(async () => {
              const r = await setMinorDayDetails({ teamId: place.teamId, userId: row.person.id, supervisorId, consentOnFile: consent })
              if (!r.ok) return setError(r.error)
              onClose()
              router.refresh()
            })
          }}
        >
          <div>
            <label htmlFor={`${id}-sup`} className="mb-1.5 block text-sm font-semibold text-gray-900">
              Supervisor on the day (an adult on the plan)
            </label>
            <select
              ref={supRef}
              id={`${id}-sup`}
              value={supervisorId}
              onChange={(e) => setSupervisorId(e.target.value)}
              aria-invalid={supError ? true : undefined}
              aria-describedby={supError ? `${id}-sup-err` : undefined}
              className={cn(kit.input, 'h-11 rounded-lg', supError && 'border-red-600')}
            >
              <option value="">Pick an adult</option>
              {options.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            {supError && (
              <p id={`${id}-sup-err`} className="mt-1 text-sm font-semibold text-red-700">
                {supError}
              </p>
            )}
          </div>
          <label className="flex min-h-[44px] items-center gap-3 text-sm text-gray-900">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="h-5 w-5" />
            The parent consent form is on file
          </label>
          {error && (
            <p role="alert" className="text-sm font-semibold text-red-700">
              <NoBreak>{error}</NoBreak>
            </p>
          )}
          <div className="flex flex-wrap gap-3">
            <button type="submit" disabled={pending} className={cn(kit.primary, 'h-11')}>
              {pending ? 'Saving…' : 'Save'}
            </button>
            <button type="button" disabled={pending} onClick={onClose} className={cn(kit.secondary, 'h-11')}>
              Cancel
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
