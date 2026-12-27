'use client'

import { useState, useTransition } from 'react'
import { markCheckInHandled } from '@/lib/actions/meeting-check-in'

export function CheckInHandledButton({ id, readOnly }: { id: string; readOnly: boolean }) {
  const [msg, setMsg] = useState<string | null>(null)
  const [pending, start] = useTransition()
  if (msg) return <span className="text-sm text-gray-700" role="status">{msg}</span>
  return (
    <button
      type="button"
      disabled={readOnly || pending}
      onClick={() => start(async () => { const r = await markCheckInHandled(id); setMsg(r.ok ? r.message : r.error) })}
      className="min-h-[40px] rounded-lg border border-gray-300 bg-white px-3 text-sm font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-50"
    >
      {pending ? 'Saving…' : 'Mark handled'}
    </button>
  )
}
