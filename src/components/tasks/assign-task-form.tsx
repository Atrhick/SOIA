'use client'

import { useEffect, useId, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Search, X } from 'lucide-react'
import { kit } from '@/components/ui/kit/styles'
import { cn } from '@/lib/utils'
import { assignTask, searchAssignees, type AssigneeOption, type Option } from '@/lib/actions/tasks'

/**
 * "Assign a task": who, what, project, optional program, due date and a note. Admins search every
 * coach and ambassador; a coach passes `team` (their own ambassadors) and picks from that list.
 */
export function AssignTaskForm({
  projects,
  programs,
  initialPerson,
  readOnly,
  team,
  onAssigned,
}: {
  projects: Option[]
  programs: Option[]
  initialPerson: AssigneeOption | null
  readOnly: boolean
  team?: AssigneeOption[]
  onAssigned?: (message: string) => void
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [person, setPerson] = useState<AssigneeOption | null>(initialPerson)
  const [title, setTitle] = useState('')
  const [projectId, setProjectId] = useState('')
  const [programId, setProgramId] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [description, setDescription] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    setDone(null)
    if (!person) return setError('Pick who the task is for.')
    if (!title.trim()) return setError('Enter what the task is.')
    setError(null)
    startTransition(async () => {
      const result = await assignTask({
        assigneeId: person.id,
        title,
        projectId: projectId || null,
        programId: programId || null,
        dueDate: dueDate || null,
        description: description || null,
      })
      if (result.error) return setError(result.error)
      const message = `Assigned to ${person.name}. They'll see it in My tasks and get a notice.`
      setDone(message)
      onAssigned?.(message)
      setTitle('')
      setDescription('')
      setDueDate('')
      router.refresh()
    })
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      {team ? (
        <div>
          <label htmlFor="assign-who" className={kit.label}>
            Who
          </label>
          <select
            id="assign-who"
            value={person?.id ?? ''}
            disabled={readOnly}
            onChange={(e) => setPerson(team.find((p) => p.id === e.target.value) ?? null)}
            className={kit.input}
            aria-describedby="assign-who-hint"
          >
            <option value="">Pick one of your ambassadors</option>
            {team.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <p id="assign-who-hint" className={kit.hint}>
            {team.length ? 'Only your own ambassadors are listed.' : 'You have no ambassadors with an active account yet.'}
          </p>
        </div>
      ) : (
        <PersonPicker value={person} onChange={setPerson} disabled={readOnly} />
      )}

      <div>
        <label htmlFor="assign-title" className={kit.label}>
          Task
        </label>
        <input id="assign-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} className={kit.input} />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="min-w-0">
          <label htmlFor="assign-project" className={kit.label}>
            Project
          </label>
          <select id="assign-project" value={projectId} onChange={(e) => setProjectId(e.target.value)} className={kit.input}>
            <option value="">No project</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <div className="min-w-0">
          <label htmlFor="assign-due" className={kit.label}>
            Due date
          </label>
          <input id="assign-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={kit.input} />
        </div>
      </div>

      <div>
        <label htmlFor="assign-program" className={kit.label}>
          Program (optional)
        </label>
        <select id="assign-program" value={programId} onChange={(e) => setProgramId(e.target.value)} className={kit.input}>
          <option value="">No program</option>
          {programs.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="assign-note" className={kit.label}>
          Note (optional)
        </label>
        <textarea
          id="assign-note"
          rows={3}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          maxLength={5000}
          placeholder="Anything that will help them, like a name, a link or a phone number"
          className={kit.textarea}
        />
      </div>

      {error && (
        <p role="alert" className="text-sm font-semibold text-red-700">
          {error}
        </p>
      )}
      <p role="status" className="text-sm font-semibold text-green-800">
        {done}
      </p>

      <button type="submit" disabled={pending || readOnly} className={kit.primaryBlock}>
        {pending ? 'Assigning…' : 'Assign and let them know'}
      </button>
      {readOnly && <p className="text-sm text-gray-600">Turned off while you&apos;re viewing as someone else.</p>}
    </form>
  )
}

/** A searchable combobox of coaches and ambassadors (ARIA 1.2 combobox + listbox). Admin only. */
export function PersonPicker({
  value,
  onChange,
  disabled,
  label = 'Who',
}: {
  value: AssigneeOption | null
  onChange: (p: AssigneeOption | null) => void
  disabled: boolean
  label?: string
}) {
  const id = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<AssigneeOption[]>([])
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [searching, setSearching] = useState(false)

  useEffect(() => {
    if (value || !open) return
    let cancelled = false
    setSearching(true)
    const timer = setTimeout(async () => {
      const r = await searchAssignees(query)
      if (cancelled) return
      setResults(r.people)
      setActive(r.people.length ? 0 : -1)
      setSearching(false)
    }, 250)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [query, open, value])

  const pick = (p: AssigneeOption) => {
    onChange(p)
    setOpen(false)
    setQuery('')
  }

  if (value) {
    return (
      <div>
        <span id={`${id}-label`} className={kit.label}>
          {label}
        </span>
        <div aria-labelledby={`${id}-label`} className="flex min-h-12 flex-wrap items-center justify-between gap-2 rounded-xl border border-gray-300 bg-gray-50 py-1.5 pl-3.5 pr-1.5">
          <span className="min-w-0">
            <span className="block break-words text-base font-semibold text-gray-900">{value.name}</span>
            <span className="block break-all text-sm text-gray-600">
              {value.email ? `${value.roleLabel} · ${value.email}` : value.roleLabel}
            </span>
          </span>
          {!disabled && (
            <button
              type="button"
              onClick={() => {
                onChange(null)
                setOpen(true)
                setTimeout(() => inputRef.current?.focus(), 0)
              }}
              className={kit.quiet}
            >
              <X className="h-4 w-4" aria-hidden /> Change<span className="sr-only"> who the task is for</span>
            </button>
          )}
        </div>
      </div>
    )
  }

  const expanded = open && (results.length > 0 || (!searching && query.trim().length > 0))
  return (
    <div className="relative">
      <label htmlFor={`${id}-input`} className={kit.label}>
        {label}
      </label>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-gray-600" aria-hidden />
        <input
          ref={inputRef}
          id={`${id}-input`}
          type="search"
          role="combobox"
          aria-expanded={expanded}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={expanded && active >= 0 ? `${id}-opt-${active}` : undefined}
          aria-describedby={`${id}-hint`}
          autoComplete="off"
          disabled={disabled}
          value={query}
          placeholder="Search by name"
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onChange={(e) => {
            setQuery(e.target.value)
            setOpen(true)
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              setOpen(true)
              const n = results.length
              if (n) setActive((i) => (e.key === 'ArrowDown' ? (i + 1) % n : i <= 0 ? n - 1 : i - 1))
            } else if (e.key === 'Enter') {
              e.preventDefault()
              if (expanded && active >= 0 && results[active]) pick(results[active])
            } else if (e.key === 'Escape') {
              setOpen(false)
            }
          }}
          className={cn(kit.input, 'pl-10')}
        />
      </div>
      <p id={`${id}-hint`} className={kit.hint}>
        Coaches and ambassadors with an active account.
      </p>
      {expanded && (
        <ul
          id={`${id}-list`}
          role="listbox"
          aria-label="Matching people"
          className="absolute left-0 right-0 z-20 mt-1 max-h-72 overflow-y-auto rounded-xl border border-gray-200 bg-white py-1 shadow-xl"
        >
          {results.length === 0 ? (
            <li role="option" aria-selected={false} aria-disabled="true" className="px-4 py-3 text-sm text-gray-600">
              Nobody matches &quot;{query.trim()}&quot;.
            </li>
          ) : (
            results.map((p, i) => (
              <li
                key={p.id}
                id={`${id}-opt-${i}`}
                role="option"
                aria-selected={i === active}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(p)}
                onMouseEnter={() => setActive(i)}
                className={cn('flex min-h-[48px] cursor-pointer flex-wrap items-center justify-between gap-x-3 px-4 py-2', i === active && 'bg-primary-50')}
              >
                <span className="min-w-0 break-words text-base font-semibold text-gray-900">{p.name}</span>
                <span className="text-sm text-gray-600">{p.roleLabel}</span>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  )
}
