'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ConfirmDialog } from '@/components/tasks/confirm-dialog'
import { kit } from '@/components/ui/kit/styles'
import { archivePlan } from '@/lib/actions/event-plans'
import { approveSignupPage, stepInAsEventLead, withdrawSignupApproval } from '@/lib/actions/coach-events'
import type { CoachEventRowDTO } from '@/lib/event-plans/types'
import { cn } from '@/lib/utils'
import { fmtDay, plural } from './overview-format'
import { NoBreak } from '@/components/ui/no-break'

type Action = 'approve' | 'withdraw' | 'step-in' | 'archive'

const CONFIRM: Record<Action, { title: (r: CoachEventRowDTO) => string; label: string; body: string; danger?: boolean }> = {
  approve: {
    title: (r) => `Approve the sign-up page for ${r.eventName}?`,
    label: 'Yes, approve the page',
    body: 'While sign-up is open, anyone with the link can sign up as a guest. The coach gets a notice. You can take the page offline at any time.',
  },
  withdraw: {
    title: (r) => `Take the sign-up page for ${r.eventName} offline?`,
    label: 'Yes, take it offline',
    body: 'The public page goes back to "Coming soon" and takes no new sign-ups. Guests already signed up keep their places.',
    danger: true,
  },
  'step-in': {
    title: (r) => `Step in as event lead for ${r.eventName}?`,
    label: 'Yes, make me event lead',
    body: 'You become the event lead and join the plan channel. The coach stays on any team they are on. This is recorded in the audit log.',
  },
  archive: {
    title: (r) => `Archive the plan for ${r.eventName}?`,
    label: 'Yes, archive the plan',
    body: 'The plan leaves every list, its tasks are archived and its channels close to everyone but admins. The event is not changed. You can restore it from Event plans.',
    danger: true,
  },
}

function SignupState({ row }: { row: CoachEventRowDTO }) {
  // An archived plan takes no sign-ups and needs no approval: say so instead of "Waiting" or "Live".
  if (row.planArchived) return <span className="text-gray-700">Archived</span>
  if (!row.planId || !row.signupOpen) return <span className="text-gray-700"><span aria-hidden="true">○ </span>Closed</span>
  if (row.signupApproval === 'APPROVED') return <span className="font-medium text-green-700"><span aria-hidden="true">● </span>Live</span>
  return <span className="font-medium text-amber-700"><span aria-hidden="true">◆ </span>Waiting for approval</span>
}

function SafeguardingState({ row }: { row: CoachEventRowDTO }) {
  if (!row.safeguardingLead) return <span className="text-gray-700">None</span>
  return row.safeguardingLead.approved ? (
    <span className="text-gray-900">{row.safeguardingLead.name} <span className="text-green-700"><span aria-hidden="true">✓</span> approved</span></span>
  ) : (
    <span className="text-gray-900">{row.safeguardingLead.name} <span className="font-medium text-red-700"><span aria-hidden="true">▲</span> Safeguarding lead not approved</span></span>
  )
}

