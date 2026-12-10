'use client'

import { useEffect, useId, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { ConfirmDialog } from '@/components/tasks/confirm-dialog'
import { kit } from '@/components/ui/kit/styles'
import { addTeamMember, removeTeamMember } from '@/lib/actions/event-plans'
import type { PlanAdultDTO, PlanMemberDTO, PlanTeamDTO } from '@/lib/event-plans/types'
import { cn } from '@/lib/utils'
import { nb, NoBreak } from '@/components/ui/no-break'

function Avatar({ initials }: { initials: string }) {
  return (
    <span aria-hidden className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-primary-50 text-[13px] font-semibold text-primary-800">
      {initials || '?'}
    </span>
  )
}

function MinorDetails({ m }: { m: PlanMemberDTO }) {
  if (!m.isMinor) return null
  // Supervisor, consent and day role are only sent to admins, the event and safeguarding leads and this team's lead.
  if (m.supervisor === null && m.consentOnFile === null && m.dayRole === null) return null
  return (
    <div className="mt-1 space-y-0.5 text-[13px] text-gray-700">
      <div>Supervisor on the day: {m.supervisor?.name ?? <span className="font-semibold text-[#B91C1C]">▲ not set</span>}</div>
      {m.consentOnFile !== null && (
        <div>
          Parent consent:{' '}
          {m.consentOnFile ? (
            <span className="font-semibold text-[#15803D]">✓ on file</span>
          ) : (
            <span className="font-semibold text-[#B91C1C]">▲ missing</span>
          )}
        </div>
      )}
      {m.dayRole && <div>On the day: {m.dayRole}</div>}
    </div>
  )
}

export function TeamMembers({
  team,
  assignable,
  canTakeMinors,
}: {
  team: PlanTeamDTO
  assignable: PlanAdultDTO['assignable']
  /** False on adults-only teams and when the plan has no safeguarding lead: under-18s aren't offered at all. */
  canTakeMinors: boolean
}) {
  const router = useRouter()
  const [removing, setRemoving] = useState<PlanMemberDTO | null>(null)
  const [removeError, setRemoveError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const members = [...team.members].sort((a, b) => Number(b.isLead) - Number(a.isLead) || a.person.name.localeCompare(b.person.name))

  return (
    <div className="min-w-0">
      <h3 className="text-sm font-semibold text-gray-900">Members · {team.members.length}</h3>
      <ul className="mt-2 grid grid-cols-1 items-start gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {members.map((m) => (
          <li key={m.userId} className="flex min-w-0 items-start gap-2.5 rounded-lg border border-gray-200 bg-white p-2.5">
            <Avatar initials={m.person.initials} />
            <div className="min-w-0 flex-1">
              <div className="break-words text-sm font-semibold text-gray-900">{m.person.name}</div>
              <div className="text-[13px] text-gray-600"><NoBreak>{m.isLead ? 'Lead' : m.roleLabel}</NoBreak></div>
              <MinorDetails m={m} />
            </div>
            {team.canEdit && !m.isLead && (
              <button
                type="button"
                onClick={() => {
                  setRemoveError(null)
                  setRemoving(m)
                }}
                className="inline-flex min-h-[44px] flex-none items-center rounded-lg px-2 text-sm font-semibold text-red-700 hover:bg-red-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600"
              >
                Remove<span className="sr-only"> {m.person.name}</span>
              </button>
            )}
          </li>
        ))}
      </ul>
      {team.adultsOnly && (
        <p className="mt-2 inline-flex rounded-full bg-gray-100 px-3 py-1 text-[13px] font-semibold text-gray-700">Adults only: this team holds contacts or money</p>
      )}
      {team.canEdit && <AddMemberForm team={team} assignable={assignable} canTakeMinors={canTakeMinors} />}
      <ConfirmDialog
        open={removing !== null}
        title={`Remove ${removing?.person.name ?? ''} from ${team.name}?`}
        description="Their tasks stay on the plan. Give them to someone else if they still need doing."
        confirmLabel="Yes, remove"
        danger
        pending={pending}
        error={removeError}
        onCancel={() => setRemoving(null)}
        onConfirm={() =>
          startTransition(async () => {
            if (!removing) return
            const r = await removeTeamMember({ teamId: team.id, userId: removing.userId })
            if (!r.ok) return setRemoveError(r.error)
            setRemoving(null)
            router.refresh()
          })
        }
      />
    </div>
  )
}

