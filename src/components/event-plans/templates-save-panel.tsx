'use client'

import { useId, useRef, useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { saveAsTemplate } from '@/lib/actions/event-plan-templates'
import { TEMPLATE_NAME_MAX, defaultTemplateName } from '@/lib/event-plans/saved-templates'
import { cn } from '@/lib/utils'
import { plural } from './overview-format'
import { NoBreak } from '@/components/ui/no-break'

export type SaveTemplatePreview = { teams: number; tasks: number; milestones: number; rosRows: number; whatIfs: number; lessons: number }

const field =
  'min-h-[44px] w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-base text-gray-900 focus:border-primary-700 focus:outline-none focus:ring-2 focus:ring-primary-200 sm:text-sm'

function Copied({ children }: { children: React.ReactNode }) {
  return (
    <li className="flex gap-2">
      <span aria-hidden="true" className="font-semibold text-green-700">✓</span>
      <span>{children}</span>
    </li>
  )
}

function NotCopied({ children }: { children: React.ReactNode }) {
  return (
    <li className="flex gap-2">
      <span aria-hidden="true" className="font-semibold text-red-700">✕</span>
      <span>{children}</span>
    </li>
  )
}

/**
 * Debrief section 6, "Save as template" (Debrief.dc.html, SPEC P3-9). Admins only: the Debrief page renders it
 * only when DebriefDTO.canSaveTemplate is true, and passes readOnly while viewing as someone else.
 * The counts come from templatePreviewCounts (the real data, as it would be copied).
 */
export function SaveTemplatePanel({
  planId,
  eventName,
  preview,
  debriefClosed,
  savedTemplate,
  readOnly = false,
}: {
  planId: string
  eventName: string
  preview: SaveTemplatePreview
  debriefClosed: boolean
  savedTemplate: { id: string; name: string } | null
  readOnly?: boolean
}) {
  const router = useRouter()
  const uid = useId()
  const nameRef = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(!savedTemplate)
  const [name, setName] = useState(() => defaultTemplateName(eventName))
  const [keepAmounts, setKeepAmounts] = useState(false)
  const [attachReport, setAttachReport] = useState(debriefClosed)
  const [nameError, setNameError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [justSaved, setJustSaved] = useState<{ id: string; name: string } | null>(null)
  const [pending, startTransition] = useTransition()

  const shown = justSaved ?? savedTemplate
  const nameId = `${uid}-name`
  const nameErrId = `${uid}-name-err`

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    const clean = name.replace(/\s+/g, ' ').trim()
    const problem = !clean ? 'Give the template a name' : clean.length > TEMPLATE_NAME_MAX ? `Keep the name under ${TEMPLATE_NAME_MAX} characters` : null
    setNameError(problem)
    if (problem) {
      nameRef.current?.focus()
      return
    }
    startTransition(async () => {
      const r = await saveAsTemplate({ planId, name: clean, keepAmounts, attachReport })
      if (!r.ok) {
        if (/name/i.test(r.error)) {
          setNameError(r.error)
          nameRef.current?.focus()
        } else setError(r.error)
        return
      }
      setJustSaved({ id: r.data!.templateId, name: r.data!.name })
      setOpen(false)
      router.refresh()
    })
  }

  return (
    <section id="save-template" aria-labelledby={`${uid}-h`} className="flex min-w-0 scroll-mt-24 flex-col gap-4 rounded-xl border border-sky-200 bg-sky-50 p-4">
      <div>
        <h3 id={`${uid}-h`} className="text-base font-semibold text-sky-900">Save as template</h3>
        <p className="mt-1 text-sm text-gray-700">Start the next event from this plan. Dates stay relative to the event day.</p>
      </div>

      {shown && (
        <div role="status" className="rounded-lg border border-green-200 bg-white px-3 py-2.5 text-sm text-gray-900">
          <span aria-hidden="true" className="font-semibold text-green-700">✓ </span>
          Saved as <span className="font-semibold">{shown.name}</span>.{' '}
          <Link
            href="/admin/plans/templates"
            className="inline-flex min-h-[44px] items-center font-medium text-primary-700 underline underline-offset-2 hover:text-primary-900"
          >
            Open saved templates
          </Link>
        </div>
      )}

      {readOnly ? (
        <p className="text-sm text-gray-700">Not available while viewing as another user.</p>
      ) : !open ? (
        <div>
          <button
            type="button"
            onClick={() => {
              setOpen(true)
              setName('')
              setTimeout(() => nameRef.current?.focus(), 0)
            }}
            className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-gray-300 bg-white px-4 text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            Save another copy under a new name
          </button>
        </div>
      ) : (
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          <div>
            <label htmlFor={nameId} className="block text-[13px] font-semibold text-gray-900">Template name</label>
            <input
              id={nameId}
              ref={nameRef}
              type="text"
              value={name}
              maxLength={TEMPLATE_NAME_MAX + 20}
              onChange={(e) => setName(e.target.value)}
              className={cn(field, 'mt-1', nameError && 'border-red-700')}
              aria-invalid={nameError ? true : undefined}
              aria-describedby={nameError ? nameErrId : undefined}
            />
            {nameError && (
              <p id={nameErrId} className="mt-1 text-[13px] text-red-700">
                <span aria-hidden="true">▲ </span>
                {nameError}
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4">
            <div className="min-w-0">
              <p className="text-[13px] font-semibold text-gray-900">What&apos;s copied</p>
              <ul className="mt-1 flex flex-col gap-1 text-sm text-gray-700">
                <Copied>{plural(preview.teams, 'team')} and what each owns</Copied>
                <Copied>{plural(preview.tasks, 'task')} with relative dates (&quot;12 weeks before&quot;)</Copied>
                <Copied>{plural(preview.milestones, 'milestone')}</Copied>
                <Copied><NoBreak>Run-of-show</NoBreak> outline: {plural(preview.rosRows, 'row')}, times and cues</Copied>
                <Copied>{plural(preview.whatIfs, '"if something goes wrong" entry', '"if something goes wrong" entries')}</Copied>
                {preview.lessons > 0 && <Copied>{plural(preview.lessons, 'lesson')}, as notes on their tasks or as new tasks</Copied>}
                <Copied>Budget line names{keepAmounts ? ', with planned amounts' : ''}</Copied>
              </ul>
            </div>
            <div className="min-w-0">
              <p className="text-[13px] font-semibold text-gray-900">Not copied</p>
              <ul className="mt-1 flex flex-col gap-1 text-sm text-gray-700">
                <NotCopied>Names: leads, owners and members (they show as &quot;[name]&quot;)</NotCopied>
                <NotCopied>Contacts: speakers, sponsors, vendors, and their budget lines</NotCopied>
                <NotCopied>Guests and anyone&apos;s email or phone</NotCopied>
                {!keepAmounts && <NotCopied>Money: budget amounts and payments</NotCopied>}
                <NotCopied>Files, decisions, <NoBreak>check-ins</NoBreak> and comments</NotCopied>
              </ul>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <label className="flex min-h-[44px] cursor-pointer items-start gap-3 text-sm text-gray-900">
              <input type="checkbox" checked={keepAmounts} onChange={(e) => setKeepAmounts(e.target.checked)} className="mt-0.5 h-5 w-5 flex-none" />
              <span>
                Keep planned amounts in the budget lines
                <span className="block text-[13px] text-gray-600">Only the planned amount; committed and spent are never copied.</span>
              </span>
            </label>
            <label className="flex min-h-[44px] cursor-pointer items-start gap-3 text-sm text-gray-900">
              <input type="checkbox" checked={attachReport} onChange={(e) => setAttachReport(e.target.checked)} className="mt-0.5 h-5 w-5 flex-none" />
              <span>
                Attach the debrief report
                <span className="block text-[13px] text-gray-600">
                  Goals against results and the lessons, for the next lead, with names removed.
                  {!debriefClosed && ' The debrief isn’t closed yet, so it may still change.'}
                </span>
              </span>
            </label>
          </div>

          {error && (
            <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"><NoBreak>{error}</NoBreak></div>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={pending}
              className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-primary-700 px-5 text-sm font-semibold text-white hover:bg-primary-800 disabled:opacity-60"
            >
              {pending ? 'Saving...' : 'Save as template'}
            </button>
            {shown && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false)
                  setNameError(null)
                  setError(null)
                }}
                className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-gray-300 bg-white px-4 text-sm font-medium text-gray-700 hover:bg-gray-50"
              >
                Cancel
              </button>
            )}
          </div>
        </form>
      )}
    </section>
  )
}
