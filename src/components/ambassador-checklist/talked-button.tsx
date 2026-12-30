'use client'

import { useState, useTransition } from 'react'
import { markCoachTalked } from '@/lib/actions/ambassador-checklist'

export function TalkedButton({ ambassadorId, label }: { ambassadorId: string; label: string }) {
  const [pending, start] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  if (done) return <p className="text-sm font-medium text-green-700" role="status">Saved. Talk to your coach is ticked.</p>
  return (
    <div className="space-y-2">
      <button
        type="button"
        disabled={pending}
        onClick={() => start(async () => {
          setError(null)
          const r = await markCoachTalked(ambassadorId)
          if (r.ok) setDone(true)
          else setError(r.error)
        })}
        className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-gray-800 hover:bg-gray-50 disabled:opacity-60"
      >
        {pending ? 'Saving...' : label}
      </button>
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
    </div>
  )
}
