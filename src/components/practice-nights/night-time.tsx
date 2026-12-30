'use client'

import { useEffect, useState } from 'react'
import { fmtNight } from '@/lib/coach-path/practice-nights'

/** A practice night time in the reader's own zone ("Thu, Jan 14, 7 pm CT"). First paint uses the night's zone. */
export function NightTime({ iso, zone }: { iso: string; zone: string }) {
  const [tz, setTz] = useState(zone)
  useEffect(() => {
    try { setTz(Intl.DateTimeFormat().resolvedOptions().timeZone || zone) } catch { /* keep the night's zone */ }
  }, [zone])
  return <time dateTime={iso} suppressHydrationWarning>{fmtNight(iso, tz)}</time>
}
