'use client'

import { useEffect, useMemo, useState } from 'react'
import { zoneOffset, zoneOptions } from '@/lib/get-involved/time-zones'

/**
 * A world time-zone picker grouped by region, each option showing its current GMT offset.
 * The offsets are added only after the page has loaded in the browser: the server and the
 * browser can disagree about an offset (their clocks and time-zone data differ, e.g. Casablanca),
 * and a mismatch between the two renders is a hydration error.
 */
export function TimeZoneSelect({ id, value, onChange, className }: { id: string; value: string; onChange: (tz: string) => void; className?: string }) {
  const [now, setNow] = useState<Date | null>(null)
  useEffect(() => setNow(new Date()), [])
  const groups = useMemo(
    () => zoneOptions(value).map((g) => ({ ...g, zones: g.zones.map((z) => ({ ...z, offset: now ? zoneOffset(z.id, now) : '' })) })),
    [value, now]
  )
  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={className}>
      {groups.map((g) => (
        <optgroup key={g.region} label={g.region}>
          {g.zones.map((z) => <option key={z.id} value={z.id}>{z.offset ? `(${z.offset}) ` : ''}{z.label}</option>)}
        </optgroup>
      ))}
    </select>
  )
}
