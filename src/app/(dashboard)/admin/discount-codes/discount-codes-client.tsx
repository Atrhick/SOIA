'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Download, Loader2, Plus } from 'lucide-react'
import { createDiscountCode, deleteDiscountCode, setDiscountCodeActive, updateDiscountCode } from '@/lib/actions/discount-codes'
import { DISCOUNT_KINDS, DISCOUNT_REASONS, discountFor, dollars, priceAfter, type DiscountKindValue } from '@/lib/discounts/core'

export interface RoleOption { value: string; label: string; priceCents: number; coach: boolean }
export interface CodeRow {
  id: string; code: string; kind: DiscountKindValue; value: number; words: string; reason: string; reasonLabel: string; note: string | null
  roles: string[]; roleNames: string; endsAt: string | null; endsOn: string; maxUses: number; active: boolean; ended: boolean
  usesCounted: number; usedCount: number; givenTo: string | null; givenCents: number; collectedCents: number; deletable: boolean
  uses: { prospectId: string; name: string; on: string; off: string; paid: string; refunded: boolean }[]
}

const inputCls = 'w-full h-10 rounded-lg border border-gray-300 px-3 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary-600'
const in90 = () => new Date(Date.now() + 90 * 86400_000).toISOString().slice(0, 10)

interface FormState { code: string; kind: DiscountKindValue; amount: string; reason: string; note: string; roles: string[]; endsAt: string; maxUses: string; active: boolean }

function toInput(f: FormState) {
  // Percent: whole number; amount: dollars typed, cents stored.
  const value = f.kind === 'FULL' ? 0 : f.kind === 'PERCENT' ? Math.round(Number(f.amount)) : Math.round(Number(f.amount) * 100)
  return { code: f.code, kind: f.kind, value: Number.isFinite(value) ? value : 0, reason: f.reason, note: f.note, roles: f.roles, endsAt: f.endsAt || null, maxUses: Math.round(Number(f.maxUses)) || 0, active: f.active }
}

export function DiscountCodesClient({ rows, roles, totals, csv }: { rows: CodeRow[]; roles: RoleOption[]; totals: { reason: string; uses: number; given: string; collected: string }[]; csv: string }) {
  const [making, setMaking] = useState(false)
  const [done, setDone] = useState<string | null>(null)
  const coachDefault = roles.filter((r) => r.coach).map((r) => r.value)

  function download() {
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url; a.download = `discount-codes-${new Date().toISOString().slice(0, 10)}.csv`; a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-6">
      <div role="status" aria-live="polite">{done && <p className="text-sm text-green-800 bg-green-50 border border-green-200 rounded-lg px-3 py-2 break-words">{done}</p>}</div>
      <div className="flex flex-wrap gap-3">
        {!making && <button type="button" onClick={() => { setMaking(true); setDone(null) }} className="h-10 px-4 rounded-lg bg-primary-700 hover:bg-primary-800 text-white text-sm font-semibold inline-flex items-center gap-2"><Plus className="h-4 w-4" aria-hidden />Make a code</button>}
        <button type="button" onClick={download} disabled={!rows.length} className="h-10 px-4 rounded-lg border border-gray-300 bg-white text-sm font-semibold text-gray-800 inline-flex items-center gap-2 disabled:opacity-60"><Download className="h-4 w-4" aria-hidden />Download CSV</button>
      </div>

      {making && (
        <CodeForm roles={roles} title="Make a code" submitLabel="Save code"
          initial={{ code: '', kind: 'PERCENT', amount: '', reason: 'SCHOLARSHIP', note: '', roles: coachDefault.length ? coachDefault : roles.slice(0, 1).map((r) => r.value), endsAt: in90(), maxUses: '1', active: true }}
          showCode onCancel={() => setMaking(false)}
          onSave={async (f) => { const r = await createDiscountCode(toInput(f)); if ('error' in r) return r.error; setDone(r.message); setMaking(false); return null }} />
      )}

      {totals.length > 0 && (
        <section aria-labelledby="totals-title" className="bg-white border border-gray-200 rounded-xl p-5">
          <h2 id="totals-title" className="font-bold text-gray-900">Totals by reason</h2>
          <div className="relative mt-3 overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-gray-600"><th className="py-1 pr-4 font-semibold">Reason</th><th className="py-1 pr-4 font-semibold">Uses</th><th className="py-1 pr-4 font-semibold">Taken off</th><th className="py-1 font-semibold">Paid</th></tr></thead>
              <tbody>{totals.map((t) => <tr key={t.reason} className="border-t border-gray-100"><td className="py-1.5 pr-4">{t.reason}</td><td className="py-1.5 pr-4">{t.uses}</td><td className="py-1.5 pr-4">{t.given}</td><td className="py-1.5">{t.collected}</td></tr>)}</tbody>
            </table>
          </div>
        </section>
      )}

      <section aria-labelledby="codes-title" className="bg-white border border-gray-200 rounded-xl p-5">
        <h2 id="codes-title" className="font-bold text-gray-900">Codes ({rows.length})</h2>
        {rows.length === 0 ? <p className="text-sm text-gray-600 mt-2">No codes yet.</p> : (
          <ul className="mt-3 divide-y divide-gray-100">{rows.map((r) => <CodeItem key={r.id} r={r} roles={roles} onDone={setDone} />)}</ul>
        )}
      </section>
    </div>
  )
}

