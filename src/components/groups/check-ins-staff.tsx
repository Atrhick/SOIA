import { ANSWER_LABEL, type CheckInAnswer } from '@/lib/groups/check-in'
import type { CheckInRow } from '@/lib/groups/check-in-server'

/** Coach record: the last check-ins for this coach's groups. Staff only; the coach never sees the second adult's. */
export function CheckInsStaff({ rows }: { rows: CheckInRow[] }) {
  return (
    <section className="min-w-0 rounded-xl border border-gray-200 bg-white p-5" aria-labelledby="ci-staff-h">
      <h3 id="ci-staff-h" className="font-semibold text-gray-900">Last check-ins after meetings</h3>
      <ul className="mt-2 divide-y divide-gray-100">
        {rows.map((x) => (
          <li key={x.id} className="break-words py-2 text-sm text-gray-800">
            {x.groupName} · {x.when} · <span className="font-medium">{x.asRole === 'SECOND_ADULT' ? `${x.adultName} (second adult)` : x.adultName}</span>: {ANSWER_LABEL[x.answer as CheckInAnswer] ?? x.answer}
            {x.secondAdultThere === false ? ' · second adult not there' : x.secondAdultThere === true ? ' · second adult there' : ''}
            {x.answer === 'NEED_HELP' ? (x.handledAt ? ' · handled' : ' · not handled yet') : ''}
          </li>
        ))}
      </ul>
    </section>
  )
}
