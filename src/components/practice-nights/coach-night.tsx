'use client'

/** Box 3 on the coach path: the coach's practice night, with its host, place, calendar and "I can't make it". */
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { CalendarPlus, Loader2 } from 'lucide-react'
import { NightTime } from './night-time'
import { isLink } from '@/lib/coach-path/practice-nights'
import { cantMakePracticeNight } from '@/lib/actions/practice-nights'

export interface CoachNight { nightId: string; startsAt: string; place: string; hostName: string; calendarUrl: string; zone: string }

export function CoachNightLine({ night, readOnly }: { night: CoachNight; readOnly: boolean }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  async function cant() {
    if (!window.confirm("Can't make this night? We'll invite you to another one.")) return
    setBusy(true)
    const r = await cantMakePracticeNight(night.nightId)
    setBusy(false)
    setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error })
    if (r.ok) router.refresh()
  }
  return (
    <div className="mt-3 space-y-2 rounded-lg border border-primary-200 bg-primary-50 p-3 text-sm" data-practice-night>
      <p className="font-semibold text-gray-900"><NightTime iso={night.startsAt} zone={night.zone} /></p>
      <p className="text-gray-700 break-words">With {night.hostName} · {isLink(night.place) ? <a href={night.place} target="_blank" rel="noreferrer" className="font-semibold text-primary-700 underline">Join link</a> : night.place}</p>
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        <a href={night.calendarUrl} className="inline-flex items-center gap-1 font-semibold text-primary-700 underline"><CalendarPlus className="h-4 w-4" aria-hidden />Add to calendar</a>
        {!readOnly && <button type="button" onClick={cant} disabled={busy} className="inline-flex items-center gap-1 font-semibold text-gray-700 underline disabled:opacity-60">{busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}I can&apos;t make it</button>}
      </div>
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'text-green-700' : 'text-red-700'}>{msg.text}</p>}
    </div>
  )
}
