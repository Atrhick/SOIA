'use client'

/**
 * Done / Second try for one coach on a practice night. Before a result: two buttons. After: the result plus a small
 * "Change" that brings the two buttons back (QA 2026-12-30: a wrong tap must be fixable). The server decides who may
 * change what (a host can't turn Done into Second try for a Ready coach).
 */
import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import type { PracticeResult } from '@/lib/coach-path/practice-nights'

const small = 'h-9 px-3 rounded-lg border border-gray-300 bg-white text-sm font-semibold text-gray-800 hover:bg-gray-50 inline-flex items-center gap-1.5 disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600'

export function ResultBadge({ result }: { result: PracticeResult }) {
  return <span className={`ml-2 rounded-full px-2 py-0.5 text-xs font-semibold ${result === 'DONE' ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-800'}`}>{result === 'DONE' ? 'Done' : 'Second try'}</span>
}

export function ResultButtons({ name, result, canMark, busy, onMark }: { name: string; result: PracticeResult | null; canMark: boolean; busy: boolean; onMark: (r: PracticeResult) => Promise<boolean> }) {
  const [changing, setChanging] = useState(false)
  const [which, setWhich] = useState<PracticeResult | null>(null)
  if (!canMark) return null
  if (result && !changing) return <button type="button" className={small} onClick={() => setChanging(true)} aria-label={`Change the result for ${name}`}>Change</button>
  async function mark(r: PracticeResult) {
    setWhich(r)
    const ok = await onMark(r)
    setWhich(null)
    if (ok) setChanging(false)
  }
  return (
    <span className="flex flex-wrap gap-2">
      {(['DONE', 'SECOND_TRY'] as const).filter((r) => r !== result).map((r) => (
        <button key={r} type="button" className={small} disabled={busy} onClick={() => mark(r)}>{which === r && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}{r === 'DONE' ? 'Done' : 'Second try'}</button>
      ))}
      {result && <button type="button" className={small} onClick={() => setChanging(false)}>Keep it</button>}
    </span>
  )
}
