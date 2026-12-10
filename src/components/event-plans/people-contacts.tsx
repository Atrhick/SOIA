'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Plus } from 'lucide-react'
import { ConfirmDialog } from '@/components/tasks/confirm-dialog'
import { archiveContact } from '@/lib/actions/event-plan-contacts'
import { CONTACT_KINDS, CONTACT_STAGES, KIND_PLURAL, KIND_WORD, STAGE_META, type ContactKindValue, type PeopleDTO, type PlanContactDTO } from '@/lib/event-plans/contacts'
import { cn } from '@/lib/utils'
import { fmtDay } from './overview-format'
import { ContactForm } from './people-contact-form'
import { NoBreak } from '@/components/ui/no-break'

const small = 'text-[13px] text-gray-600'
const btnOutline =
  'inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-gray-300 bg-white px-4 text-sm font-medium text-gray-700 hover:bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-700'
const linkBtn =
  'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg px-3 text-sm font-semibold hover:bg-gray-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600'

type Filter = 'ALL' | ContactKindValue

/** The one on-screen copy of a contact's action button (cards and table both render; one is hidden by CSS). */
function visibleAction(id: string): HTMLElement | null {
  const all = Array.from(document.querySelectorAll<HTMLElement>(`[data-contact-action="${CSS.escape(id)}"]`))
  return all.find((el) => el.getClientRects().length > 0) ?? null
}