function AddMemberForm({ team, assignable, canTakeMinors }: { team: PlanTeamDTO; assignable: PlanAdultDTO['assignable']; canTakeMinors: boolean }) {
  const router = useRouter()
  const id = useId()
  const [open, setOpen] = useState(false)
  const [userId, setUserId] = useState('')
  const [supervisorId, setSupervisorId] = useState('')
  const [consent, setConsent] = useState(false)
  const [dayRole, setDayRole] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  const memberIds = new Set(team.members.map((m) => m.userId))
  const choices = assignable.filter((p) => !memberIds.has(p.id) && (canTakeMinors || !p.isMinor))
  const minorsLeftOut = !canTakeMinors && assignable.some((p) => p.isMinor && !memberIds.has(p.id))
  // Focus: into the form when it opens, back to "Add member" when it closes (WCAG 2.4.3).
  const openBtn = useRef<HTMLButtonElement>(null)
  const firstField = useRef<HTMLSelectElement>(null)
  const wasOpen = useRef(false)
  useEffect(() => {
    if (open) firstField.current?.focus()
    else if (wasOpen.current) openBtn.current?.focus()
    wasOpen.current = open
  }, [open])
  const person = choices.find((p) => p.id === userId) ?? null
  const adults = assignable.filter((p) => !p.isMinor)

  const reset = () => {
    setUserId('')
    setSupervisorId('')
    setConsent(false)
    setDayRole('')
    setError(null)
  }

  if (!open) {
    return (
      <button ref={openBtn} type="button" onClick={() => setOpen(true)} className={cn(kit.secondary, 'mt-3 h-11')}>
        Add member
      </button>
    )
  }

  return (
    <form
      className="mt-3 flex min-w-0 flex-col gap-3 rounded-lg border border-gray-200 bg-gray-50 p-3"
      onSubmit={(e) => {
        e.preventDefault()
        setError(null)
        if (!person) return setError('Pick someone to add.')
        if (person.isMinor && !supervisorId) return setError('Pick the adult who supervises them on the day.')
        startTransition(async () => {
          const r = await addTeamMember({
            teamId: team.id,
            userId: person.id,
            supervisorId: person.isMinor ? supervisorId : null,
            consentOnFile: person.isMinor ? consent : undefined,
            dayRole: person.isMinor ? dayRole.trim() || null : null,
          })
          // A safeguarding rule's refusal comes back as plain words; show it as it is.
          if (!r.ok) return setError(r.error)
          reset()
          setOpen(false)
          router.refresh()
        })
      }}
    >
      <div>
        <label htmlFor={`${id}-person`} className="mb-1.5 block text-sm font-semibold text-gray-900">
          Person to add
        </label>
        <select ref={firstField} id={`${id}-person`} value={userId} onChange={(e) => setUserId(e.target.value)} className={cn(kit.input, 'h-11 rounded-lg')}>
          <option value="">Pick someone</option>
          {choices.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
              {p.isMinor ? ' (under 18)' : ''}
            </option>
          ))}
        </select>
        {minorsLeftOut && (
          <p className="mt-1 text-sm text-gray-700">
            <NoBreak>{team.adultsOnly
              ? nb('This team is adults only, so under-18s aren\'t listed.')
              : nb('Under-18s aren\'t listed until the plan has a safeguarding lead.')}</NoBreak>
          </p>
        )}
      </div>
      {person?.isMinor && (
        <>
          <p className="text-sm text-gray-700">
            {person.plainName} is <NoBreak>under 18</NoBreak>. Name the adult who supervises them on the day, and record the parent consent.
          </p>
          <div>
            <label htmlFor={`${id}-sup`} className="mb-1.5 block text-sm font-semibold text-gray-900">
              Supervisor on the day (an adult)
            </label>
            <select id={`${id}-sup`} value={supervisorId} onChange={(e) => setSupervisorId(e.target.value)} className={cn(kit.input, 'h-11 rounded-lg')}>
              <option value="">Pick an adult</option>
              {adults.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <label className="flex min-h-[44px] items-center gap-3 text-sm text-gray-900">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="h-5 w-5" />
            Parent consent is on file
          </label>
          <div>
            <label htmlFor={`${id}-role`} className="mb-1.5 block text-sm font-semibold text-gray-900">
              Role on the day (optional)
            </label>
            <input
              id={`${id}-role`}
              value={dayRole}
              maxLength={200}
              onChange={(e) => setDayRole(e.target.value)}
              placeholder="For example: Youth showcase, with Chris Moore"
              className={cn(kit.input, 'h-11 rounded-lg')}
            />
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="text-sm font-semibold text-red-700">
          <NoBreak>{error}</NoBreak>
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <button type="submit" disabled={pending} className={cn(kit.primary, 'h-11')}>
          {pending ? 'Adding…' : 'Add to team'}
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            reset()
            setOpen(false)
          }}
          className={cn(kit.secondary, 'h-11')}
        >
          Cancel
        </button>
      </div>
    </form>
  )
}
