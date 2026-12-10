'use client'

// The Check-in desk's count and sync state, always visible at the top of the check-in panel (SPEC P3-7,
// PhoneDay.dc.html): "64 of 146 checked in" with the state on the right (colour + shape or icon + word), the
// progress bar, and a line under it when the desk is offline or can't sync. role="status".
import { WifiOff } from 'lucide-react'
import { cn } from '@/lib/utils'
import { nb, NoBreak } from '@/components/ui/no-break'

export type DeskNetState = 'starting' | 'live' | 'offline' | 'signin' | 'unavailable' | 'error'

export function DeskStatus({
  state,
  counts,
  pending,
  planId,
  error,
}: {
  state: DeskNetState
  counts: { registered: number; checkedIn: number } | null
  pending: number
  planId: string
  error: string | null
}) {
  const count = counts ? `${counts.checkedIn} of ${counts.registered} checked in` : 'Loading the guest list…'
  const share = counts && counts.registered > 0 ? Math.min(100, Math.round((counts.checkedIn / counts.registered) * 100)) : 0
  const waiting = pending === 1 ? '1 check-in will sync' : `${pending} check-ins will sync`
  const failed = state === 'signin' || state === 'unavailable' || state === 'error'

  let chip: React.ReactNode
  if (state === 'live') chip = <span className="text-green-700"><span aria-hidden="true">● </span>Live count</span>
  else if (state === 'offline')
    chip = (
      <span className="inline-flex items-center gap-1 text-amber-800">
        <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
        Offline
      </span>
    )
  else if (failed) chip = <span className="text-red-700"><span aria-hidden="true">▲ </span>Not syncing</span>
  else chip = <span className="text-gray-700">Connecting…</span>

  let detail: React.ReactNode = null
  if (state === 'live' && pending > 0) {
    detail = <p className="text-sm text-gray-700">Syncing {pending} {pending === 1 ? 'change' : 'changes'}…</p>
  } else if (state === 'offline') {
    detail = (
      <p className="flex items-start gap-1.5 rounded-lg bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900">
        <WifiOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          <NoBreak>{pending > 0 ? `Offline: ${waiting} once you're online` : nb("Offline: check-ins are kept on this phone and sync once you're online")}</NoBreak>
          {counts && <span className="block font-normal">The count is from this phone&apos;s list.</span>}
        </span>
      </p>
    )
  } else if (state === 'signin') {
    detail = (
      <p className="rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-800">
        <span aria-hidden="true">▲ </span>Couldn&apos;t sync: {/* A full page load, so the desk link survives sign-in. */}
        <a href={`/login?callbackUrl=${encodeURIComponent(`/desk/${planId}`)}`} className="underline">
          sign in again
        </a>
        {pending > 0 && <span className="block font-normal"><NoBreak>{waiting}</NoBreak> after you sign in. They are kept on this phone.</span>}
      </p>
    )
  } else if (state === 'unavailable') {
    detail = (
      <p className="rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-800">
        <span aria-hidden="true">▲ </span>Couldn&apos;t sync: the <NoBreak>check-in</NoBreak> desk isn&apos;t available right now.
        {pending > 0 && <span className="block font-normal"><NoBreak>{waiting}</NoBreak> later. They are kept on this phone.</span>}
      </p>
    )
  } else if (state === 'error') {
    detail = (
      <p className="rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-800">
        <span aria-hidden="true">▲ </span>Couldn&apos;t sync<NoBreak>{error ? `: ${error}` : ''}</NoBreak>
        {pending > 0 && <span className="block font-normal"><NoBreak>{waiting}</NoBreak> when it works again.</span>}
      </p>
    )
  }

  return (
    <div role="status" className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[15px] font-bold leading-snug text-gray-900">{count}</span>
        <span className={cn('shrink-0 text-sm font-semibold')}><NoBreak>{chip}</NoBreak></span>
      </div>
      <div
        role="progressbar"
        aria-label="Guests checked in"
        aria-valuemin={0}
        aria-valuemax={counts ? Math.max(1, counts.registered) : 1}
        aria-valuenow={counts ? Math.min(counts.checkedIn, counts.registered) : 0}
        aria-valuetext={counts ? `${counts.checkedIn} of ${counts.registered} checked in` : 'Loading the guest list'}
        className="h-1.5 rounded-full bg-gray-200"
      >
        <div className="h-1.5 rounded-full bg-primary-700 transition-[width]" style={{ width: `${share}%` }} />
      </div>
      <NoBreak>{detail}</NoBreak>
    </div>
  )
}