/** "Speakers, sponsors and vendors" (People.dc.html, second section). */
export function PeopleContacts({ data }: { data: PeopleDTO }) {
  const router = useRouter()
  const [filter, setFilter] = useState<Filter>('ALL')
  const [form, setForm] = useState<{ contact: PlanContactDTO | null } | null>(null)
  const [archiving, setArchiving] = useState<PlanContactDTO | null>(null)
  const [archiveError, setArchiveError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  // Focus (WCAG 2.4.3): a dialog gives focus back to the button that opened it. After an archive that row is
  // gone, so focus moves to the next contact's first button (or the previous one), else "Add contact".
  const opener = useRef<HTMLElement | null>(null)
  const addBtn = useRef<HTMLButtonElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const [afterArchive, setAfterArchive] = useState<{ removedId: string; nextId: string | null } | null>(null)
  const returnFocus = () => {
    const el = opener.current
    if (el && el.isConnected && el.getClientRects().length > 0) return el.focus()
    ;(addBtn.current ?? heading.current)?.focus()
  }
  useEffect(() => {
    if (!afterArchive || data.contacts.some((c) => c.id === afterArchive.removedId)) return
    const next = afterArchive.nextId && data.contacts.some((c) => c.id === afterArchive.nextId) ? visibleAction(afterArchive.nextId) : null
    ;(next ?? addBtn.current ?? heading.current)?.focus()
    setAfterArchive(null)
  }, [afterArchive, data.contacts])

  const counts: Record<Filter, number> = {
    ALL: data.contacts.length,
    SPEAKER: data.contacts.filter((c) => c.kind === 'SPEAKER').length,
    SPONSOR: data.contacts.filter((c) => c.kind === 'SPONSOR').length,
    VENDOR: data.contacts.filter((c) => c.kind === 'VENDOR').length,
  }
  const shown = filter === 'ALL' ? data.contacts : data.contacts.filter((c) => c.kind === filter)
  const anyActions = shown.some((c) => c.canEdit || c.canArchive)
  const chips: { key: Filter; label: string }[] = [{ key: 'ALL', label: 'All' }, ...CONTACT_KINDS.map((k) => ({ key: k as Filter, label: KIND_PLURAL[k] }))]

  const actions = (c: PlanContactDTO) => (
    <div className="flex flex-wrap gap-1">
      {c.canEdit && (
        <button
          type="button"
          data-contact-action={c.id}
          onClick={(e) => {
            opener.current = e.currentTarget
            setForm({ contact: c })
          }}
          className={cn(linkBtn, 'text-primary-700')}
        >
          Edit<span className="sr-only"> {c.name}</span>
        </button>
      )}
      {c.canArchive && (
        <button
          type="button"
          data-contact-action={c.canEdit ? undefined : c.id}
          onClick={() => {
            setArchiveError(null)
            setArchiving(c)
          }}
          className={cn(linkBtn, 'text-red-700 hover:bg-red-50')}
        >
          Archive<span className="sr-only"> {c.name}</span>
        </button>
      )}
    </div>
  )

  return (
    <section aria-labelledby="ext-h" className="min-w-0 rounded-xl border border-gray-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 pb-3">
        <div className="min-w-0">
          <h2 id="ext-h" ref={heading} tabIndex={-1} className="text-base font-semibold text-gray-900 focus:outline-none">
            Speakers, sponsors and vendors
          </h2>
          <p className="mt-1 text-[13px] text-gray-600">Contacts linked to this event, not accounts. Each has one adult owner.</p>
        </div>
        {data.canAddContact && (
          <button
            ref={addBtn}
            type="button"
            onClick={(e) => {
              opener.current = e.currentTarget
              setForm({ contact: null })
            }}
            className={btnOutline}
          >
            <Plus aria-hidden className="h-4 w-4" />
            Add contact
          </button>
        )}
      </div>

      <div role="group" aria-label="Filter contacts" className="flex flex-wrap gap-2 px-4 pb-4">
        {chips.map((chip) => {
          const on = filter === chip.key
          return (
            <button
              key={chip.key}
              type="button"
              aria-pressed={on}
              onClick={() => setFilter(chip.key)}
              className={cn(
                'min-h-[44px] rounded-full border px-4 text-sm font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 focus-visible:ring-offset-2',
                on ? 'border-[#0369A1] bg-[#0369A1] text-white' : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
              )}
            >
              <NoBreak>{chip.label}</NoBreak> {counts[chip.key]}
            </button>
          )
        })}
      </div>

      {shown.length === 0 ? (
        <p className="border-t border-gray-100 px-4 py-4 text-sm text-gray-700">
          {data.contacts.length === 0 ? 'No speakers, sponsors or vendors yet.' : `No ${filter === 'ALL' ? 'contacts' : KIND_PLURAL[filter].toLowerCase()} yet.`}
          {data.canAddContact && ' Use "Add contact" to add one.'}
        </p>
      ) : (
        <>
          {/* Phones, tablets and small laptops (below 1280px): one card per contact, every column shown */}
          <ul className="flex flex-col divide-y divide-gray-100 border-t border-gray-100 xl:hidden">
            {shown.map((c) => (
              <li key={c.id} className="flex min-w-0 flex-col gap-2 p-4">
                <NameCell c={c} />
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="text-gray-900">{KIND_WORD[c.kind]}</span>
                  <span aria-hidden className="text-gray-500">·</span>
                  <StageCell c={c} />
                </div>
                <div className="text-sm text-gray-900">
                  <span className="text-gray-600">Owner: </span>
                  {c.owner.name}
                </div>
                <div className="grid grid-cols-1 gap-x-6 gap-y-2 md:grid-cols-2">
                  <MissingCell c={c} />
                  <div className="min-w-0">
                    <div className="text-[13px] text-gray-600">Next step</div>
                    <NextCell c={c} today={data.today} />
                  </div>
                </div>
                {(c.canEdit || c.canArchive) && actions(c)}
              </li>
            ))}
          </ul>

          {/* 1280px and up: the table, sized to fit its box (cells wrap; no sideways scrolling, no hidden columns) */}
          <div className="relative hidden xl:block">
            <table className="w-full border-separate border-spacing-0 text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-gray-600">
                  {['Name / organization', 'Type', 'Owner', 'Stage', 'Missing info', 'Next step + date', ...(anyActions ? ['Actions'] : [])].map((h) => (
                    <th key={h} scope="col" className="border-b border-gray-200 bg-gray-50 px-3 py-2.5 font-semibold first:pl-4">
                      {h === 'Actions' ? <span className="sr-only">Actions</span> : h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((c, i) => {
                  // Every cell, the Actions one too, carries the row divider (none under the last row).
                  const cell = cn('px-3 py-3.5', i < shown.length - 1 && 'border-b border-gray-100')
                  return (
                    <tr key={c.id} className="align-middle">
                      <th scope="row" className={cn(cell, 'pl-4 text-left font-semibold text-gray-900')}>
                        <NameCell c={c} />
                      </th>
                      <td className={cn(cell, 'text-gray-900')}>{KIND_WORD[c.kind]}</td>
                      <td className={cn(cell, 'text-gray-900')}>{c.owner.name}</td>
                      <td className={cell}>
                        <StageCell c={c} />
                      </td>
                      <td className={cell}>
                        <MissingCell c={c} />
                      </td>
                      <td className={cell}>
                        <NextCell c={c} today={data.today} />
                      </td>
                      {anyActions && <td className={cn(cell, 'px-2 py-2 pr-4')}>{actions(c)}</td>}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      <div className="flex flex-col gap-1 border-t border-gray-200 px-4 pb-4 pt-3 text-[13px] text-gray-700">
        <p>
          Stages:{' '}
          {CONTACT_STAGES.filter((s) => s !== 'DECLINED')
            .map((s) => `${STAGE_META[s].shape} ${STAGE_META[s].word}`)
            .join(' → ')}
          , or {STAGE_META.DECLINED.shape} <NoBreak>{STAGE_META.DECLINED.word}</NoBreak>. Owners are always adults on the plan.
        </p>
        <p>
          Email and phone are kept on each contact&apos;s record and shown only to its owner, the owner&apos;s team lead, the event lead,
          the safeguarding lead and admins. Hidden from <NoBreak>under-18s</NoBreak>.
        </p>
      </div>

      {form && (
        <ContactForm
          key={form.contact?.id ?? 'new'}
          planId={data.planId}
          contact={form.contact}
          owners={data.ownerChoices}
          teams={data.teams}
          onClose={() => setForm(null)}
          returnFocus={returnFocus}
        />
      )}

      <ConfirmDialog
        open={archiving !== null}
        title={`Archive ${archiving?.name ?? ''}?`}
        description="It leaves this list. It is kept on record, and nothing else on the plan changes."
        confirmLabel="Yes, archive"
        danger
        pending={pending}
        error={archiveError}
        onCancel={() => setArchiving(null)}
        onConfirm={() =>
          startTransition(async () => {
            if (!archiving) return
            const r = await archiveContact({ contactId: archiving.id })
            if (!r.ok) return setArchiveError(r.error)
            const at = shown.findIndex((x) => x.id === archiving.id)
            const neighbour = shown[at + 1] ?? shown[at - 1] ?? null
            setAfterArchive({ removedId: archiving.id, nextId: neighbour && (neighbour.canEdit || neighbour.canArchive) ? neighbour.id : null })
            setArchiving(null)
            router.refresh()
          })
        }
      />
    </section>
  )
}

/** Email and phone links: 44px tall tap targets on phones and tablets (cards); compact inside the 1280px+ table. */
const contactLink =
  'inline-flex min-h-[44px] min-w-0 items-center text-primary-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 xl:min-h-0'

function NameCell({ c }: { c: PlanContactDTO }) {
  const sub = [c.organization, c.role].filter(Boolean).join(' · ')
  return (
    <div className="min-w-0">
      <div className="break-words font-semibold text-gray-900">{c.name}</div>
      {sub && <div className={cn(small, 'font-normal')}>{sub}</div>}
      {c.detailsVisible && (c.email || c.phone) && (
        <div className={cn(small, 'mt-1 flex min-w-0 flex-wrap items-center gap-x-1 font-normal')}>
          {c.email && (
            <a href={`mailto:${c.email}`} className={cn(contactLink, 'break-all')}>
              {c.email}
            </a>
          )}
          {c.email && c.phone && <span aria-hidden> · </span>}
          {c.phone && (
            <a href={`tel:${c.phone.replace(/[^\d+]/g, '')}`} className={cn(contactLink, 'whitespace-nowrap')}>
              {c.phone}
            </a>
          )}
        </div>
      )}
    </div>
  )
}

function StageCell({ c }: { c: PlanContactDTO }) {
  const m = STAGE_META[c.stage]
  return (
    <span className={cn('inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-1 text-[13px] font-semibold', m.className)}>
      {/* A no-break space keeps the shape on the same line as its word (as in StatusPill). */}
      <span aria-hidden>{m.shape}{'\u00A0'}</span>
      <NoBreak>{m.word}</NoBreak>
    </span>
  )
}

function MissingCell({ c }: { c: PlanContactDTO }) {
  return (
    <div className="text-[13px]">
      {c.missing.length > 0 ? (
        <div className="font-medium text-[#B91C1C]">▲ Missing: {c.missing.join(', ')}</div>
      ) : (
        <div className="font-medium text-[#15803D]">✓ Nothing missing</div>
      )}
      {c.have.length > 0 && <div className="text-gray-600">Have: {c.have.join(', ')}</div>}
    </div>
  )
}

function NextCell({ c, today }: { c: PlanContactDTO; today: string }) {
  if (!c.nextStep && !c.nextStepDue) return <span className={small}>No next step</span>
  return (
    <div className="min-w-0 text-sm">
      {c.nextStep && <div className="break-words text-gray-900"><NoBreak>{c.nextStep}</NoBreak></div>}
      {c.nextStepDue &&
        (c.nextStepOverdue ? (
          <div className="whitespace-nowrap text-[13px] font-medium text-[#B91C1C]">▲ was due {fmtDay(c.nextStepDue)}</div>
        ) : (
          <div className={cn(small, 'whitespace-nowrap')}><NoBreak>{c.nextStepDue === today ? 'Today' : fmtDay(c.nextStepDue)}</NoBreak></div>
        ))}
    </div>
  )
}
