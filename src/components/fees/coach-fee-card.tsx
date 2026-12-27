'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Check, CreditCard, Loader2, Mail } from 'lucide-react'
import { applyFeeCode, coachFeeCheckoutCancelled, payCoachFee, removeFeeCode } from '@/lib/actions/coach-fee'
import { DiscountBox } from './discount-box'
import { FeeLines } from './fee-lines'

export interface CoachFeeCardData {
  roleLabel: string
  list: string
  discount: string | null
  due: string
  dueCents: number
  coveredRest: string | null
  code: string | null
  givenByStaff: boolean
  online: boolean
  refundLine: string
  status: 'DUE' | 'PAID' | 'COVERED' | 'REFUNDED'
  paidOn: string | null
  readOnly: boolean
}

const POLL_MS = 4000
const POLL_MAX = 30

/** Why the card is here (Pervis 2026-12-27): new ambassadors wait for the fee. */
export const COACH_FEE_WHY = "You're approved. Once your fee is settled, you can welcome new ambassadors."

/** The coach fee, due once approved (Ready). Under the next step on /coach/onboarding, and on the coach home until settled. */
export function CoachFeeCard({ fee, returned }: { fee: CoachFeeCardData; returned?: 'paid' | 'cancelled' | null }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [polls, setPolls] = useState(0)
  const zero = fee.dueCents === 0
  const waiting = returned === 'paid' && fee.status === 'DUE'

  useEffect(() => { if (returned === 'cancelled' && !fee.readOnly) coachFeeCheckoutCancelled().catch(() => {}) }, [returned, fee.readOnly])
  useEffect(() => {
    if (!waiting || polls >= POLL_MAX) return
    const id = setTimeout(() => { setPolls((n) => n + 1); router.refresh() }, POLL_MS)
    return () => clearTimeout(id)
  }, [waiting, polls, router])

  async function pay() {
    setBusy(true); setError(null)
    try {
      const r = await payCoachFee()
      if (r.ok && r.url) { window.location.assign(r.url); return }
      if (r.ok) { setDone(r.message ?? 'Done.'); router.refresh() }
      else setError(r.error)
    } catch {
      setError('Something went wrong. Please try again.')
    }
    setBusy(false)
  }

  if (fee.status !== 'DUE') {
    return (
      <section aria-labelledby="fee-title" className="rounded-xl border border-gray-200 bg-white p-4">
        <h2 id="fee-title" className="font-semibold text-gray-900">Coach fee</h2>
        <p className="mt-1 flex items-center gap-2 text-sm text-green-800">
          <Check className="h-4 w-4 flex-none" aria-hidden />
          {fee.status === 'COVERED' ? 'Covered, nothing to pay.' : fee.status === 'REFUNDED' ? 'Refunded.' : `Paid${fee.paidOn ? ` on ${fee.paidOn}` : ''}. Thank you.`}
        </p>
      </section>
    )
  }

  return (
    <section aria-labelledby="fee-title" className="rounded-xl border border-gray-200 bg-white p-4 space-y-3">
      <h2 id="fee-title" className="font-semibold text-gray-900">Your coach fee</h2>
      <p className="text-sm text-gray-700">{COACH_FEE_WHY}</p>
      {waiting ? (
        <p role="status" aria-live="polite" className="flex items-start gap-2 rounded-lg bg-green-50 border border-green-200 px-3 py-2 text-sm text-green-800">
          {polls < POLL_MAX ? <Loader2 className="h-4 w-4 mt-0.5 flex-none animate-spin" aria-hidden /> : <Check className="h-4 w-4 mt-0.5 flex-none" aria-hidden />}
          <span>{polls < POLL_MAX ? "Thank you. We're confirming your payment. This updates by itself." : "Thank you. This is taking longer than usual. We'll email you a receipt as soon as it's confirmed."}</span>
        </p>
      ) : (
        <>
          <FeeLines label={`${fee.roleLabel} fee · one time`} list={fee.list} discount={fee.discount} due={fee.due} coveredRest={fee.coveredRest} />
          {!fee.readOnly && <DiscountBox code={fee.code} locked={fee.givenByStaff} onApply={applyFeeCode} onRemove={removeFeeCode} />}
          {returned === 'cancelled' && <p className="rounded-lg bg-gray-50 border border-gray-200 px-3 py-2 text-sm text-gray-700">Payment was cancelled, and nothing was charged.</p>}
          {done && <p role="status" className="text-sm text-green-800">{done}</p>}
          {error && <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>}
          {zero || fee.online ? (
            <div className="space-y-2">
              <button type="button" onClick={pay} disabled={busy || fee.readOnly}
                className="min-h-11 w-full sm:w-auto px-5 rounded-xl border border-primary-700 bg-white text-primary-800 font-semibold inline-flex items-center justify-center gap-2 hover:bg-primary-50 disabled:opacity-60">
                {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : zero ? <Check className="h-4 w-4" aria-hidden /> : <CreditCard className="h-4 w-4" aria-hidden />}
                {zero ? 'Finish' : `Pay ${fee.due}`}
              </button>
              {!zero && <p className="text-xs text-gray-600">{fee.refundLine}</p>}
            </div>
          ) : (
            <div className="flex gap-3 rounded-xl border border-sky-200 bg-sky-50 p-3 text-sky-900">
              <Mail className="h-5 w-5 flex-none mt-0.5" aria-hidden />
              <div className="min-w-0 text-sm">
                <p className="font-semibold">Our team will contact you about payment.</p>
                <p className="mt-1">{fee.refundLine}</p>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  )
}