function CodeItem({ r, roles, onDone }: { r: CodeRow; roles: RoleOption[]; onDone: (m: string) => void }) {
  const router = useRouter()
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const state = !r.active ? 'Off' : r.ended ? 'Ended' : r.usesCounted >= r.maxUses ? 'Used up' : 'On'
  const badge = state === 'On' ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-700'

  async function run(fn: () => Promise<{ success: true; message: string } | { error: string }>) {
    setBusy(true); setErr(null)
    try { const res = await fn(); if ('error' in res) setErr(res.error); else { onDone(res.message); router.refresh() } } catch { setErr('Something went wrong. Please try again.') }
    setBusy(false)
  }

  return (
    <li className="py-4 space-y-2">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-mono font-semibold text-gray-900 break-all">{r.code}</p>
          <p className="text-sm text-gray-700">{r.words} · {r.reasonLabel} · {r.roleNames}</p>
          <p className="text-xs text-gray-600">
            {r.usedCount} of {r.maxUses} used{r.usesCounted > r.usedCount ? ` (${r.usesCounted - r.usedCount} held in a checkout)` : ''}{r.endsOn ? ` · Ends ${r.endsOn}` : ' · No end date'}
            {r.givenTo ? ` · Given to ${r.givenTo}` : ''}{r.usedCount ? ` · Taken off ${dollars(r.givenCents)}, paid ${dollars(r.collectedCents)}` : ''}
          </p>
          {r.note && <p className="text-xs text-gray-600 break-words">Note: {r.note}</p>}
        </div>
        <span className={`text-xs font-semibold rounded-full px-2.5 py-1 ${badge}`}>{state}</span>
      </div>
      {r.uses.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-primary-700 font-semibold">Who used it ({r.uses.length})</summary>
          <ul className="mt-2 space-y-1">{r.uses.map((u, i) => <li key={i} className="text-gray-700"><Link className="hover:underline" href={`/admin/prospects/${u.prospectId}`}>{u.name}</Link> · {u.on} · {u.off} off · paid {u.paid}{u.refunded ? ' · refunded' : ''}</li>)}</ul>
        </details>
      )}
      {!editing && (
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => run(() => setDiscountCodeActive(r.id, !r.active))} className="h-9 px-3 rounded-lg border border-gray-300 bg-white text-sm font-semibold text-gray-800 disabled:opacity-60">{r.active ? 'Turn off' : 'Turn on'}</button>
          {!r.givenTo && <button type="button" disabled={busy} onClick={() => setEditing(true)} className="h-9 px-3 rounded-lg border border-gray-300 bg-white text-sm font-semibold text-gray-800">Change</button>}
          {r.deletable && !confirmDelete && <button type="button" disabled={busy} onClick={() => setConfirmDelete(true)} className="h-9 px-3 rounded-lg border border-red-300 bg-white text-sm font-semibold text-red-700">Delete</button>}
          {confirmDelete && (
            <>
              <button type="button" disabled={busy} onClick={() => run(() => deleteDiscountCode(r.id))} className="h-9 px-3 rounded-lg bg-red-700 text-white text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-60">{busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}Yes, delete {r.code}</button>
              <button type="button" onClick={() => setConfirmDelete(false)} className="h-9 px-3 rounded-lg border border-gray-300 bg-white text-sm font-semibold text-gray-800">Keep it</button>
            </>
          )}
        </div>
      )}
      {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
      {editing && (
        <CodeForm roles={roles} title={`Change ${r.code}`} submitLabel="Save changes" lockTerms={r.usedCount > 0 || r.usesCounted > 0}
          initial={{ code: r.code, kind: r.kind, amount: r.kind === 'AMOUNT' ? String(r.value / 100) : r.kind === 'PERCENT' ? String(r.value) : '', reason: r.reason, note: r.note ?? '', roles: r.roles, endsAt: r.endsAt ? r.endsAt.slice(0, 10) : '', maxUses: String(r.maxUses), active: r.active }}
          onCancel={() => setEditing(false)}
          onSave={async (f) => { const res = await updateDiscountCode(r.id, toInput(f)); if ('error' in res) return res.error; onDone(res.message); setEditing(false); router.refresh(); return null }} />
      )}
    </li>
  )
}

