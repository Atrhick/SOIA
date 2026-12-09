'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { kit } from '@/components/ui/kit/styles'
import { cn } from '@/lib/utils'
import { createMyTask, type Option } from '@/lib/actions/tasks'

/** "Add a task": a task for yourself. Only the first box is needed. */
export function AddTaskForm({
  basePath,
  projects,
  programs,
  readOnly,
  canTime,
}: {
  basePath: string
  projects: { shared: Option[]; mine: Option[] }
  programs: Option[]
  readOnly: boolean
  /** Has the Time Clock (admins never do): only then mention the timer. */
  canTime: boolean
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [projectId, setProjectId] = useState('')
  const [programId, setProgramId] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [description, setDescription] = useState('')

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!title.trim()) return setError("Enter what the task is.")
    setError(null)
    startTransition(async () => {
      const result = await createMyTask({
        title,
        projectId: projectId || null,
        programId: programId || null,
        dueDate: dueDate || null,
        description: description || null,
      })
      if (result.error) return setError(result.error)
      router.push(basePath)
      router.refresh()
    })
  }

  return (
    <div className="mx-auto max-w-[640px] space-y-5">
      <div>
        <Link href={basePath} className={`-ml-2 inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-2 text-[15px] font-semibold text-primary-700 hover:underline ${kit.ring}`}>
          <ArrowLeft className="h-4 w-4" aria-hidden /> My tasks
        </Link>
        <h1 className="mt-1 text-2xl font-semibold text-gray-900">Add a task</h1>
        <p className="mt-1.5 text-[15px] text-gray-600">Something you want to keep track of. Only the first box is needed.</p>
      </div>

      {readOnly && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          You&apos;re viewing as this user, so adding tasks is turned off.
        </p>
      )}

      <form onSubmit={submit} className="space-y-4 rounded-xl border border-gray-200 bg-white p-5" noValidate>
        <div>
          <label htmlFor="task-title" className={kit.label}>
            What&apos;s the task?
          </label>
          <input
            id="task-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={200}
            required
            aria-invalid={error === "Enter what the task is." || undefined}
            className={kit.input}
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="min-w-0">
            <label htmlFor="task-project" className={kit.label}>
              Project (optional)
            </label>
            <select id="task-project" value={projectId} onChange={(e) => setProjectId(e.target.value)} className={kit.input}>
              <option value="">No project</option>
              {projects.shared.length > 0 && (
                <optgroup label="Shared projects">
                  {projects.shared.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </optgroup>
              )}
              {projects.mine.length > 0 && (
                <optgroup label="My projects">
                  {projects.mine.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>
          <div className="min-w-0">
            <label htmlFor="task-program" className={kit.label}>
              Program (optional)
            </label>
            <select id="task-program" value={programId} onChange={(e) => setProgramId(e.target.value)} className={kit.input}>
              <option value="">No program</option>
              {programs.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label htmlFor="task-due" className={kit.label}>
            Due date (optional)
          </label>
          <input id="task-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={cn(kit.input, 'sm:max-w-[240px]')} />
        </div>

        <div>
          <label htmlFor="task-note" className={kit.label}>
            Note (optional)
          </label>
          <textarea
            id="task-note"
            rows={4}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={5000}
            placeholder="Anything that will help you later, like a name, a link or a phone number"
            className={kit.textarea}
          />
        </div>

        {error && (
          <p role="alert" className="text-sm font-semibold text-red-700">
            {error}
          </p>
        )}

        <div className="flex flex-wrap gap-3">
          <button type="submit" disabled={pending || readOnly} className={kit.primary}>
            {pending ? 'Saving…' : 'Save task'}
          </button>
          <Link href={basePath} className={kit.secondary}>
            Cancel
          </Link>
        </div>
      </form>

      <p className="text-sm text-gray-600">It goes into &quot;To do&quot; on your list.{canTime ? ' You can start the timer on it from My tasks or the Time page.' : ''}</p>
    </div>
  )
}
