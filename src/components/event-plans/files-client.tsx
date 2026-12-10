'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { ExternalLink, FileText } from 'lucide-react'
import { kit } from '@/components/ui/kit/styles'
import { addPlanFile, deletePlanFile, type PlanFileDTO } from '@/lib/actions/event-plan-files'
import { cn } from '@/lib/utils'
import { PersonChip } from './person-chip'
import { fmtIsoDay } from './overview-format'
import { NoBreak } from '@/components/ui/no-break'

/**
 * The plan's Files tab: add a file by link (like the general Files area), open it, and remove it
 * (the person who added it, the event lead or an admin). Adults on the plan only.
 */
export function PlanFilesClient({
  planId,
  files,
  readOnly,
}: {
  planId: string
  files: PlanFileDTO[]
  /** Viewing as someone else: nothing can be changed. */
  readOnly: boolean
}) {
  const router = useRouter()
  const [adding, setAdding] = useState(false)
  const [title, setTitle] = useState('')
  const [url, setUrl] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [rowError, setRowError] = useState<{ id: string; text: string } | null>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [pending, start] = useTransition()

  const reset = () => {
    setTitle('')
    setUrl('')
    setNote('')
    setError(null)
    setAdding(false)
  }

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    start(async () => {
      const r = await addPlanFile({ planId, title, url, note: note || undefined })
      if (!r.ok) {
        setError(r.error)
        return
      }
      reset()
      router.refresh()
    })
  }

  const remove = (fileId: string) => {
    setRowError(null)
    start(async () => {
      const r = await deletePlanFile({ planId, fileId })
      if (!r.ok) {
        setRowError({ id: fileId, text: r.error })
        return
      }
      setConfirmId(null)
      router.refresh()
    })
  }

  return (
    <section aria-labelledby="plan-files-h" className={cn(kit.card, 'flex min-w-0 flex-col gap-4')}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="plan-files-h" className="text-lg font-semibold text-gray-900">
            Plan files
          </h2>
          <p className="mt-1 text-sm text-gray-600">
            Contracts, floor plans, quotes and anything else the team needs. Only the adults on this plan see these files.
          </p>
        </div>
        {!readOnly && !adding && (
          <button type="button" className={kit.primary} onClick={() => setAdding(true)}>
            Add a file
          </button>
        )}
      </div>

      {readOnly && (
        <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
          You are viewing as someone else, so you can open files but not add or remove them.
        </p>
      )}

      {adding && (
        <form onSubmit={submit} className="flex flex-col gap-4 rounded-xl border border-gray-200 bg-gray-50 p-4" noValidate>
          <div>
            <label htmlFor="plan-file-title" className={kit.label}>
              File name
            </label>
            <input
              id="plan-file-title"
              className={kit.input}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={200}
              required
              placeholder="Venue contract"
            />
          </div>
          <div>
            <label htmlFor="plan-file-url" className={kit.label}>
              Link to the file
            </label>
            <input
              id="plan-file-url"
              className={kit.input}
              type="url"
              inputMode="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              maxLength={2000}
              required
              placeholder="https://"
              aria-describedby="plan-file-url-hint"
            />
            <p id="plan-file-url-hint" className={kit.hint}>
              Paste a share link from Google Drive, Dropbox or OneDrive. Make sure the people on the plan can open it.
            </p>
          </div>
          <div>
            <label htmlFor="plan-file-note" className={kit.label}>
              Note <span className="font-normal text-gray-600">(optional)</span>
            </label>
            <input
              id="plan-file-note"
              className={kit.input}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={500}
              placeholder="Signed copy, version 2"
            />
          </div>
          {error && (
            <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
              <NoBreak>{error}</NoBreak>
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={kit.primary} disabled={pending || !title.trim() || !url.trim()}>
              {pending ? 'Adding…' : 'Add file'}
            </button>
            <button type="button" className={kit.secondary} onClick={reset} disabled={pending}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {files.length === 0 ? (
        <p className="rounded-xl border border-dashed border-gray-300 px-4 py-6 text-center text-sm text-gray-600">
          No files yet.<NoBreak>{!readOnly && ' Add the first one, like the venue contract or the floor plan.'}</NoBreak>
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-gray-200" aria-label="Files">
          {files.map((f) => (
            <li key={f.id} className="flex min-w-0 flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-start gap-3">
                <FileText aria-hidden="true" className="mt-0.5 h-5 w-5 flex-none text-gray-500" />
                <div className="min-w-0">
                  <a
                    href={f.fileUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[44px] items-center gap-1.5 break-words text-base font-semibold text-primary-700 hover:underline"
                  >
                    <NoBreak>{f.title}</NoBreak>
                    <ExternalLink aria-hidden="true" className="h-4 w-4 flex-none" />
                    <span className="sr-only">(opens in a new tab)</span>
                  </a>
                  {f.description && <p className="break-words text-sm text-gray-700"><NoBreak>{f.description}</NoBreak></p>}
                  <div className="mt-1">
                    <PersonChip person={f.addedBy} note={`Added ${fmtIsoDay(f.addedAt)}`} />
                  </div>
                </div>
              </div>
              {f.canDelete && !readOnly && (
                <div className="flex flex-none flex-col gap-2 sm:items-end">
                  {confirmId === f.id ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm text-gray-700">Remove this file?</span>
                      <button type="button" className={kit.danger} onClick={() => remove(f.id)} disabled={pending}>
                        {pending ? 'Removing…' : 'Yes, remove'}
                      </button>
                      <button type="button" className={kit.secondary} onClick={() => setConfirmId(null)} disabled={pending}>
                        Keep it
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className={kit.secondary}
                      onClick={() => {
                        setRowError(null)
                        setConfirmId(f.id)
                      }}
                      aria-label={`Remove ${f.title}`}
                    >
                      Remove
                    </button>
                  )}
                  {rowError?.id === f.id && (
                    <p role="alert" className="text-sm text-red-700">
                      <NoBreak>{rowError.text}</NoBreak>
                    </p>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
