'use client'

import { useEffect, useId, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { kit } from '@/components/ui/kit/styles'
import { addBudgetLine, archiveBudgetLine, decideSpendRequest, setBudgetApprover, updateBudgetLine } from '@/lib/actions/event-plan-budget'
import { centsToInput, formatMoney, needsApproval, parseMoney, type BudgetDTO, type BudgetLineDTO } from '@/lib/event-plans/budget'
import { cn } from '@/lib/utils'
import { firstName } from './overview-format'
import { bad, useFieldErrors } from './ros-forms'
import { useReturnFocus } from './task-row'
import { NoBreak } from '@/components/ui/no-break'

const label = 'mb-1.5 block text-sm font-semibold text-gray-900'
const input = cn(kit.input, 'h-11 rounded-lg')

function MoneyField({
  id,
  text,
  value,
  onChange,
  disabled,
  invalid,
  describedBy,
  message,
}: {
  id: string
  text: string
  value: string
  onChange: (v: string) => void
  disabled?: boolean
  invalid?: boolean
  describedBy?: string
  /** The error under the field, when it is the bad one. */
  message?: React.ReactNode
}) {
  return (
    <div className="min-w-0">
      <label htmlFor={id} className={label}>
        <NoBreak>{text}</NoBreak>
      </label>
      <div className="relative">
        <span aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-base text-gray-600">
          $
        </span>
        <input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          className={cn(input, 'pl-7 tabular-nums', invalid && bad)}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
        />
      </div>
      <NoBreak>{message}</NoBreak>
    </div>
  )
}

type LineField = 'name' | 'team' | 'owner' | 'contact' | 'planned' | 'committed' | 'spent' | 'reason' | 'note'

/** Which field a server error is about (null = the whole form). */
function lineFieldFor(msg: string): LineField | null {
  if (/what the line is for/i.test(msg)) return 'name'
  if (/as the owner/i.test(msg)) return 'owner'
  if (/pick a team/i.test(msg)) return 'team'
  if (/pick a contact/i.test(msg)) return 'contact'
  if (/^spent/i.test(msg)) return 'spent'
  if (/^committed/i.test(msg)) return 'committed'
  return null
}

const AMOUNT_HELP = 'Enter amounts in dollars, like 1500 or 1500.50, up to $10,000,000.'

export type LineDialogState = { mode: 'add'; kind: 'COST' | 'INCOME' } | { mode: 'edit'; line: BudgetLineDTO } | null

/** Add a line (cost or income), or edit one. Owners and team leads see only the amounts and the note. */
export function LineDialog({
  state,
  budget,
  teams,
  onClose,
  returnFocusTo,
}: {
  state: LineDialogState
  budget: BudgetDTO
  teams: { id: string; name: string }[]
  onClose: () => void
  /** The button that opened the dialog (focus goes back there on close, Esc included). */
  returnFocusTo?: () => HTMLElement | null
}) {
  const router = useRouter()
  const id = useId()
  const open = state !== null
  const onCloseAutoFocus = useReturnFocus(open, returnFocusTo)
  const line = state?.mode === 'edit' ? state.line : null
  const kind = state?.mode === 'edit' ? state.line.kind : state?.kind ?? 'COST'
  const full = state?.mode === 'add' || line?.editScope === 'ALL'
  const teamChoices = state?.mode === 'add' ? budget.addTeams : budget.canEditAny ? teams : budget.addTeams

  const [name, setName] = useState('')
  const [teamId, setTeamId] = useState('')
  const [ownerId, setOwnerId] = useState('')
  const [contactId, setContactId] = useState('')
  const [planned, setPlanned] = useState('')
  const [committed, setCommitted] = useState('')
  const [spent, setSpent] = useState('')
  const [contingency, setContingency] = useState(false)
  const [note, setNote] = useState('')
  const [reason, setReason] = useState('')
  const f = useFieldErrors<LineField>(id)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [pending, startTransition] = useTransition()

  useEffect(() => {
    if (!open) return
    setName(line?.name ?? '')
    setTeamId(line?.teamId ?? (state?.mode === 'add' ? budget.addTeams[0]?.id ?? '' : ''))
    setOwnerId(line?.owner?.id ?? '')
    setContactId(line?.contactId ?? '')
    setPlanned(line ? centsToInput(line.plannedCents) : '')
    setCommitted(line ? centsToInput(line.committedCents) : '')
    setSpent(line ? centsToInput(line.spentCents) : '')
    setContingency(line?.isContingency ?? false)
    setNote(line?.note ?? '')
    setReason('')
    f.setErr(null)
    setConfirmRemove(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, line?.id])

  const plannedC = parseMoney(planned)
  const committedC = parseMoney(committed)
  const spentC = parseMoney(spent)
  const willAsk =
    kind === 'COST' &&
    line !== null &&
    !full &&
    committedC !== null &&
    needsApproval({ plannedCents: line.plannedCents, currentCommittedCents: line.committedCents, newCommittedCents: committedC, canApprove: false })

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    f.setErr(null)
    if (full && !name.trim()) return f.fail('name', 'Enter what the line is for.')
    if (plannedC === null) return f.fail('planned', AMOUNT_HELP)
    if (committedC === null && kind === 'COST') return f.fail('committed', AMOUNT_HELP)
    if (spentC === null) return f.fail('spent', AMOUNT_HELP)
    if (committedC === null) return f.fail(null, AMOUNT_HELP)
    if (kind === 'COST' && spentC > committedC && !willAsk) return f.fail('spent', 'Spent can’t be more than committed (committed includes what’s paid).')
    if (state?.mode === 'add' && !full) return
    startTransition(async () => {
      if (state?.mode === 'add') {
        const r = await addBudgetLine({
          planId: budget.planId,
          kind,
          name: name.trim(),
          teamId: teamId || null,
          ownerId: ownerId || null,
          contactId: kind === 'INCOME' ? contactId || null : null,
          plannedCents: plannedC,
          committedCents: kind === 'COST' ? committedC : 0,
          spentCents: spentC,
          isContingency: kind === 'COST' && budget.canEditAny ? contingency : false,
          note: note.trim() || null,
        })
        if (!r.ok) return f.fail(lineFieldFor(r.error), r.error)
      } else if (line) {
        const r = await updateBudgetLine({
          lineId: line.id,
          ...(full && {
            name: name.trim(),
            teamId: teamId || null,
            ownerId: ownerId || null,
            contactId: kind === 'INCOME' ? contactId || null : line.contactId,
            plannedCents: plannedC,
            isContingency: kind === 'COST' ? contingency : false,
          }),
          ...(kind === 'COST' && { committedCents: committedC }),
          spentCents: spentC,
          note: note.trim() || null,
          ...(willAsk && { reason: reason.trim() || undefined }),
        })
        if (!r.ok) return f.fail(lineFieldFor(r.error), r.error)
      }
      onClose()
      router.refresh()
    })
  }

  const remove = () => {
    if (!line) return
    startTransition(async () => {
      const r = await archiveBudgetLine({ lineId: line.id })
      if (!r.ok) return f.fail(null, r.error)
      onClose()
      router.refresh()
    })
  }

  const title = state?.mode === 'add' ? (kind === 'COST' ? 'Add a budget line' : 'Add income') : `Edit ${line?.name ?? 'line'}`
  const isIncome = kind === 'INCOME'

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto" onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader className="pr-10 text-left">
          <DialogTitle className="text-lg font-semibold"><NoBreak>{title}</NoBreak></DialogTitle>
          <DialogDescription className="text-sm text-gray-700">
            <NoBreak>{isIncome
              ? 'Pledged or expected is what you count on; received is what has arrived.'
              : full
                ? 'Planned is the approved amount. Committed is quotes we plan to accept and contracts, including what’s paid.'
                : `You can update committed and spent. Going over the plan of ${formatMoney(line?.plannedCents ?? 0)} needs ${firstName(budget.approver.name)}’s OK.`}</NoBreak>
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="flex min-w-0 flex-col gap-4">
          {full && (
            <>
              <div>
                <label htmlFor={`${id}-name`} className={label}>
                  <NoBreak>{isIncome ? 'Source' : 'Line'}</NoBreak>
                </label>
                <input
                  {...f.field('name')}
                  value={name}
                  maxLength={120}
                  onChange={(e) => setName(e.target.value)}
                  className={cn(input, f.err?.field === 'name' && bad)}
                />
                <NoBreak>{f.message('name')}</NoBreak>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="min-w-0">
                  <label htmlFor={`${id}-team`} className={label}>
                    Team
                  </label>
                  <select {...f.field('team')} value={teamId} onChange={(e) => setTeamId(e.target.value)} className={cn(input, f.err?.field === 'team' && bad)}>
                    {budget.canEditAny && <option value="">No team</option>}
                    {teamChoices.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                  <NoBreak>{f.message('team')}</NoBreak>
                </div>
                <div className="min-w-0">
                  <label htmlFor={`${id}-owner`} className={label}>
                    Owner
                  </label>
                  <select {...f.field('owner')} value={ownerId} onChange={(e) => setOwnerId(e.target.value)} className={cn(input, f.err?.field === 'owner' && bad)}>
                    <option value="">No owner yet</option>
                    {budget.adults.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <NoBreak>{f.message('owner')}</NoBreak>
                </div>
              </div>
              {isIncome && (
                <div>
                  <label htmlFor={`${id}-contact`} className={label}>
                    Sponsor contact (optional)
                  </label>
                  <select
                    {...f.field('contact')}
                    value={contactId}
                    onChange={(e) => setContactId(e.target.value)}
                    className={cn(input, f.err?.field === 'contact' && bad)}
                  >
                    <option value="">Not linked</option>
                    {budget.sponsorContacts.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                  <NoBreak>{f.message('contact')}</NoBreak>
                  {budget.sponsorContacts.length === 0 && <p className="mt-1 text-sm text-gray-600">No sponsor contacts on the People tab yet.</p>}
                </div>
              )}
            </>
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {(
              [
                { k: 'planned', text: isIncome ? 'Pledged / expected' : 'Planned', value: planned, set: setPlanned, disabled: !full },
                ...(isIncome ? [] : [{ k: 'committed', text: 'Committed', value: committed, set: setCommitted, disabled: false }]),
                { k: 'spent', text: isIncome ? 'Received' : 'Spent', value: spent, set: setSpent, disabled: false },
              ] as { k: LineField; text: string; value: string; set: (v: string) => void; disabled: boolean }[]
            ).map((m) => {
              const props = f.field(m.k)
              return (
                <MoneyField
                  key={m.k}
                  id={props.id}
                  text={m.text}
                  value={m.value}
                  onChange={m.set}
                  disabled={m.disabled}
                  invalid={props['aria-invalid']}
                  describedBy={props['aria-describedby']}
                  message={f.message(m.k)}
                />
              )
            })}
          </div>
          {willAsk && line && committedC !== null && (
            <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] p-3">
              <p className="text-sm font-semibold text-[#92400E]">
                <span aria-hidden="true">▲ </span>
                {formatMoney(committedC - line.plannedCents, { sign: true })} over plan: this goes to {budget.approver.name} for an OK
              </p>
              <label htmlFor={`${id}-reason`} className={cn(label, 'mt-2')}>
                Why does the line need more?
              </label>
              <textarea
                {...f.field('reason')}
                rows={2}
                maxLength={1000}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className={cn(kit.textarea, 'rounded-lg', f.err?.field === 'reason' && bad)}
              />
              <NoBreak>{f.message('reason')}</NoBreak>
            </div>
          )}
          {!isIncome && full && budget.canEditAny && (
            <label className="flex min-h-[44px] items-center gap-3 text-sm text-gray-900">
              <input type="checkbox" checked={contingency} onChange={(e) => setContingency(e.target.checked)} className="h-5 w-5" />
              This is the contingency (money held back for surprises)
            </label>
          )}
          <div>
            <label htmlFor={`${id}-note`} className={label}>
              Note (optional)
            </label>
            <input
              {...f.field('note')}
              value={note}
              maxLength={1000}
              onChange={(e) => setNote(e.target.value)}
              className={cn(input, f.err?.field === 'note' && bad)}
            />
            <NoBreak>{f.message('note')}</NoBreak>
          </div>
          {f.general()}
          <div className="flex flex-wrap items-center justify-between gap-3">
            {line && (budget.canEditAny || budget.addTeams.some((t) => t.id === line.teamId)) ? (
              confirmRemove ? (
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-sm text-gray-900">Remove this line?</span>
                  <button type="button" autoFocus onClick={remove} disabled={pending} className={cn(kit.danger, 'h-11')}>
                    Yes, remove
                  </button>
                </span>
              ) : (
                <button type="button" onClick={() => setConfirmRemove(true)} className={cn(kit.quiet, 'text-red-700 hover:bg-red-50')}>
                  Remove line
                </button>
              )
            ) : (
              <span />
            )}
            <span className="flex flex-wrap gap-3">
              <button type="button" onClick={onClose} disabled={pending} className={cn(kit.secondary, 'h-11')}>
                Cancel
              </button>
              <button type="submit" disabled={pending} className={cn(kit.primary, 'h-11')}>
                <NoBreak>{pending ? 'Saving…' : willAsk ? 'Ask for the OK' : state?.mode === 'add' ? 'Add line' : 'Save'}</NoBreak>
              </button>
            </span>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** The approver (or an admin) approves or declines a request, with an optional note. */
export function DecideDialog({
  line,
  onClose,
  returnFocusTo,
}: {
  line: BudgetLineDTO | null
  onClose: () => void
  returnFocusTo?: () => HTMLElement | null
}) {
  const router = useRouter()
  const id = useId()
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const req = line?.pending ?? null
  const onCloseAutoFocus = useReturnFocus(!!req, returnFocusTo)

  useEffect(() => {
    setNote('')
    setError(null)
  }, [req?.id])

  const decide = (approve: boolean) => {
    if (!req) return
    setError(null)
    startTransition(async () => {
      const r = await decideSpendRequest({ requestId: req.id, approve, note: note.trim() || null })
      if (!r.ok) return setError(r.error)
      onClose()
      router.refresh()
    })
  }

  return (
    <Dialog open={!!req} onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto" onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader className="pr-10 text-left">
          <DialogTitle className="text-lg font-semibold">
            {req && line ? `${formatMoney(req.overByCents, { sign: true })} over plan for ${line.name}?` : 'Spending request'}
          </DialogTitle>
          <DialogDescription className="text-sm text-gray-700">
            <NoBreak>{req && line
              ? `${req.requestedBy.name} asks to commit ${formatMoney(req.newCommittedCents)} against a plan of ${formatMoney(line.plannedCents)}. Approving sets the line’s committed figure and logs the decision.`
              : ''}</NoBreak>
          </DialogDescription>
        </DialogHeader>
        {req && (
          <div className="flex min-w-0 flex-col gap-4">
            <div className="rounded-lg bg-gray-50 p-3 text-sm text-gray-900">
              <span className="font-semibold">Their reason: </span>
              <NoBreak>{req.reason}</NoBreak>
            </div>
            <div>
              <label htmlFor={`${id}-note`} className={label}>
                Note to {firstName(req.requestedBy.name)} (optional)
              </label>
              <textarea id={`${id}-note`} rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} className={cn(kit.textarea, 'rounded-lg')} />
            </div>
            {error && (
              <p role="alert" className="text-sm font-semibold text-red-700">
                <NoBreak>{error}</NoBreak>
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-3">
              <button type="button" onClick={() => decide(false)} disabled={pending} className={cn(kit.danger, 'h-11')}>
                Decline
              </button>
              <button type="button" onClick={() => decide(true)} disabled={pending} className={cn(kit.primary, 'h-11')}>
                {pending ? 'Saving…' : 'Approve'}
              </button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

/** Admin or event lead: who approves spending over a line. Empty = the Budget team's lead, else the event lead. */
export function ApproverForm({ budget }: { budget: BudgetDTO }) {
  const router = useRouter()
  const id = useId()
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState(budget.approverSource === 'SET' ? budget.approver.id : '')
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const opener = useRef<HTMLButtonElement | null>(null)
  const select = useRef<HTMLSelectElement | null>(null)
  const wasOpen = useRef(false)

  // Opening moves focus to the choice; closing (Save, Cancel, Esc) puts it back on "Change who approves".
  useEffect(() => {
    if (open) select.current?.focus()
    else if (wasOpen.current) opener.current?.focus()
    wasOpen.current = open
  }, [open])

  if (!budget.canSetApprover) return null
  if (!open) {
    return (
      <button ref={opener} type="button" onClick={() => setOpen(true)} className={cn(kit.quiet, 'text-sm')}>
        Change who approves
      </button>
    )
  }
  return (
    <form
      className="mt-2 flex flex-col gap-2"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !pending) {
          e.preventDefault()
          setOpen(false)
        }
      }}
      onSubmit={(e) => {
        e.preventDefault()
        setError(null)
        startTransition(async () => {
          const r = await setBudgetApprover({ planId: budget.planId, approverId: value || null })
          if (!r.ok) {
            setError(r.error)
            select.current?.focus()
            return
          }
          setOpen(false)
          router.refresh()
        })
      }}
    >
      <label htmlFor={`${id}-approver`} className={label}>
        Who approves spending over a line
      </label>
      <select
        ref={select}
        id={`${id}-approver`}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-approver-err` : undefined}
        className={cn(input, error && bad)}
      >
        <option value="">The Budget team’s lead (or the event lead)</option>
        {budget.adults.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      {error && (
        <p id={`${id}-approver-err`} className="text-sm font-semibold text-red-700">
          <NoBreak>{error}</NoBreak>
        </p>
      )}
      <span className="flex flex-wrap gap-2">
        <button type="submit" disabled={pending} className={cn(kit.primary, 'h-11')}>
          {pending ? 'Saving…' : 'Save'}
        </button>
        <button type="button" onClick={() => setOpen(false)} disabled={pending} className={cn(kit.secondary, 'h-11')}>
          Cancel
        </button>
      </span>
    </form>
  )
}
