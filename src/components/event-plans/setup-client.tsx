'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { createPlanFromEvent } from '@/lib/actions/event-plans'
import { TimeZoneSelect } from '@/components/get-involved/time-zone-select'
import { PLAN_DEFAULT_ZONE } from '@/lib/event-plans/dates'
import type { PlanKindValue, SafeguardingLeadOption } from '@/lib/event-plans/types'
import { cn } from '@/lib/utils'
import { daysToGoWords, fmtDay, plural } from './overview-format'
import type { SavedSetupOption } from '@/lib/event-plans/saved-templates'
import { SavedTemplatesPicker, savedExtrasLine, savedSetupTemplate } from './saved-templates-picker'
import { nb, NoBreak } from '@/components/ui/no-break'

export type SetupTemplate = {
  kind: PlanKindValue
  label: string
  blurb: string
  /** offsets: each task's days from the event day (-150 = 150 days before). */
  teams: { key: string; name: string; owns: string; doesntOwn: string; tasks: number; offsets: number[]; adultsOnly: boolean }[]
  tasks: number
  milestones: number
}

export type SetupData = {
  event: { id: string; name: string; eventDay: string; location: string | null; existingPlanId: string | null }
  /**
   * name = profile name, or "Admin team"/"Team member" for a nameless login; role = "Admin", "Coach, Ambassador"...;
   * label = "Name · Role", plus a number (or, for admins only, the email) when two share both. No email field (N5).
   */
  adults: { id: string; name: string; role: string; label: string }[]
  templates: SetupTemplate[]
  /** Phase 3: saved templates (admins only). Empty or missing = no "Saved" group. */
  saved?: SavedSetupOption[]
}

type TeamChoice = { include: boolean; leadId: string }

const card = 'rounded-xl border border-gray-200 bg-white p-5'
const field =
  'min-h-[44px] w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-primary-700 focus:outline-none focus:ring-2 focus:ring-primary-200'
const stepTag = 'font-semibold text-primary-700'
const PICK = 'Choose a person'

function PeopleOptions({ adults }: { adults: SetupData['adults'] }) {
  return (
    <>
      <option value="">{PICK}</option>
      {adults.map((a) => (
        <option key={a.id} value={a.id}>
          {a.label}
        </option>
      ))}
    </>
  )
}

/**
 * The chosen person in full under a picker: a closed select cuts long labels, so the whole label is repeated
 * here, wrapping as needed (name in bold, the rest after it).
 */
function ChosenPerson({ adults, id }: { adults: SetupData['adults']; id: string }) {
  const a = id ? adults.find((x) => x.id === id) : undefined
  if (!a) return null
  const rest = a.label.startsWith(a.name) ? a.label.slice(a.name.length) : ` · ${a.label}`
  return (
    <p className="mt-1 break-words text-[13px] text-gray-900 [overflow-wrap:anywhere]">
      <span className="font-medium">{a.name}</span>
      <span className="text-gray-600">{rest}</span>
    </p>
  )
}

/** "in 37 days", "tomorrow", "today". */
function inDays(n: number): string {
  if (n === 0) return 'today'
  if (n === 1) return 'tomorrow'
  return `in ${n} days`
}

function initialTeams(t: SetupTemplate | undefined): Record<string, TeamChoice> {
  const out: Record<string, TeamChoice> = {}
  for (const team of t?.teams ?? []) out[team.key] = { include: true, leadId: '' }
  return out
}

