'use client'

import { useId, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { kit } from '@/components/ui/kit/styles'
import { addContact, updateContact } from '@/lib/actions/event-plan-contacts'
import {
  CHECKLIST_ITEM_MAX, CHECKLIST_MAX_ITEMS, CONTACT_KINDS, CONTACT_STAGES, KIND_WORD, STAGE_META, checklistFromRow,
  contactErrorField, contactFormErrors, defaultChecklist, type ChecklistItem, type ContactField, type ContactKindValue, type ContactStageValue, type PeopleDTO, type PlanContactDTO,
} from '@/lib/event-plans/contacts'
import { cn } from '@/lib/utils'
import { NoBreak } from '@/components/ui/no-break'

const label = 'mb-1.5 block text-sm font-semibold text-gray-900'
const input = cn(kit.input, 'h-11 rounded-lg')
const invalidInput = 'border-red-600 focus:border-red-600'
const FIELD_ORDER: ContactField[] = ['name', 'email', 'phone', 'owner', 'due', 'item']

/** The message under a field, tied to it with aria-describedby. */
function FieldError({ id, text }: { id: string; text: string | undefined }) {
  if (!text) return null
  return (
    <p id={id} className="mt-1 text-sm font-semibold text-red-700">
      <NoBreak>{text}</NoBreak>
    </p>
  )
}

/**
 * Add or edit a speaker, sponsor or vendor. The owner list holds only the adults this viewer may pick (all adults
 * on the plan for admin and the event lead, the adults on her own teams for a team lead). Someone who may edit but
 * not move a contact sees the owner fixed.
 */
export function ContactForm({
  planId,
  contact,
  owners,
  teams,
  onClose,
  returnFocus,
}: {
  planId: string
  contact: PlanContactDTO | null
  owners: PeopleDTO['ownerChoices']
  teams: PeopleDTO['teams']
  onClose: () => void
  /** Puts focus back on the button that opened the dialog (or a sensible neighbour) when it closes. */
  returnFocus?: () => void
}) {
  const router = useRouter()
  const id = useId()
  const editing = contact !== null
  const details = !editing || contact.detailsVisible
  const [kind, setKind] = useState<ContactKindValue>(contact?.kind ?? 'SPEAKER')
  const [name, setName] = useState(contact?.name ?? '')
  const [organization, setOrganization] = useState(contact?.organization ?? '')
  const [role, setRole] = useState(contact?.role ?? '')
  const [email, setEmail] = useState(contact?.email ?? '')
  const [phone, setPhone] = useState(contact?.phone ?? '')
  const [ownerId, setOwnerId] = useState(contact?.owner.id ?? '')
  const [teamId, setTeamId] = useState(contact?.teamId ?? '')
  const [stage, setStage] = useState<ContactStageValue>(contact?.stage ?? 'INVITED')
  const [nextStep, setNextStep] = useState(contact?.nextStep ?? '')
  const [nextStepDue, setNextStepDue] = useState(contact?.nextStepDue ?? '')
  const [notes, setNotes] = useState(contact?.notes ?? '')
  const [items, setItems] = useState<ChecklistItem[]>(contact ? checklistFromRow(contact.kind, contact.missing, contact.have) : defaultChecklist('SPEAKER'))
  const [itemsTouched, setItemsTouched] = useState(false)
  const [newItem, setNewItem] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<ContactField, string>>>({})
  const [pending, startTransition] = useTransition()
  const refs = {
    name: useRef<HTMLInputElement>(null),
    email: useRef<HTMLInputElement>(null),
    phone: useRef<HTMLInputElement>(null),
    owner: useRef<HTMLSelectElement>(null),
    due: useRef<HTMLInputElement>(null),
    item: useRef<HTMLInputElement>(null),
  }
  const errId = (f: ContactField) => `${id}-${f}-err`
  /** aria props for a field: invalid + described by its message (plus any hint already on it). */
  const aria = (f: ContactField, hint?: string) => {
    const bad = Boolean(fieldErrors[f])
    const describedBy = [bad ? errId(f) : null, hint].filter(Boolean).join(' ')
    return { 'aria-invalid': bad || undefined, 'aria-describedby': describedBy || undefined }
  }
  const showFieldErrors = (errs: Partial<Record<ContactField, string>>) => {
    setFieldErrors(errs)
    const first = FIELD_ORDER.find((f) => errs[f])
    if (first) requestAnimationFrame(() => refs[first].current?.focus())
  }
  const clearField = (f: ContactField) => {
    if (!fieldErrors[f]) return
    setFieldErrors((prev) => {
      const next = { ...prev }
      delete next[f]
      return next
    })
  }

  // The current owner stays pickable even if they are no longer an adult on the plan (the server re-checks).
  const ownerLocked = editing && !contact.canChangeOwner
  const ownerOptions = ownerLocked
    ? [{ id: contact.owner.id, name: contact.owner.name }]
    : contact && !owners.some((o) => o.id === contact.owner.id)
      ? [{ id: contact.owner.id, name: contact.owner.name }, ...owners]
      : owners

  const changeKind = (k: ContactKindValue) => {
    setKind(k)
    // A new contact whose checklist hasn't been touched follows the type's defaults.
    if (!editing && !itemsTouched) setItems(defaultChecklist(k))
  }
  const editItems = (next: ChecklistItem[]) => {
    setItems(next)
    setItemsTouched(true)
  }
  const addItem = () => {
    const text = newItem.replace(/\s+/g, ' ').trim()
    if (!text) return
    if (items.some((i) => i.label.toLowerCase() === text.toLowerCase())) return setNewItem('')
    if (items.length >= CHECKLIST_MAX_ITEMS) return showFieldErrors({ item: `Keep the checklist to ${CHECKLIST_MAX_ITEMS} items. Remove one to add another.` })
    clearField('item')
    editItems([...items, { label: text.slice(0, CHECKLIST_ITEM_MAX), have: false }])
    setNewItem('')
  }

  const submit = () => {
    setError(null)
    const errs = contactFormErrors({ name, email, phone, ownerId, details })
    if (Object.keys(errs).length > 0) return showFieldErrors(errs)
    setFieldErrors({})
    const payload = {
      kind,
      name,
      organization: organization || null,
      role: role || null,
      email: details ? email || null : null,
      phone: details ? phone || null : null,
      ownerId,
      teamId: teamId || null,
      stage,
      nextStep: nextStep || null,
      nextStepDue: nextStepDue || null,
      notes: details ? notes || null : null,
      checklist: items,
    }
    startTransition(async () => {
      const r = contact ? await updateContact({ contactId: contact.id, ...payload }) : await addContact({ planId, ...payload })
      if (!r.ok) {
        const field = contactErrorField(r.error)
        return field ? showFieldErrors({ [field]: r.error }) : setError(r.error)
      }
      onClose()
      router.refresh()
    })
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent
        className="max-h-[90vh] max-w-lg overflow-y-auto"
        onCloseAutoFocus={(e) => {
          if (!returnFocus) return
          e.preventDefault()
          returnFocus()
        }}
      >
        <DialogHeader className="pr-10 text-left">
          <DialogTitle className="text-lg font-semibold">{editing ? 'Edit contact' : 'Add contact'}</DialogTitle>
          <DialogDescription className="text-sm text-gray-700">
            A speaker, sponsor or vendor for this event. They don&apos;t get a login. One adult on the plan owns each contact.
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="flex min-w-0 flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          <fieldset>
            <legend className={label}>Type</legend>
            <div className="flex flex-wrap gap-2">
              {CONTACT_KINDS.map((k) => (
                <label
                  key={k}
                  className={cn(
                    'inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm font-medium',
                    kind === k ? 'border-primary-700 bg-primary-50 text-primary-900' : 'border-gray-300 bg-white text-gray-800'
                  )}
                >
                  <input type="radio" name={`${id}-kind`} value={k} checked={kind === k} onChange={() => changeKind(k)} className="h-4 w-4" />
                  {KIND_WORD[k]}
                </label>
              ))}
            </div>
          </fieldset>

          <div>
            <label htmlFor={`${id}-name`} className={label}>
              Name
            </label>
            <input
              ref={refs.name}
              id={`${id}-name`}
              value={name}
              maxLength={200}
              required
              onChange={(e) => {
                setName(e.target.value)
                clearField('name')
              }}
              placeholder="For example: Keynote speaker, or Valley Credit Union"
              {...aria('name')}
              className={cn(input, fieldErrors.name && invalidInput)}
            />
            <FieldError id={errId('name')} text={fieldErrors.name} />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor={`${id}-org`} className={label}>
                Organization (optional)
              </label>
              <input id={`${id}-org`} value={organization} maxLength={200} onChange={(e) => setOrganization(e.target.value)} className={input} />
            </div>
            <div>
              <label htmlFor={`${id}-role`} className={label}>
                Role (optional)
              </label>
              <input id={`${id}-role`} value={role} maxLength={120} onChange={(e) => setRole(e.target.value)} placeholder="Gold sponsor, Catering…" className={input} />
            </div>
          </div>

          {details ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor={`${id}-email`} className={label}>
                  Email (optional)
                </label>
                <input
                  ref={refs.email}
                  id={`${id}-email`}
                  type="email"
                  value={email}
                  maxLength={200}
                  onChange={(e) => {
                    setEmail(e.target.value)
                    clearField('email')
                  }}
                  placeholder="name@example.com"
                  {...aria('email')}
                  className={cn(input, fieldErrors.email && invalidInput)}
                />
                <FieldError id={errId('email')} text={fieldErrors.email} />
              </div>
              <div>
                <label htmlFor={`${id}-phone`} className={label}>
                  Phone (optional)
                </label>
                <input
                  ref={refs.phone}
                  id={`${id}-phone`}
                  type="tel"
                  value={phone}
                  maxLength={40}
                  onChange={(e) => {
                    setPhone(e.target.value)
                    clearField('phone')
                  }}
                  {...aria('phone')}
                  className={cn(input, fieldErrors.phone && invalidInput)}
                />
                <FieldError id={errId('phone')} text={fieldErrors.phone} />
              </div>
            </div>
          ) : (
            <p className="rounded-lg bg-gray-100 px-3 py-2 text-sm text-gray-700">
              Email, phone and notes are shown only to the owner, the owner&apos;s team lead, the event lead, the safeguarding lead and admins.
              They stay as they are when you save.
            </p>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor={`${id}-owner`} className={label}>
                Owner (an adult on the plan)
              </label>
              <select
                ref={refs.owner}
                id={`${id}-owner`}
                value={ownerId}
                required
                onChange={(e) => {
                  setOwnerId(e.target.value)
                  clearField('owner')
                }}
                disabled={ownerLocked}
                {...aria('owner', ownerLocked ? `${id}-owner-hint` : undefined)}
                className={cn(input, ownerLocked && 'cursor-not-allowed bg-gray-50 text-gray-700', fieldErrors.owner && invalidInput)}
              >
                {!ownerLocked && <option value="">Pick an owner</option>}
                {ownerOptions.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
              <FieldError id={errId('owner')} text={fieldErrors.owner} />
              {ownerLocked && (
                <p id={`${id}-owner-hint`} className="mt-1 text-xs text-gray-600">
                  Only an admin, the event lead or the owner&apos;s team lead can give this contact to someone else.
                </p>
              )}
            </div>
            <div>
              <label htmlFor={`${id}-team`} className={label}>
                Team (optional)
              </label>
              <select id={`${id}-team`} value={teamId} onChange={(e) => setTeamId(e.target.value)} className={input}>
                <option value="">No team</option>
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor={`${id}-stage`} className={label}>
              Stage
            </label>
            <select id={`${id}-stage`} value={stage} onChange={(e) => setStage(e.target.value as ContactStageValue)} className={input}>
              {CONTACT_STAGES.map((s) => (
                <option key={s} value={s}>
                  {STAGE_META[s].shape} {STAGE_META[s].word}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_11rem]">
            <div>
              <label htmlFor={`${id}-next`} className={label}>
                Next step (optional)
              </label>
              <input id={`${id}-next`} value={nextStep} maxLength={200} onChange={(e) => setNextStep(e.target.value)} placeholder="For example: Send the AV form" className={input} />
            </div>
            <div>
              <label htmlFor={`${id}-due`} className={label}>
                By (optional)
              </label>
              <input
                ref={refs.due}
                id={`${id}-due`}
                type="date"
                value={nextStepDue}
                onChange={(e) => {
                  setNextStepDue(e.target.value)
                  clearField('due')
                }}
                {...aria('due')}
                className={cn(input, fieldErrors.due && invalidInput)}
              />
              <FieldError id={errId('due')} text={fieldErrors.due} />
            </div>
          </div>

          <fieldset className="min-w-0">
            <legend className={label}>What we need from them</legend>
            <p className="mb-2 text-sm text-gray-700">Tick each item once you have it. Unticked items show as missing.</p>
            {items.length === 0 && <p className="mb-2 text-sm text-gray-700">No items. Add one below.</p>}
            <ul className="flex flex-col gap-1">
              {items.map((item, i) => (
                <li key={`${item.label}-${i}`} className="flex min-w-0 items-center gap-2">
                  <label className="flex min-h-[44px] min-w-0 flex-1 items-center gap-3 text-sm text-gray-900">
                    <input
                      type="checkbox"
                      checked={item.have}
                      onChange={(e) => editItems(items.map((x, j) => (j === i ? { ...x, have: e.target.checked } : x)))}
                      className="h-5 w-5 flex-none"
                    />
                    <span className="min-w-0 break-words">
                      <NoBreak>{item.label}</NoBreak>{' '}
                      <span className={item.have ? 'text-[#15803D]' : 'text-[#B91C1C]'}>{item.have ? '✓ have' : '▲ missing'}</span>
                    </span>
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      editItems(items.filter((_, j) => j !== i))
                      clearField('item')
                    }}
                    className="inline-flex min-h-[44px] flex-none items-center rounded-lg px-2 text-sm font-semibold text-red-700 hover:bg-red-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600"
                  >
                    Remove<span className="sr-only"> <NoBreak>{item.label}</NoBreak></span>
                  </button>
                </li>
              ))}
            </ul>
            <div className="mt-2 flex min-w-0 flex-wrap gap-2">
              <label htmlFor={`${id}-item`} className="sr-only">
                New checklist item
              </label>
              <input
                ref={refs.item}
                id={`${id}-item`}
                value={newItem}
                maxLength={CHECKLIST_ITEM_MAX}
                {...aria('item')}
                onChange={(e) => setNewItem(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    addItem()
                  }
                }}
                placeholder="Add an item, e.g. parking pass"
                className={cn(input, 'min-w-0 flex-1 basis-48', fieldErrors.item && invalidInput)}
              />
              <button type="button" onClick={addItem} className={cn(kit.secondary, 'h-11')}>
                Add item
              </button>
            </div>
            <FieldError id={errId('item')} text={fieldErrors.item} />
          </fieldset>

          {details && (
            <div>
              <label htmlFor={`${id}-notes`} className={label}>
                Notes (optional)
              </label>
              <textarea id={`${id}-notes`} value={notes} maxLength={2000} rows={3} onChange={(e) => setNotes(e.target.value)} className={kit.textarea} />
            </div>
          )}

          {error && (
            <p role="alert" className="text-sm font-semibold text-red-700">
              <NoBreak>{error}</NoBreak>
            </p>
          )}
          <div className="flex flex-wrap gap-3">
            <button type="submit" disabled={pending} className={cn(kit.primary, 'h-11')}>
              {pending ? 'Saving…' : editing ? 'Save changes' : 'Add contact'}
            </button>
            <button type="button" disabled={pending} onClick={onClose} className={cn(kit.secondary, 'h-11')}>
              Cancel
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
