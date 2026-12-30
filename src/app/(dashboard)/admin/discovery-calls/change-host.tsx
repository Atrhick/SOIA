'use client'

/**
 * "Change host" on an upcoming booked call (admins only, Package B). Lists the hosts allowed for the person's age
 * with how each fits the time. Busy with another call or no meeting link: shown, can't be picked. Day off or
 * outside their times: pickable after "I've checked with them". Rules in src/lib/get-involved/change-host.ts.
 */
import { useId, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { changeCallHost, hostOptionsForCall, type HostChoice } from '@/lib/actions/discovery-admin'
import { FIT_LINE, canPickHost, needsCheck } from '@/lib/get-involved/change-host'
import { smallBtn } from './move-call'

const ring = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 focus-visible:ring-offset-2'

export function ChangeHost({ callId, name, minor }: { callId: string; name: string; minor: boolean }) {
  const router = useRouter()
  const id = useId()
  const [open, setOpen] = useState(false)
  const [rows, setRows] = useState<HostChoice[] | null>(null)
  const [current, setCurrent] = useState<string | null>(null)
  const [pick, setPick] = useState('')
  const [checked, setChecked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [ok, setOk] = useState<string | null>(null)

  async function toggle() {
    if (open) { setOpen(false); return }
    setOpen(true); setErr(null); setOk(null); setRows(null); setPick(''); setChecked(false)
    const r = await hostOptionsForCall(callId)
    if ('error' in r) setErr(r.error)
    else { setRows(r.options); setCurrent(r.currentHostId) }
  }

  const chosen = rows?.find((r) => r.userId === pick) ?? null
  const ready = !!chosen && canPickHost(chosen.fit, checked)

  async function save() {
    if (!chosen || !ready) return
    setBusy(true); setErr(null)
    const r = await changeCallHost(callId, { hostUserId: chosen.userId, checked, expectedHostId: current })
    setBusy(false)
    if ('error' in r) { setErr(r.error); return }
    setOk(`${chosen.name} is now hosting. We emailed ${name}${minor ? ', their parent' : ''} and both hosts.`)
    setOpen(false)
    router.refresh()
  }

  return (
    <div className="w-full sm:w-auto">
      <button type="button" className={smallBtn} aria-expanded={open} aria-controls={`${id}-panel`} onClick={toggle}>Change host<span className="sr-only"> for {name}&apos;s call</span></button>
      {open && (
        <div id={`${id}-panel`} className="mt-2 w-full rounded-lg border border-gray-200 bg-gray-50 p-3 space-y-3">
          {!rows && !err && <p className="text-sm text-gray-600 inline-flex items-center gap-1.5"><Loader2 className="h-4 w-4 animate-spin" aria-hidden />Finding hosts…</p>}
          {rows && rows.length === 0 && <p className="text-sm text-gray-700">No other host covers this age range. Add one on the Hosts tab.</p>}
          {rows && rows.length > 0 && (
            <fieldset className="space-y-1.5">
              <legend className="text-sm font-semibold text-gray-800 mb-1">Who should host?</legend>
              {rows.map((r) => {
                const off = r.fit === 'BUSY_CALL' || r.fit === 'NO_LINK'
                return (
                  <label key={r.userId} className={`flex items-start gap-2 rounded-lg border bg-white p-2.5 text-sm ${off ? 'border-gray-200 text-gray-500' : 'border-gray-300 text-gray-900 cursor-pointer'}`}>
                    <input type="radio" name={`${id}-host`} value={r.userId} disabled={off} checked={pick === r.userId} onChange={() => { setPick(r.userId); setChecked(false) }} className="mt-0.5 h-4 w-4" />
                    <span className="min-w-0"><span className="font-semibold break-words">{r.name}</span><span className={`block text-xs ${r.fit === 'FREE' ? 'text-green-700' : off ? 'text-gray-600' : 'text-amber-800'}`}>{FIT_LINE[r.fit]}</span></span>
                  </label>
                )
              })}
            </fieldset>
          )}
          {chosen && needsCheck(chosen.fit) && (
            <label className="flex items-start gap-2 text-sm text-gray-900">
              <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} className="mt-0.5 h-4 w-4" />
              <span>I&apos;ve checked with them. ({FIT_LINE[chosen.fit]})</span>
            </label>
          )}
          {rows && rows.length > 0 && (
            <>
              <p className="text-xs text-gray-600">Same time, the new host&apos;s meeting link. {name}{minor ? ', their parent' : ''} and both hosts get an email.</p>
              <button type="button" disabled={!ready || busy} onClick={save} className={`h-9 px-3 rounded-lg bg-primary-700 hover:bg-primary-800 text-white text-sm font-semibold inline-flex items-center gap-1.5 disabled:opacity-60 ${ring}`}>{busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}Change host and email them</button>
            </>
          )}
        </div>
      )}
      {err && <p role="alert" className="mt-1 text-sm text-red-700">{err}</p>}
      {ok && <p role="status" className="mt-1 text-sm text-green-700">{ok}</p>}
    </div>
  )
}
