import type { PersonRef } from '@/lib/event-plans/types'
import { NoBreak } from '@/components/ui/no-break'

/** Initials in a circle, the name, and an optional small note under it. Never shows an email or phone. */
export function PersonChip({ person, note }: { person: PersonRef; note?: string }) {
  const initials = (person.initials || person.name?.[0] || '?').slice(0, 2).toUpperCase()
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      <span
        aria-hidden="true"
        className="flex h-8 w-8 flex-none items-center justify-center rounded-full bg-primary-50 text-xs font-semibold text-primary-900"
      >
        {initials}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-sm text-gray-900">{person.name}</span>
        {note && <span className="truncate text-xs text-gray-600"><NoBreak>{note}</NoBreak></span>}
      </span>
    </span>
  )
}