function CodeForm({ roles, title, submitLabel, initial, onSave, onCancel, showCode, lockTerms }: {
  roles: RoleOption[]; title: string; submitLabel: string; initial: FormState; onSave: (f: FormState) => Promise<string | null>; onCancel: () => void; showCode?: boolean; lockTerms?: boolean
}) {
  const router = useRouter()
  const [f, setF] = useState<FormState>(initial)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => { setF((x) => ({ ...x, [k]: v })); setErr(null) }
  const id = useMemo(() => Math.random().toString(36).slice(2, 8), [])

  // What a person would pay, for each role the code is for.
  const preview = roles.filter((r) => f.roles.includes(r.value)).map((r) => {
    const v = toInput(f)
    const p = priceAfter(r.priceCents, discountFor(f.kind, v.value, r.priceCents))
    return `${r.label}: ${dollars(r.priceCents)} becomes ${dollars(p.dueCents)}${p.coveredRestCents ? ` (the last ${dollars(p.coveredRestCents)} is under the $2.99 card minimum, so it's covered too)` : ''}`
  })

  return (
    <form onSubmit={async (e) => { e.preventDefault(); setBusy(true); const m = await onSave(f).catch(() => 'Something went wrong. Please try again.'); if (m) setErr(m); else router.refresh(); setBusy(false) }}
      className="rounded-xl border border-gray-200 bg-gray-50 p-4 space-y-4" noValidate>
      <h3 className="font-bold text-gray-900">{title}</h3>
      {lockTerms && <p className="text-sm text-gray-700">This code has been used, so only its end date, number of uses, note and on/off can change.</p>}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {showCode && (
          <div>
            <label htmlFor={`code-${id}`} className="block text-sm font-semibold text-gray-700 mb-1">Code (optional)</label>
            <input id={`code-${id}`} value={f.code} onChange={(e) => set('code', e.target.value)} maxLength={40} className={`${inputCls} font-mono uppercase`} autoComplete="off" />
            <p className="text-xs text-gray-600 mt-1">Leave empty and the app makes one that&apos;s hard to guess.</p>
          </div>
        )}
        <fieldset disabled={lockTerms}>
          <legend className="block text-sm font-semibold text-gray-700 mb-1">Discount</legend>
          <div className="flex flex-wrap gap-2">
            <select aria-label="Kind of discount" value={f.kind} onChange={(e) => set('kind', e.target.value as DiscountKindValue)} className={`${inputCls} w-auto`}>
              {DISCOUNT_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
            </select>
            {f.kind !== 'FULL' && (
              <input aria-label={f.kind === 'PERCENT' ? 'Percent off' : 'Dollars off'} inputMode="decimal" value={f.amount} onChange={(e) => set('amount', e.target.value)} placeholder={f.kind === 'PERCENT' ? '20' : '25'} className={`${inputCls} w-28`} />
            )}
            <span className="self-center text-sm text-gray-700">{f.kind === 'PERCENT' ? '%' : f.kind === 'AMOUNT' ? 'dollars' : ''}</span>
          </div>
        </fieldset>
        <div>
          <label htmlFor={`reason-${id}`} className="block text-sm font-semibold text-gray-700 mb-1">Reason</label>
          <select id={`reason-${id}`} value={f.reason} disabled={lockTerms} onChange={(e) => set('reason', e.target.value)} className={inputCls}>
            {DISCOUNT_REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={`ends-${id}`} className="block text-sm font-semibold text-gray-700 mb-1">Ends (optional)</label>
          <input id={`ends-${id}`} type="date" value={f.endsAt} onChange={(e) => set('endsAt', e.target.value)} className={inputCls} />
        </div>
        <div>
          <label htmlFor={`max-${id}`} className="block text-sm font-semibold text-gray-700 mb-1">How many people can use it</label>
          <input id={`max-${id}`} inputMode="numeric" value={f.maxUses} onChange={(e) => set('maxUses', e.target.value)} className={inputCls} />
        </div>
        <div>
          <label htmlFor={`note-${id}`} className="block text-sm font-semibold text-gray-700 mb-1">Note (staff only, optional)</label>
          <input id={`note-${id}`} value={f.note} onChange={(e) => set('note', e.target.value)} maxLength={1000} className={inputCls} />
        </div>
      </div>
      <fieldset disabled={lockTerms}>
        <legend className="block text-sm font-semibold text-gray-700 mb-1">Works for</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {roles.map((r) => (
            <label key={r.value} className="inline-flex items-center gap-2 text-sm text-gray-800">
              <input type="checkbox" checked={f.roles.includes(r.value)} onChange={(e) => set('roles', e.target.checked ? [...f.roles, r.value] : f.roles.filter((x) => x !== r.value))} className="h-4 w-4" />
              {r.label} ({dollars(r.priceCents)})
            </label>
          ))}
        </div>
        {roles.length === 0 && <p className="text-sm text-gray-600">No role has a one-time fee right now.</p>}
      </fieldset>
      {preview.length > 0 && (
        <div className="rounded-lg bg-white border border-gray-200 p-3">
          <p className="text-sm font-semibold text-gray-900">What a person would pay</p>
          <ul className="mt-1 text-sm text-gray-700 space-y-0.5">{preview.map((p) => <li key={p}>{p}</li>)}</ul>
        </div>
      )}
      {!showCode && (
        <label className="inline-flex items-center gap-2 text-sm text-gray-800"><input type="checkbox" checked={f.active} onChange={(e) => set('active', e.target.checked)} className="h-4 w-4" />On</label>
      )}
      {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className="h-10 px-4 rounded-lg bg-primary-700 hover:bg-primary-800 text-white text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-60">{busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}{submitLabel}</button>
        <button type="button" onClick={onCancel} disabled={busy} className="h-10 px-4 rounded-lg border border-gray-300 bg-white text-sm font-semibold text-gray-800">Cancel</button>
      </div>
    </form>
  )
}
