/** Release C: the "Ambassador journey" counts card (numbers only, no names). */
import Link from 'next/link'
import { PERIODS, journeyCounts, type Period } from '@/lib/ambassador-checklist/counts'

export async function JourneyCountsCard({ period, hrefFor }: { period: Period; hrefFor: (p: Period) => string }) {
  const { rows, adminMade, covers } = await journeyCounts(period)
  return (
    <section aria-labelledby="journey-counts" className="rounded-xl border border-gray-200 bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="journey-counts" className="text-lg font-semibold text-gray-900">Ambassador journey</h2>
        <nav aria-label="Period" className="flex flex-wrap gap-1.5">
          {PERIODS.map((p) => (
            <Link key={p.key} href={hrefFor(p.key)} aria-current={p.key === period ? 'page' : undefined}
              className={`inline-flex h-9 items-center rounded-full border px-3.5 text-sm font-semibold ${p.key === period ? 'border-primary-700 bg-primary-700 text-white' : 'border-gray-300 bg-white text-gray-700 hover:border-gray-400'}`}>
              {p.label}
            </Link>
          ))}
        </nav>
      </div>
      <p className="mt-2 text-sm text-gray-600">{covers}</p>
      <ol className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {rows.map((r) => (
          <li key={r.key} className="min-w-0 rounded-lg border border-gray-100 bg-gray-50 px-3 py-2">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-sm text-gray-700">{r.label}</span>
              <span className="text-lg font-bold text-gray-900">{r.value === null ? 'Not recorded' : r.value}</span>
            </div>
            {r.note && <p className="text-xs text-gray-500">{r.note}</p>}
          </li>
        ))}
      </ol>
      <p className="mt-3 text-sm text-gray-700">
        Accounts made by an admin (no form) in this period: <strong>{adminMade.total}</strong>
        {adminMade.total > 0 && <> · talked to their coach {adminMade.steps.COACH_TALK} · first meeting {adminMade.steps.FIRST_MEETING} · first lesson {adminMade.steps.FIRST_LESSON}</>}
      </p>
    </section>
  )
}
