'use client'

/**
 * The host's card (coach or admin home, /coach/practice-nights): their practice nights, who's coming
 * (invited minus "can't make it"), and Done / Second try once the night has started (7 days to mark).
 */
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { NightTime } from './night-time'
import { isLink } from '@/lib/coach-path/practice-nights'
import { markPracticeResult } from '@/lib/actions/practice-nights'
import type { NightView } from '@/lib/coach-path/practice-nights-server'

const small = 'h-9 px-3 rounded-lg border border-gray-300 bg-white text-sm font-semibold text-gray-800 hover:bg-gray-50 inline-flex items-center gap-1.5 disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600'

export function HostNights({ nights, me, readOnly }: { nights: NightView[]; me: string; readOnly: boolean }) {
  if (nights.length === 0) return null
  return (
    <section aria-labelledby="host-nights-h" className="rounded-xl border border-gray-200 bg-white p-4 sm:p-5 min-w-0 space-y-4" data-host-nights>
      <h2 id="host-nights-h" className="text-lg font-semibold text-gray-900">Practice nights you&apos;re hosting</h2>
      {nights.map((n) => <HostNight key={n.id} n={n} me={me} readOnly={readOnly} />)}
    </section>
  )
}

function HostNight({ n, me, readOnly }: { n: NightView; me: string; readOnly: boolean }) {
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const coming = n.invites.filter((i) => !i.cantMakeIt)
  async function mark(id: string, result: 'DONE' | 'SECOND_TRY') {
    setBusy(id); setMsg(null)
    const r = await markPracticeResult(id, result)
    setBusy(null)
    setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error })
    if (r.ok) router.refresh()
  }
  return (
    <article className="space-y-2 border-t border-gray-100 pt-3 first:border-0 first:pt-0">
      <p className="font-semibold text-gray-900"><NightTime iso={n.startsAt} zone={n.timeZone} /></p>
      <p className="text-sm text-gray-700 break-words">{isLink(n.place) ? <a href={n.place} target="_blank" rel="noreferrer" className="font-semibold text-primary-700 underline">Meeting link</a> : n.place} · {n.minutes} minutes</p>
      {coming.length === 0 ? <p className="text-sm text-gray-600">Nobody added yet.</p> : (
        <ul className="divide-y divide-gray-100">
          {coming.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="min-w-0 text-sm text-gray-900">{i.name}{i.result && <span className={`ml-2 rounded-full px-2 py-0.5 text-xs font-semibold ${i.result === 'DONE' ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-800'}`}>{i.result === 'DONE' ? 'Done' : 'Second try'}</span>}</span>
              {!readOnly && !i.result && n.started && i.coachUserId !== me && (
                <span className="flex gap-2">
                  <button type="button" className={small} disabled={!!busy} onClick={() => mark(i.id, 'DONE')}>{busy === i.id && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}Done</button>
                  <button type="button" className={small} disabled={!!busy} onClick={() => mark(i.id, 'SECOND_TRY')}>Second try</button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {!n.started && coming.length > 0 && <p className="text-xs text-gray-600">You can mark each coach Done or Second try once the night starts.</p>}
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-sm ${msg.ok ? 'text-green-700' : 'text-red-700'}`}>{msg.text}</p>}
    </article>
  )
}
