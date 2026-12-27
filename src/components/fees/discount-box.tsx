'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2, Tag } from 'lucide-react'

type R = { ok: true } | { ok: false; error: string }

/**
 * "Have a discount code?" (a link that opens the box), then "Code X applied · Remove".
 * The price shown around it always comes from the server; this only sends the typed code.
 * A code given by the team is shown without Remove.
 */
export function DiscountBox({ code, locked, onApply, onRemove }: { code: string | null; locked: boolean; onApply: (code: string) => Promise<R>; onRemove: () => Promise<R> }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => { if (open) inputRef.current?.focus() }, [open])

  async function run(fn: () => Promise<R>) {
    setBusy(true); setError(null)
    try {
      const r = await fn()
      if (r.ok) { setValue(''); setOpen(false); router.refresh() }
      else setError(r.error)
    } catch {
      setError('Something went wrong. Please try again.')
    }
    setBusy(false)
  }

  if (code) {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <span className="inline-flex items-center gap-1.5 text-green-800"><Tag className="h-4 w-4" aria-hidden />{locked ? 'Discount from our team applied' : <>Code <strong className="font-mono">{code}</strong> applied</>}</span>
        {!locked && (
          <button type="button" onClick={() => run(onRemove)} disabled={busy} className="text-primary-700 underline underline-offset-2 hover:text-primary-800 disabled:opacity-60">
            {busy ? 'Removing…' : 'Remove'}
          </button>
        )}
        {error && <p role="alert" className="basis-full text-red-700">{error}</p>}
      </div>
    )
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} aria-expanded={false} className="text-sm font-semibold text-primary-700 underline underline-offset-2 hover:text-primary-800">
        Have a discount code?
      </button>
    )
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); if (value.trim()) run(() => onApply(value)) }} className="space-y-2" noValidate>
      <label htmlFor="discount-code" className="block text-sm font-semibold text-gray-700">Discount code</label>
      <div className="flex flex-wrap gap-2">
        <input ref={inputRef} id="discount-code" value={value} onChange={(e) => { setValue(e.target.value); setError(null) }} maxLength={40} autoComplete="off" autoCapitalize="characters" spellCheck={false}
          aria-invalid={!!error} aria-describedby={error ? 'discount-error' : undefined}
          className="min-w-0 flex-1 h-11 rounded-lg border border-gray-300 px-3 font-mono uppercase focus:outline-none focus:ring-2 focus:ring-primary-600" />
        <button type="submit" disabled={busy || !value.trim()} className="h-11 px-4 rounded-lg bg-primary-700 text-white text-sm font-semibold inline-flex items-center gap-2 hover:bg-primary-800 disabled:opacity-60">
          {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}Apply
        </button>
        <button type="button" onClick={() => { setOpen(false); setError(null) }} className="h-11 px-3 rounded-lg border border-gray-300 bg-white text-sm font-semibold text-gray-800">Cancel</button>
      </div>
      {error && <p id="discount-error" role="alert" className="text-sm text-red-700">{error}</p>}
    </form>
  )
}