/** /admin/plans/coach-events: one card per coach event (cards, not a table, so 360px phones need no sideways scroll). */
export function CoachEventOversight({ rows, viewerId }: { rows: CoachEventRowDTO[]; /** The admin looking: hides "Step in" once they lead. */ viewerId: string }) {
  const router = useRouter()
  const [pendingAction, setPendingAction] = useState<{ row: CoachEventRowDTO; action: Action } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  if (rows.length === 0) {
    return <div className="rounded-xl border border-gray-200 bg-white p-6 text-sm text-gray-700">No coach has made an event yet.</div>
  }

  const run = () => {
    if (!pendingAction?.row.planId) return
    const { row, action } = pendingAction
    const planId = row.planId!
    startTransition(async () => {
      const r =
        action === 'approve' ? await approveSignupPage(planId)
        : action === 'withdraw' ? await withdrawSignupApproval(planId)
        : action === 'step-in' ? await stepInAsEventLead(planId)
        : await archivePlan(planId)
      if (!r.ok) {
        setError(r.error)
        router.refresh()
        return
      }
      setPendingAction(null)
      setDone(
        action === 'approve' ? `The sign-up page for ${row.eventName} is approved.`
        : action === 'withdraw' ? `The sign-up page for ${row.eventName} is offline.`
        : action === 'step-in' ? `You are now the event lead for ${row.eventName}.`
        : `The plan for ${row.eventName} is archived.`
      )
      router.refresh()
    })
  }

  const ask = (row: CoachEventRowDTO, action: Action) => {
    setError(null)
    setDone(null)
    setPendingAction({ row, action })
  }

  const btn = cn(kit.secondary, 'h-11 text-sm')
  const conf = pendingAction ? CONFIRM[pendingAction.action] : null

  return (
    <>
      <p role="status" className="sr-only"><NoBreak>{done ?? ''}</NoBreak></p>
      {done && <div className="rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800"><NoBreak>{done}</NoBreak></div>}
      <ul className="flex flex-col gap-3">
        {rows.map((r) => (
          <li key={r.eventId} className="rounded-xl border border-gray-200 bg-white p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="break-words text-base font-semibold text-gray-900">{r.eventName}</h2>
                <p className="mt-0.5 text-sm text-gray-700">
                  {fmtDay(r.eventDay, { year: true })} · Coach: {r.coach.name}
                </p>
              </div>
              {r.planId ? (
                r.planArchived ? (
                  <span className="inline-flex min-h-[44px] items-center gap-1.5 text-sm text-gray-700">
                    Archived plan
                    <span aria-hidden="true">·</span>
                    <Link href={`/admin/plans/${r.planId}`} className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center font-medium text-primary-700 underline underline-offset-2 hover:text-primary-900">
                      Open<span className="sr-only"> the archived plan for {r.eventName}</span>
                    </Link>
                  </span>
                ) : (
                  <Link href={`/admin/plans/${r.planId}`} className={cn(kit.secondary, 'h-11 text-sm')}>
                    Open plan<span className="sr-only"> for {r.eventName}</span>
                  </Link>
                )
              ) : (
                <span className="inline-flex min-h-[44px] items-center text-sm text-gray-700">No plan yet</span>
              )}
            </div>
            <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-5">
              <div className="min-w-0">
                <dt className="text-[13px] text-gray-600">Program</dt>
                <dd className="break-words text-gray-900">{r.programName ?? 'Not for one program'}</dd>
              </div>
              {/* With no plan, the card says "No plan yet" once (top right); the plan columns stay out. */}
              {r.planId && (
              <>
              <div className="min-w-0">
                <dt className="text-[13px] text-gray-600">Event lead</dt>
                <dd className="break-words text-gray-900">{r.eventLead?.name ?? 'None'}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-[13px] text-gray-600">Safeguarding lead</dt>
                <dd className="break-words"><SafeguardingState row={r} /></dd>
              </div>
              <div className="min-w-0">
                <dt className="text-[13px] text-gray-600"><NoBreak>Sign-up</NoBreak></dt>
                <dd><SignupState row={r} /></dd>
              </div>
              <div className="min-w-0">
                <dt className="text-[13px] text-gray-600">Guests</dt>
                <dd className="text-gray-900">{`${plural(r.guestsRegistered, 'guest')} registered`}</dd>
              </div>
              </>
              )}
            </dl>
            {r.planId && !r.planArchived && (
              <div className="mt-3 flex flex-wrap gap-2">
                {r.signupApproval === 'APPROVED' ? (
                  <button type="button" className={btn} onClick={() => ask(r, 'withdraw')}>
                    Take the page offline<span className="sr-only"> for {r.eventName}</span>
                  </button>
                ) : (
                  <button type="button" className={btn} onClick={() => ask(r, 'approve')}>
                    <span>Approve <NoBreak>sign-up</NoBreak> page<span className="sr-only"> for {r.eventName}</span></span>
                  </button>
                )}
                {r.eventLead?.id !== viewerId && (
                  <button type="button" className={btn} onClick={() => ask(r, 'step-in')}>
                    Step in as event lead<span className="sr-only"> for {r.eventName}</span>
                  </button>
                )}
                <button type="button" className={btn} onClick={() => ask(r, 'archive')}>
                  Archive plan<span className="sr-only"> for {r.eventName}</span>
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {pendingAction && conf && (
        <ConfirmDialog
          open
          title={conf.title(pendingAction.row)}
          confirmLabel={conf.label}
          danger={conf.danger}
          pending={pending}
          error={error}
          onCancel={() => setPendingAction(null)}
          onConfirm={run}
        >
          <p className="text-[15px] text-gray-700"><NoBreak>{conf.body}</NoBreak></p>
        </ConfirmDialog>
      )}
    </>
  )
}
