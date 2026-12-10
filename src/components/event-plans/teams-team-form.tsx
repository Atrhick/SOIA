'use client'

import { useEffect, useId, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { kit } from '@/components/ui/kit/styles'
import { addTeam, updateTeam } from '@/lib/actions/event-plans'
import { TEAM_NAME_MAX, TEAM_TEXT_MAX, teamFormProblems } from '@/lib/event-plans/plan-admin'
import type { PlanAdultDTO, PlanTeamDTO } from '@/lib/event-plans/types'
import { cn } from '@/lib/utils'
import { useReturnFocus } from './task-row'
import { nb, NoBreak } from '@/components/ui/no-break'

/**
 * "Add a team" (team = undefined) or "Edit team". Adding: admins and the event lead (addTeam). Editing: the
 * same people change everything; a team lead changes only the name and what the team owns (updateTeam checks
 * this again). The lead is an adult from the people who can be put on the plan. The team gets its own private
 * channel (lead + safeguarding lead), made by the server when the team is saved.
 */
export function TeamFormDialog({
  open,
  onClose,
  plan,
  team,
  returnFocusTo,
}: {
  open: boolean
  onClose: () => void
  plan: PlanAdultDTO
  team?: PlanTeamDTO
  /** Where focus goes when the dialog closes, if the button that opened it is gone. */
  returnFocusTo?: () => HTMLElement | null
}) {
  const router = useRouter()
  const id = useId()
  const isEdit = Boolean(team)
  const canChangeLead = plan.header.canEditPlan
  const [name, setName] = useState('')
  const [leadId, setLeadId] = useState('')
  const [adultsOnly, setAdultsOnly] = useState(false)
  const [owns, setOwns] = useState('')
  const [doesntOwn, setDoesntOwn] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const onCloseAutoFocus = useReturnFocus(open, returnFocusTo)

  useEffect(() => {
    if (!open) return
    setName(team?.name ?? '')
    setLeadId(team?.lead.id ?? '')
    setAdultsOnly(team?.adultsOnly ?? false)
    setOwns(team?.owns ?? '')
    setDoesntOwn(team?.doesntOwn ?? '')
    setError(null)
  }, [open, team])

  // Leads must be adults. The current lead stays listed even if they are no longer in the pool.
  const adults = plan.assignable.filter((p) => !p.isMinor)
  const leadChoices = team && !adults.some((p) => p.id === team.lead.id) ? [{ id: team.lead.id, name: team.lead.name, isMinor: false }, ...adults] : adults
  const hasMinor = team?.members.some((m) => m.isMinor) ?? false
  const otherNames = plan.teams.filter((t) => t.id !== team?.id).map((t) => t.name)

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const problems = teamFormProblems({ name, leadId, owns, doesntOwn }, otherNames, { needsLead: canChangeLead })
    if (problems.length) return setError(problems.join(' '))
    setError(null)
    startTransition(async () => {
      if (team) {
        const r = await updateTeam({
          teamId: team.id,
          name: name.trim(),
          owns: owns.trim(),
          doesntOwn: doesntOwn.trim(),
          ...(canChangeLead ? { leadId, adultsOnly } : {}),
        })
        if (!r.ok) return setError(r.error)
        onClose()
        router.refresh()
        return
      }
      const r = await addTeam({ planId: plan.header.planId, name: name.trim(), leadId, adultsOnly, owns: owns.trim(), doesntOwn: doesntOwn.trim() })
      if (!r.ok) {
        // The team may be saved even when its channel could not be set up: show the new team with the message.
        if (/^Saved, but|channels/i.test(r.error)) router.refresh()
        return setError(r.error)
      }
      onClose()
      const teamId = r.data?.teamId
      if (teamId) router.push(`${plan.header.basePath}/teams?team=${teamId}`, { scroll: false })
      router.refresh()
    })
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto" onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader className="pr-10 text-left">
          <DialogTitle className="text-lg font-semibold">{isEdit ? `Edit team · ${team?.name}` : 'Add a team'}</DialogTitle>
          <DialogDescription className="text-sm text-gray-700">
            <NoBreak>{isEdit
              ? canChangeLead
                ? 'Change the name, the lead and what the team owns. A new lead joins the team and its channel.'
                : 'Change the name and what the team owns. Only the event lead or an admin can change the lead.'
              : 'Each team has one adult lead. The team gets its own private channel with the lead and the safeguarding lead; members join it as they are added.'}</NoBreak>
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="flex min-w-0 flex-col gap-4">
          <div>
            <label htmlFor={`${id}-name`} className="mb-1.5 block text-sm font-semibold text-gray-900">
              Team name
            </label>
            <input
              id={`${id}-name`}
              value={name}
              maxLength={TEAM_NAME_MAX}
              onChange={(e) => setName(e.target.value)}
              placeholder="For example: Hospitality"
              className={cn(kit.input, 'h-11 rounded-lg')}
            />
          </div>
          {canChangeLead ? (
            <div>
              <label htmlFor={`${id}-lead`} className="mb-1.5 block text-sm font-semibold text-gray-900">
                Team lead (an adult)
              </label>
              <select id={`${id}-lead`} value={leadId} onChange={(e) => setLeadId(e.target.value)} className={cn(kit.input, 'h-11 rounded-lg')}>
                <option value="">Choose a person</option>
                {leadChoices.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-[13px] text-gray-600">Owns the team&apos;s tasks until they hand them out. Leads must be 18 or over.</p>
            </div>
          ) : (
            <p className="text-sm text-gray-700">Lead: {team?.lead.name}</p>
          )}
          {canChangeLead && (
            <label className="flex min-h-[44px] items-start gap-3 text-sm text-gray-900">
              <input
                type="checkbox"
                checked={adultsOnly}
                disabled={hasMinor && !adultsOnly}
                onChange={(e) => setAdultsOnly(e.target.checked)}
                className="mt-0.5 h-5 w-5 flex-none"
              />
              <span className="min-w-0">
                <span className="block font-medium">Adults only</span>
                <span className="block text-[13px] text-gray-600">
                  {hasMinor && !adultsOnly
                    ? nb('Someone under 18 is on this team. Move them to another team first.')
                    : nb('For teams that hold contacts or money. Under-18s can’t be added.')}
                </span>
              </span>
            </label>
          )}
          <div>
            <label htmlFor={`${id}-owns`} className="mb-1.5 block text-sm font-semibold text-gray-900">
              What it owns
            </label>
            <textarea
              id={`${id}-owns`}
              rows={2}
              value={owns}
              maxLength={TEAM_TEXT_MAX}
              onChange={(e) => setOwns(e.target.value)}
              placeholder="For example: Food, drinks and the welcome desk"
              className={cn(kit.textarea, 'rounded-lg')}
            />
          </div>
          <div>
            <label htmlFor={`${id}-not`} className="mb-1.5 block text-sm font-semibold text-gray-900">
              What it doesn&apos;t own (optional)
            </label>
            <textarea
              id={`${id}-not`}
              rows={2}
              value={doesntOwn}
              maxLength={TEAM_TEXT_MAX}
              onChange={(e) => setDoesntOwn(e.target.value)}
              placeholder="For example: Paying the caterer (Budget)"
              className={cn(kit.textarea, 'rounded-lg')}
            />
          </div>
          {error && (
            <p role="alert" className="text-sm font-semibold text-red-700">
              <NoBreak>{error}</NoBreak>
            </p>
          )}
          <div className="flex flex-wrap gap-3">
            <button type="submit" disabled={pending} className={cn(kit.primary, 'h-11')}>
              {pending ? 'Saving…' : isEdit ? 'Save team' : 'Add team'}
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
