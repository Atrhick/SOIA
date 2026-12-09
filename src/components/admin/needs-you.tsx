import Link from 'next/link'
import { ChevronRight, CheckCircle2 } from 'lucide-react'
import type { NeedsYouRow } from '@/lib/admin-home/needs-you'

/** Admin home: what is waiting on the admin team, one link per row (rows with 0 are left out). */
export function NeedsYou({ rows }: { rows: NeedsYouRow[] }) {
  return (
    <section aria-labelledby="needs-you-title" className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm sm:p-5">
      <h2 id="needs-you-title" className="text-lg font-bold text-gray-900">Needs you</h2>
      {rows.length === 0 ? (
        <p className="mt-2 flex items-center gap-2 text-base text-gray-700">
          <CheckCircle2 className="h-5 w-5 shrink-0 text-green-600" aria-hidden />
          All clear: nothing is waiting on the team.
        </p>
      ) : (
        <ul className="mt-2 divide-y divide-gray-100">
          {rows.map((r) => (
            <li key={r.key}>
              <Link
                href={r.href}
                className="flex min-h-[44px] items-center gap-3 rounded-lg px-1 py-2 text-base text-gray-900 hover:bg-gray-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
              >
                <span
                  className="inline-flex h-7 min-w-[1.75rem] shrink-0 items-center justify-center rounded-full bg-amber-100 px-2 text-sm font-bold text-amber-900"
                  aria-hidden
                >
                  {r.count}
                </span>
                <span className="min-w-0 flex-1 break-words">
                  {/* The badge repeats the number visually; the text carries the full line for screen readers. */}
                  <span className="sr-only">{r.text}</span>
                  <span aria-hidden>{r.label}</span>
                </span>
                <ChevronRight className="h-5 w-5 shrink-0 text-gray-400" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
