'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { giveCoachDiscount, removePaymentDiscount } from '@/lib/actions/discount-codes'
import { DISCOUNT_KINDS, DISCOUNT_REASONS, type DiscountKindValue } from '@/lib/discounts/core'
import { RefundButton } from '@/app/(dashboard)/admin/journey-payments/journey-payments-client'

export interface StaffFee {
  prospectId: string
  paymentId: string
  firstName: string
  /** e.g. "Coach fee: $99, due since Dec 20" / "Paid $79 on Dec 22 (fee $99, discount $20)" */
  line: string
  refundRule: string | null
  refundReason: string | null
  pending: boolean
  code: string | null
  refundable: boolean
  amount: string
}

const inputCls = 'h-10 rounded-lg border border-gray-300 px-3 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary-600'

/** Coach record: the fee line, "Give a discount" while it's open, "Record a refund" once paid. Admins, not while viewing as someone. */
export function CoachFeeStaff({ fee, readOnly }: { fee: StaffFee; readOnly: boolean }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [kind, setKind] = useState<DiscountKindValue>('PERCENT')
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('SCHOLARSHIP')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  async function give() {
    setBusy(true); setErr(null)
    const value = kind === 'FULL' ? 0 : kind === 'PERCENT' ? Math.round(Number(amount)) : Math.round(Number(amount) * 100)
    try {
      const r = await giveCoachDiscount({ prospectId: fee.prospectId, kind, value: Number.isFinite(value) ? value : 0, reason, note })
      if ('error' in r) setErr(r.error); else { setDone(r.message); setOpen(false); router.refresh() }
    } catch { setErr('Something went wrong. Please try again.') }
    setBusy(false)
  }

  return (
    <section aria-labelledby="fee-staff-title" className="rounded-xl border border-gray-200 bg-white p-5 space-y-3">
      <h2 id="fee-staff-title" className="font-bold text-gray-900">Coach fee</h2>
      <p className="text-sm text-gray-800">{fee.line}</p>
      {fee.refundRule && <p className="text-sm text-gray-700">{fee.refundRule}</p>}
      {fee.refundReason && <p className="text-xs text-gray-600">Refund reason: {fee.refundReason}</p>}
      <div role="status" aria-live="polite">{done && <p className="text-sm text-green-800">{done}</p>}</div>
      {!readOnly && fee.pending && !open && (
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => { setOpen(true); setDone(null) }} className="h-10 px-4 rounded-lg border border-gray-300 bg-white text-sm font-semibold text-gray-800">Give a discount</button>
          {fee.code && (
            <button type="button" disabled={busy} onClick={async () => {
              setBusy(true); setErr(null)
              const r = await removePaymentDiscount(fee.paymentId).catch(() => ({ error: 'Something went wrong. Please try again.' }))
              if ('error' in r) setErr(r.error); else { setDone(r.message); router.refresh() }
              setBusy(false)
            }} className="h-10 px-4 rounded-lg border border-gray-300 bg-white text-sm font-semibold text-gray-800 disabled:opacity-60">Remove code {fee.code}</button>
          )}
        </div>
      )}
      {open && (
        <div className="rounded-lg bg-gray-50 border border-gray-200 p-3 space-y-3">
          <p className="text-sm text-gray-700">{fee.firstName} won&apos;t need to type anything: the discount goes straight onto their fee. The whole fee means nothing to pay, and it&apos;s closed at once.</p>
          <div className="flex flex-wrap gap-2">
            <select aria-label="Kind of discount" value={kind} onChange={(e) => setKind(e.target.value as DiscountKindValue)} className={inputCls}>
              {DISCOUNT_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
            </select>
            {kind !== 'FULL' && <input aria-label={kind === 'PERCENT' ? 'Percent off' : 'Dollars off'} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={kind === 'PERCENT' ? '20' : '25'} className={`${inputCls} w-24`} />}
            {kind !== 'FULL' && <span className="self-center text-sm text-gray-700">{kind === 'PERCENT' ? '%' : 'dollars'}</span>}
            <select aria-label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls}>
              {DISCOUNT_REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
            </select>
          </div>
          <input aria-label="Note (staff only, optional)" placeholder="Note (staff only, optional)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} className={`${inputCls} w-full`} />
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={give} disabled={busy || (kind !== 'FULL' && !amount.trim())} className="h-10 px-4 rounded-lg bg-primary-700 hover:bg-primary-800 text-white text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-60">
              {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}{kind === 'FULL' ? 'Waive the fee' : 'Give the discount'}
            </button>
            <button type="button" onClick={() => setOpen(false)} disabled={busy} className="h-10 px-4 rounded-lg border border-gray-300 bg-white text-sm font-semibold text-gray-800">Cancel</button>
          </div>
        </div>
      )}
      {!readOnly && fee.refundable && <RefundButton r={{ paymentId: fee.paymentId, amount: fee.amount, coachFee: true }} onDone={(m) => { setDone(m) }} />}
      {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
    </section>
  )
}