/** /admin/events/[eventId]/plan/new (PlanSetup.dc.html): template, date + leads, teams. */
export function SetupClient({
  data,
  daysToGo,
  safeguardingChoices,
  basePath = '/admin',
  defaultEventLeadId = '',
}: {
  data: SetupData
  daysToGo: number
  /** P3-14 (coach set-up): only approved safeguarding leads are offered. Omitted = every adult, as before. */
  safeguardingChoices?: SafeguardingLeadOption[]
  /** '/admin' or '/coach': where the back links and the new plan live. */
  basePath?: string
  /** P3-14: the coach is the event lead by default. */
  defaultEventLeadId?: string
}) {
  const router = useRouter()
  const first = data.templates.find((t) => t.kind === 'CONFERENCE') ?? data.templates[0]
  const [kind, setKind] = useState<PlanKindValue>(first?.kind ?? 'BLANK')
  const [eventLeadId, setEventLeadId] = useState(defaultEventLeadId)
  const [safeguardingLeadId, setSafeguardingLeadId] = useState('')
  const [timeZone, setTimeZone] = useState(PLAN_DEFAULT_ZONE)
  const [teams, setTeams] = useState<Record<string, TeamChoice>>(() => initialTeams(first))
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Phase 3: a saved template picked in step 1 (null = a built-in one).
  const [savedId, setSavedId] = useState<string | null>(null)
  const savedPick = savedId ? data.saved?.find((s) => s.id === savedId) : undefined

  const template = savedPick ? savedSetupTemplate(savedPick) : data.templates.find((t) => t.kind === kind)
  const included = (template?.teams ?? []).filter((t) => teams[t.key]?.include)
  const missingLeads = included.filter((t) => !teams[t.key]?.leadId)
  const taskCount = included.reduce((n, t) => n + t.tasks, 0)
  const togo = daysToGoWords(daysToGo)
  const isPast = daysToGo < 0
  // Tasks due before today would start overdue: offset < -daysToGo.
  const offsets = included.flatMap((t) => t.offsets)
  const earliest = offsets.length > 0 ? Math.min(...offsets) : 0
  const tooSoon = !isPast && offsets.length > 0 && -earliest > daysToGo
  const startOverdue = tooSoon ? offsets.filter((o) => o < -daysToGo).length : 0

  const problems = useMemo(() => {
    const p: string[] = []
    if (!eventLeadId) p.push('Choose the event lead (step 2).')
    for (const t of missingLeads) p.push(`Choose a lead for ${t.name} (step 3).`)
    return p
  }, [eventLeadId, missingLeads])

  const pickTemplate = (k: PlanKindValue) => {
    setSavedId(null)
    setKind(k)
    setTeams(initialTeams(data.templates.find((t) => t.kind === k)))
  }

  const pickSaved = (s: SavedSetupOption) => {
    setSavedId(s.id)
    setKind(s.kind)
    setTeams(initialTeams(savedSetupTemplate(s)))
  }

  const setTeam = (key: string, patch: Partial<TeamChoice>) =>
    setTeams((prev) => ({ ...prev, [key]: { ...(prev[key] ?? { include: true, leadId: '' }), ...patch } }))

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setTried(true)
    setError(null)
    if (isPast || !template || problems.length > 0) return
    setBusy(true)
    try {
      const res = await createPlanFromEvent({
        eventId: data.event.id,
        kind,
        savedTemplateId: savedPick ? savedPick.id : null,
        eventLeadId,
        safeguardingLeadId: safeguardingLeadId || null,
        timeZone,
        teams: template.teams.map((t) => ({
          key: t.key,
          include: teams[t.key]?.include ?? false,
          leadId: teams[t.key]?.include ? teams[t.key]?.leadId ?? '' : '',
        })),
      })
      if (!res.ok) {
        setError(res.error)
        setBusy(false)
        return
      }
      const planId = res.data?.planId
      router.push(planId ? `${basePath}/plans/${planId}` : `${basePath}/plans`)
    } catch {
      setError('Could not create the plan. Please try again.')
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} noValidate className="flex min-w-0 flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <nav aria-label="Breadcrumb" className="text-[13px] text-gray-600">
            <Link href={`${basePath}/events`} className="inline-flex min-h-[44px] items-center text-primary-700 underline underline-offset-2 hover:text-primary-900">Events</Link>
            <span aria-hidden="true"> / </span>
            <span className="break-words">{data.event.name}</span>
            <span aria-hidden="true"> / </span>
            Plan this event
          </nav>
          <h1 className="mt-2 text-2xl font-semibold text-gray-900">Plan this event</h1>
          <p className="mt-1 text-sm text-gray-600">Three quick steps. You can change everything later.</p>
        </div>
        <ul className="flex flex-wrap gap-2 text-[13px]" aria-label="About this event">
          <li className="rounded-full bg-gray-100 px-2.5 py-1 text-gray-700">{data.event.name}</li>
          <li className="rounded-full bg-gray-100 px-2.5 py-1 text-gray-700">
            {fmtDay(data.event.eventDay, { year: true })}
            <NoBreak>{data.event.location ? ` · ${data.event.location}` : ''}</NoBreak>
          </li>
          <li className="rounded-full bg-primary-50 px-2.5 py-1 font-medium text-primary-900">
            {togo.big === 'Today' ? 'Event day is today' : `${togo.big} ${togo.small}`}
          </li>
        </ul>
      </div>

      {isPast ? (
        <section role="alert" className="rounded-xl border border-red-200 bg-red-50 p-5 text-sm text-red-800" aria-labelledby="past-h">
          <h2 id="past-h" className="text-base font-semibold text-red-800">
            <span aria-hidden="true">▲ </span>This event has already happened
          </h2>
          <p className="mt-1">
            It was on {fmtDay(data.event.eventDay, { year: true })}, {plural(-daysToGo, 'day')} ago. A plan can only be made for an
            event that is today or still to come, otherwise every task would start overdue.
          </p>
          <p className="mt-1">If it is happening again, change the event&apos;s date on the Events page first.</p>
          <Link
            href={`${basePath}/events`}
            className="mt-3 inline-flex min-h-[44px] items-center justify-center rounded-lg border border-gray-300 bg-white px-4 text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            Back to events
          </Link>
        </section>
      ) : (
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex min-w-0 flex-col gap-5">
          {/* Step 1 */}
          <fieldset className={card}>
            <legend className="sr-only">Step 1 of 3: Choose a template</legend>
            <p aria-hidden="true" className="mb-3 text-base font-semibold text-gray-900">
              <span className={stepTag}>Step 1 of 3</span> · Choose a template
            </p>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              {data.templates.map((t) => {
                const checked = !savedPick && t.kind === kind
                return (
                  <label
                    key={t.kind}
                    className={cn(
                      'flex min-h-[44px] cursor-pointer gap-3 rounded-lg border-2 p-3.5',
                      checked ? 'border-primary-700 bg-primary-50' : 'border-gray-200 bg-white hover:border-gray-300'
                    )}
                  >
                    <input
                      type="radio"
                      name="template"
                      value={t.kind}
                      checked={checked}
                      onChange={() => pickTemplate(t.kind)}
                      className="mt-1 h-4 w-4 flex-none"
                    />
                    <span className="flex min-w-0 flex-col gap-1">
                      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 font-semibold text-gray-900">
                        <NoBreak>{t.label}</NoBreak>
                        {t.kind === 'CONFERENCE' && (
                          <span className="rounded-full bg-primary-100 px-2 py-0.5 text-xs font-medium text-primary-900">Suggested</span>
                        )}
                      </span>
                      <span className="text-[13px] text-gray-600">
                        {t.teams.length > 0
                          ? `${plural(t.teams.length, 'team')} · ${plural(t.tasks, 'task')} · ${plural(t.milestones, 'milestone')}`
                          : `No teams or tasks · ${plural(t.milestones, 'milestone')}`}
                      </span>
                      <span className="text-[13px] text-gray-600">{t.blurb}</span>
                    </span>
                  </label>
                )
              })}
            </div>
            <SavedTemplatesPicker saved={data.saved} savedId={savedPick ? savedPick.id : null} onPick={pickSaved} />
          </fieldset>

          {/* Step 2 */}
          <section className={card} aria-labelledby="step2-h">
            <h2 id="step2-h" className="mb-3 text-base font-semibold text-gray-900">
              <span className={stepTag}>Step 2 of 3</span> · Confirm the date and leads
            </h2>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="min-w-0">
                <div className="mb-1 text-sm font-medium text-gray-700" id="event-date-label">Event date</div>
                <div aria-labelledby="event-date-label" className="flex min-h-[44px] items-center rounded-lg border border-gray-200 bg-gray-50 px-3 text-sm text-gray-900">
                  {fmtDay(data.event.eventDay, { year: true })}
                </div>
                <p className="mt-1 text-[13px] text-gray-600">From the event. If it moves, every task date moves with it.</p>
              </div>
              <div className="min-w-0">
                <label htmlFor="event-lead" className="mb-1 block text-sm font-medium text-gray-700">Event lead</label>
                <select
                  id="event-lead"
                  value={eventLeadId}
                  onChange={(e) => setEventLeadId(e.target.value)}
                  className={field}
                  aria-invalid={tried && !eventLeadId ? true : undefined}
                  aria-describedby="event-lead-hint"
                >
                  <PeopleOptions adults={data.adults} />
                </select>
                <ChosenPerson adults={data.adults} id={eventLeadId} />
                <p id="event-lead-hint" className={cn('mt-1 text-[13px]', tried && !eventLeadId ? 'text-red-700' : 'text-gray-600')}>
                  <NoBreak>{tried && !eventLeadId ? '▲ Choose the event lead' : nb('Sees the whole plan and runs the weekly check-in.')}</NoBreak>
                </p>
              </div>
              <div className="min-w-0">
                <label htmlFor="sg-lead" className="mb-1 block text-sm font-medium text-gray-700">Safeguarding lead</label>
                <select
                  id="sg-lead"
                  value={safeguardingLeadId}
                  onChange={(e) => setSafeguardingLeadId(e.target.value)}
                  className={field}
                  aria-describedby="sg-lead-hint"
                >
                  {safeguardingChoices ? (
                    <>
                      <option value="">{safeguardingChoices.length ? PICK : 'No one to choose yet'}</option>
                      {safeguardingChoices.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.name}
                        </option>
                      ))}
                    </>
                  ) : (
                    <PeopleOptions adults={data.adults} />
                  )}
                </select>
                {!safeguardingChoices && <ChosenPerson adults={data.adults} id={safeguardingLeadId} />}
                {safeguardingChoices && safeguardingChoices.length === 0 && (
                  <p className="mt-1 text-[13px] text-amber-700">
                    <span aria-hidden="true">◆ </span>No one is approved as a safeguarding lead yet. Ask an admin.
                  </p>
                )}
                <p id="sg-lead-hint" className="mt-1 text-[13px] text-gray-600">
                  {safeguardingChoices
                    ? nb('Only people an admin has approved are listed. You can choose later, but no one under 18 can join or sign up until one is set.')
                    : nb('You can choose later. Needed before anyone under 18 joins a team. Joins every channel with an under-18.')}
                </p>
              </div>
              <div className="min-w-0 md:col-span-2">
                <label htmlFor="plan-zone" className="mb-1 block text-sm font-medium text-gray-700">Time zone</label>
                <TimeZoneSelect id="plan-zone" value={timeZone} onChange={setTimeZone} className={cn(field, 'md:max-w-md')} />
                <p id="plan-zone-hint" className="mt-1 text-[13px] text-gray-600"><NoBreak>Check-in</NoBreak> and <NoBreak>run-of-show</NoBreak> times show in this zone.</p>
              </div>
            </div>
            <p className="mt-3 text-[13px] text-gray-600">Only adults are listed: leads must be 18 or over.</p>
          </section>

          {/* Step 3 */}
          <section className={card} aria-labelledby="step3-h">
            <h2 id="step3-h" className="text-base font-semibold text-gray-900">
              <span className={stepTag}>Step 3 of 3</span> · Teams
            </h2>
            <p className="mt-1 text-sm text-gray-600">
              Each team has one lead, who owns its tasks until they hand them out. Leads must be adults.
            </p>
            {!template || template.teams.length === 0 ? (
              <p className="mt-3 text-sm text-gray-600">This template has no teams. Once the plan is created, add your own on its Teams &amp; tasks tab with &quot;Add a team&quot;.</p>
            ) : (
              <>
                <ul className="mt-3 flex flex-col divide-y divide-gray-100 rounded-lg border border-gray-200">
                  {template.teams.map((t) => {
                    const choice = teams[t.key] ?? { include: true, leadId: '' }
                    const leadMissing = tried && choice.include && !choice.leadId
                    const cbId = `team-${t.key}`
                    const errId = `team-${t.key}-err`
                    return (
                      <li key={t.key} className="flex flex-col gap-3 p-3.5 lg:flex-row lg:items-start lg:justify-between">
                        <label htmlFor={cbId} className="flex min-h-[44px] min-w-0 flex-1 cursor-pointer gap-3">
                          <input
                            id={cbId}
                            type="checkbox"
                            checked={choice.include}
                            onChange={(e) => setTeam(t.key, { include: e.target.checked })}
                            className="mt-1 h-5 w-5 flex-none"
                          />
                          <span className="flex min-w-0 flex-col gap-0.5">
                            <span className="font-semibold text-gray-900">
                              {t.name}
                              <span className="ml-2 text-[13px] font-normal text-gray-600">{plural(t.tasks, 'task')}</span>
                            </span>
                            <span className="text-[13px] text-gray-700">Owns: {t.owns}</span>
                            <span className="text-[13px] text-gray-600">Doesn&apos;t own: {t.doesntOwn}</span>
                            {t.adultsOnly && <span className="text-[13px] text-gray-600">Adults only</span>}
                          </span>
                        </label>
                        <div className="w-full min-w-0 lg:w-80 lg:flex-none">
                          <label htmlFor={`${cbId}-lead`} className="sr-only">Lead for {t.name}</label>
                          <select
                            id={`${cbId}-lead`}
                            value={choice.leadId}
                            disabled={!choice.include}
                            onChange={(e) => setTeam(t.key, { leadId: e.target.value })}
                            className={cn(field, !choice.include && 'opacity-60', leadMissing && 'border-red-700')}
                            aria-invalid={leadMissing ? true : undefined}
                            aria-describedby={leadMissing ? errId : undefined}
                          >
                            <PeopleOptions adults={data.adults} />
                          </select>
                          {choice.include && <ChosenPerson adults={data.adults} id={choice.leadId} />}
                          {leadMissing && (
                            <p id={errId} className="mt-1 text-[13px] text-red-700">▲ Choose one lead for this team</p>
                          )}
                        </div>
                      </li>
                    )
                  })}
                </ul>
                <p className="mt-3 text-sm text-gray-700">
                  {plural(included.length, 'team')} · {plural(taskCount, 'task')}
                </p>
              </>
            )}
          </section>
        </div>

        <div className="flex min-w-0 flex-col gap-5">
          <section className={`${card} flex flex-col gap-3 text-sm`} aria-labelledby="sum-h">
            <h2 id="sum-h" className="text-base font-semibold text-gray-900">What will be created</h2>
            <div>
              <div className="font-medium text-gray-900">
                {included.length > 0 ? `${plural(included.length, 'team')}, one lead each` : 'No teams yet'}
              </div>
              {missingLeads.length > 0 && (
                <div className="text-[13px] text-amber-700">
                  <span aria-hidden="true">◆ </span>
                  <NoBreak>{missingLeads.length === 1 ? `${missingLeads[0].name} still needs a lead` : `${missingLeads.length} teams still need a lead`}</NoBreak> (step 3)
                </div>
              )}
            </div>
            <div>
              <div className="font-medium text-gray-900">{plural(taskCount, 'task')}, each with one owner</div>
              <div className="text-[13px] text-gray-600">
                Dates are counted back from {fmtDay(data.event.eventDay)}. Each task starts with its team lead.
              </div>
              {tooSoon && (
                <div className="mt-2 rounded-lg bg-amber-50 px-3 py-2.5 text-[13px] text-amber-800">
                  <span aria-hidden="true">◆ </span>
                  The event is {inDays(daysToGo)}, sooner than this template expects (its first tasks are due{' '}
                  {plural(-earliest, 'day')} before the event).{' '}
                  {startOverdue} of {plural(offsets.length, 'task')} would start overdue, so check those dates first or leave out
                  teams you don&apos;t need.
                </div>
              )}
            </div>
            <div>
              <div className="font-medium text-gray-900">{plural(template?.milestones ?? 0, 'milestone')}</div>
              <div className="text-[13px] text-gray-600">Including the event day and a debrief. See them on the Timeline once created.</div>
            </div>
            {savedPick && savedExtrasLine(savedPick) && (
              <div>
                <div className="font-medium text-gray-900">From the saved template</div>
                <div className="text-[13px] text-gray-600">
                  <NoBreak>{savedExtrasLine(savedPick)}</NoBreak>. <NoBreak>Run-of-show</NoBreak> rows start as a draft, on point = the team lead or &quot;Not assigned&quot;.
                </div>
              </div>
            )}
            <div>
              <div className="font-medium text-gray-900">Plan channel and team channels</div>
              <div className="text-[13px] text-gray-600">
                A plan channel for the adults on the plan, and a channel for each team. <NoBreak>Under-18s</NoBreak> see only their own team&apos;s channel.
              </div>
            </div>
            <div>
              <div className="font-medium text-gray-900">Files</div>
              <div className="text-[13px] text-gray-600">A shared place for the plan&apos;s files.</div>
            </div>
          </section>

          <section className="rounded-xl border border-gray-200 bg-gray-50 p-5 text-sm text-gray-700" aria-labelledby="sg-h">
            <h2 id="sg-h" className="font-semibold text-gray-900">Safeguarding</h2>
            <p className="mt-1">
              <NoBreak>Under-18</NoBreak> members only see their own tasks and their team&apos;s channel. No one&apos;s contact details are shown to
              them, and an adult is named as their supervisor on the day.
            </p>
          </section>

          {tried && problems.length > 0 && (
            <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              <ul className="list-inside list-disc">
                {problems.map((p) => <li key={p}>{p}</li>)}
              </ul>
            </div>
          )}
          {error && (
            <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"><NoBreak>{error}</NoBreak></div>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={busy}
              className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-primary-700 px-5 text-sm font-semibold text-white hover:bg-primary-800 disabled:opacity-60"
            >
              <NoBreak>{busy ? 'Creating...' : 'Create plan'}</NoBreak>
            </button>
            <Link
              href={`${basePath}/events`}
              className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-gray-300 bg-white px-4 text-sm font-medium text-gray-700 hover:bg-gray-50"
            >
              Cancel
            </Link>
          </div>
        </div>
      </div>
      )}
    </form>
  )
}
