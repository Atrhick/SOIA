'use client'

import { useState, useTransition } from 'react'
import { setCoachReadyCourse } from '@/lib/actions/coach-path'

/** Admin > Coach path: choose which course is Coach Ready. Choosing never publishes it. */
export function CoachReadyCoursePicker({ current, courses, disabled }: { current: string | null; courses: { id: string; title: string; status: string; forCoaches: boolean }[]; disabled?: boolean }) {
  const [value, setValue] = useState(current ?? '')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [pending, start] = useTransition()
  return (
    <form
      className="mt-3 flex flex-wrap items-end gap-3"
      onSubmit={(e) => {
        e.preventDefault()
        start(async () => {
          const r = await setCoachReadyCourse(value || null)
          setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error })
        })
      }}
    >
      <label className="min-w-0 flex-1 text-sm text-gray-700">
        <span className="block font-medium">Coach Ready course</span>
        <select value={value} onChange={(e) => setValue(e.target.value)} disabled={disabled || pending} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2">
          <option value="">None chosen (coaches see &quot;Coming soon&quot;)</option>
          {courses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title} ({c.status === 'PUBLISHED' ? 'published' : 'draft'}{c.forCoaches ? '' : ', not open to coaches'})
            </option>
          ))}
        </select>
      </label>
      <button type="submit" disabled={disabled || pending || value === (current ?? '')} className="rounded-lg bg-primary-700 px-4 py-2 text-sm font-medium text-white hover:bg-primary-800 disabled:opacity-50">
        {pending ? 'Saving...' : 'Save'}
      </button>
      {msg && <p role="status" className={`w-full text-sm ${msg.ok ? 'text-green-700' : 'text-red-600'}`}>{msg.text}</p>}
    </form>
  )
}
