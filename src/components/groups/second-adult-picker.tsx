'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { setGroupSecondAdult } from '@/lib/actions/ambassador-groups'
import type { SecondAdultOption } from '@/app/(dashboard)/coach/groups/group-form'

/** Admins only: choose or change the group's second adult. */
export function SecondAdultPicker({ groupId, current, options }: { groupId: string; current: string | null; options: SecondAdultOption[] }) {
  const router = useRouter()
  const [value, setValue] = useState(current ?? '')
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [saving, setSaving] = useState(false)

  async function save() {
    setError(null); setSaved(false); setSaving(true)
    try {
      const r = await setGroupSecondAdult(groupId, value || null)
      if ('error' in r) setError(r.error)
      else { setSaved(true); router.refresh() }
    } catch {
      setError('Something went wrong. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-2">
      <label htmlFor={`sa-pick-${groupId}`} className="block text-sm font-medium text-gray-700">Change the second adult</label>
      <div className="flex flex-wrap gap-2">
        <select id={`sa-pick-${groupId}`} value={value} onChange={(e) => { setValue(e.target.value); setSaved(false) }} className="min-w-0 flex-1 rounded-lg border border-gray-300 bg-white px-3 py-2 text-base">
          <option value="">No second adult</option>
          {(['COACH', 'ADMIN'] as const).map((k) => {
            const list = options.filter((p) => p.kind === k)
            return list.length ? (
              <optgroup key={k} label={k === 'COACH' ? 'Ready coaches' : 'Admin team'}>
                {list.map((p) => <option key={p.userId} value={p.userId}>{p.name}</option>)}
              </optgroup>
            ) : null
          })}
        </select>
        <button type="button" onClick={save} disabled={saving || value === (current ?? '')} className="min-h-[44px] rounded-lg bg-primary-700 px-4 font-semibold text-white disabled:opacity-60">
          {saving ? 'Saving...' : 'Save'}
        </button>
      </div>
      <p className="text-sm text-gray-600">The old second adult leaves the chat and future meetings; the new one joins.</p>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {saved && <p className="text-sm text-green-700">Saved.</p>}
    </div>
  )
}
