import { SecondAdultPicker } from './second-adult-picker'
import type { SecondAdultOption } from '@/app/(dashboard)/coach/groups/group-form'

export interface StaffGroupRow {
  id: string
  name: string
  isActive: boolean
  members: number
  under18: boolean
  secondAdultUserId: string | null
  secondAdultName: string | null
  /** Set when the second adult no longer covers the group (login off, check not clear). */
  gap: string | null
  options: SecondAdultOption[]
}

/** Coach record: this coach's weekly groups and each group's second adult (admins change it here). */
export function CoachGroupsStaff({ groups, readOnly }: { groups: StaffGroupRow[]; readOnly: boolean }) {
  return (
    <section id="groups" aria-labelledby="groups-h" className="scroll-mt-24 space-y-3 rounded-xl border border-gray-200 bg-white p-4">
      <h2 id="groups-h" className="text-lg font-semibold text-gray-900">Weekly groups</h2>
      <ul className="divide-y divide-gray-100">
        {groups.map((g) => (
          <li key={g.id} className="space-y-2 py-3">
            <p className="min-w-0 break-words">
              <span className="font-semibold text-gray-900">{g.name}</span>
              <span className="text-sm text-gray-700">
                {' '}· {g.members} member{g.members === 1 ? '' : 's'}{g.under18 ? ' · has an under-18' : ''}{g.isActive ? '' : ' · archived'}
              </span>
            </p>
            <p className={`text-sm ${(!g.secondAdultName || g.gap) && g.under18 && g.isActive ? 'font-semibold text-amber-800' : 'text-gray-700'}`}>
              Second adult: {g.secondAdultName ?? 'none yet'}{g.gap ? ` (${g.gap})` : ''}
            </p>
            {!readOnly && g.isActive && <SecondAdultPicker groupId={g.id} current={g.secondAdultUserId} options={g.options} />}
          </li>
        ))}
      </ul>
    </section>
  )
}
