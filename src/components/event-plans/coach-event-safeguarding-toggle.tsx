'use client'

import { useEffect, useState, useTransition } from 'react'
import { getSafeguardingLeadApproval, setSafeguardingLeadApproval } from '@/lib/actions/coach-events'
import { NoBreak } from '@/components/ui/no-break'

type State = { approved: boolean; approvedOn: string | null; approvedByName: string | null }

/**
 * Admin > Users > a user's settings: "Approved safeguarding lead" (P3-14). Admins only (the action refuses
 * anyone else); shown only for adults: for an under-18, or when the check fails, nothing is rendered.
 */
export function SafeguardingLeadToggle({ userId }: { userId: string }) {
  const [state, setState] = useState<State | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  useEffect(() => {
    let live = true
    setState(null)
    getSafeguardingLeadApproval(userId)
      .then((r) => {
        if (live && r.ok && r.data) setState(r.data)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [userId])

  if (!state) return null

  const toggle = (approved: boolean) => {
    setError(null)
    setSaved(null)
    startTransition(async () => {
      const r = await setSafeguardingLeadApproval({ userId, approved })
      if (!r.ok) {
        setError(r.error)
        return
      }
      setState({ approved, approvedOn: approved ? new Date().toISOString().slice(0, 10) : null, approvedByName: null })
      setSaved(approved ? 'Saved. They can now be chosen as a plan’s safeguarding lead.' : 'Saved. They can no longer be chosen as a safeguarding lead.')
    })
  }

  return (
    <section className="space-y-2 rounded-lg border border-gray-200 p-3">
      <h3 className="font-medium">Event plans</h3>
      <label className="flex min-h-[44px] items-start gap-3 rounded-md p-1">
        <input
          type="checkbox"
          className="mt-1 h-5 w-5"
          checked={state.approved}
          disabled={pending}
          onChange={(e) => toggle(e.target.checked)}
        />
        <span>
          <span className="font-medium text-gray-900">Approved safeguarding lead</span>
          <span className="block text-sm text-gray-600">
            Can be chosen as a plan&apos;s safeguarding lead, including on coaches&apos; events. Admins count as approved already.
            Taking it away doesn&apos;t change plans where they are already the lead.
          </span>
          {state.approved && state.approvedOn && (
            <span className="block text-sm text-gray-600">
              Approved {state.approvedOn}
              {state.approvedByName ? ` by ${state.approvedByName}` : ''}
            </span>
          )}
        </span>
      </label>
      {error && <p className="text-sm text-red-700" role="alert"><NoBreak>{error}</NoBreak></p>}
      {saved && <p className="text-sm text-green-700" role="status"><NoBreak>{saved}</NoBreak></p>}
    </section>
  )
}
