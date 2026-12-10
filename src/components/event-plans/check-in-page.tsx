import Link from 'next/link'
import type { PlanAdultDTO, PlanTaskDTO } from '@/lib/event-plans/types'
import { PlanShell } from './plan-shell'
import { guardPlanPage, type PlanRouteRole } from './overview-page'
import { CheckInDecisions, CheckInNotes, CheckInSettings, TeamUpdates } from './check-in-client'
import { fmtPlanClock, fmtPlanTime } from '@/lib/event-plans/dates'
import {
  addTaskProps,
  canLogDecision,
  daysBetween,
  firstName,
  fmtDay,
  fmtIsoInZone,
  headerZone,
  myTasksPath,
  plural,
  teamHref,
  todayFromHeader,
  waitingWords,
  weekdayLong,
} from './overview-format'
import { NoBreak } from '@/components/ui/no-break'

/**
 * "You are waiting on Jordan for 3 days", "Casey can't start until "Shortlist venues" is done".
 * waitingWords gives the words after the subject; "can't start" reads without "is"/"are".
 */
function waitSentence(subject: string, t: PlanTaskDTO): string {
  // waitingWords says "for 0 days" on the first day: say "since today" instead.
  const w = (waitingWords(t) ?? 'waiting on someone').replace(/ for 0 days$/, ' since today')
  if (!w.startsWith('waiting')) return `${subject} ${w}`
  return `${subject} ${subject === 'You' ? 'are' : 'is'} ${w}`
}

/** "6 days overdue", "1 day overdue", "Due today" (the same form as the other plan pages). */
function overdueWords(dueDay: string, today: string): string {
  const n = daysBetween(dueDay, today)
  return n <= 0 ? 'Due today' : `${plural(n, 'day')} overdue`
}

type CheckInNotesDTO = { heldOn: string; notes: string | null; postedAt: string | null }

/**
 * Extras the loader puts beside CheckInDTO (types.ts is not ours): the shown check-in's own saved notes,
 * whatever its date, and the "Decided by" choices ("Name · Role"; a number, or for admins and FULL viewers the email, only when two share both).
 */
function checkInExtras(plan: PlanAdultDTO): { current: CheckInNotesDTO | null; decisionPeople: { id: string; label: string }[] } {
  const c = plan.checkIn as PlanAdultDTO['checkIn'] & { current?: CheckInNotesDTO | null; decisionPeople?: { id: string; label: string }[] }
  return { current: c.current ?? null, decisionPeople: c.decisionPeople ?? [] }
}

/** "for 3 days", "since today" (never "0 days"). */
function waitedFor(days: number): string {
  return days <= 0 ? 'since today' : `for ${plural(days, 'day')}`
}

/** How many overdue tasks the agenda lists before "and N more". */
const AGENDA_TASKS_SHOWN = 3

const card = 'rounded-xl border border-gray-200 bg-white'
const openBtn =
  'inline-flex min-h-[44px] flex-none items-center justify-center rounded-lg border border-gray-300 bg-white px-3.5 text-sm font-medium text-gray-700 hover:bg-gray-50'

/** /{role}/plans/[planId]/check-in (CheckIn.dc.html). */
export async function CheckInPage({ role, planId }: { role: PlanRouteRole; planId: string }) {
  const { viewer, plan } = await guardPlanPage(role, planId, { sub: '/check-in' })
  if (plan.kind === 'minor') return null // guardPlanPage already redirected; keeps TypeScript narrow

  return (
    <PlanShell header={plan.header} current="check-in" addTask={addTaskProps(plan)} readOnly={viewer.isImpersonating}>
      <div className="flex min-w-0 flex-col gap-5">
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
          <NextCheckIn plan={plan} />
          <WaitingLists plan={plan} />
        </div>
        <TeamUpdates
          planId={plan.header.planId}
          updates={plan.checkIn.updates}
          teams={plan.teams.map((t) => ({
            id: t.id,
            canEdit: t.canEdit,
            statusSetAt: t.statusSetAt,
            statusSetBy: t.statusSetBy?.name ?? null,
            overdue: t.overdue,
          }))}
          updateBy={fmtIsoInZone(plan.checkIn.updateBy, headerZone(plan.header))}
        />
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
          <Agenda plan={plan} />
          <CheckInDecisions
            planId={plan.header.planId}
            decisions={plan.decisions}
            canLog={canLogDecision(plan)}
            teams={(plan.header.canEditPlan ? plan.teams : plan.teams.filter((t) => t.canEdit)).map((t) => ({ id: t.id, name: t.name }))}
            wholePlanAllowed={plan.header.canEditPlan}
            people={checkInExtras(plan).decisionPeople.map((p) => ({ id: p.id, name: p.label }))}
            today={todayFromHeader(plan.header)}
          />
        </div>
      </div>
    </PlanShell>
  )
}

function NextCheckIn({ plan }: { plan: PlanAdultDTO }) {
  const c = plan.checkIn
  const zone = headerZone(plan.header)
  const today = todayFromHeader(plan.header)
  const inDays = daysBetween(today, c.nextOn)
  const when = inDays <= 0 ? 'Today' : inDays === 1 ? 'Tomorrow' : `In ${inDays} days`
  const isZoom = c.link ? /zoom\./i.test(c.link) : false
  const updated = c.updates.filter((u) => u.updated).length
  const total = c.updates.length
  return (
    <section className={`${card} flex min-w-0 flex-col gap-4 p-5`} aria-labelledby="next-h">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1.5">
          <p className="text-[13px] font-semibold text-primary-700">
            Next <NoBreak>check-in</NoBreak> · a recurring meeting, every <NoBreak>{weekdayLong(c.nextOn)}</NoBreak>
          </p>
          <h2 id="next-h" className="text-xl font-semibold text-gray-900">
            Weekly <NoBreak>check-in</NoBreak> · {fmtPlanTime(c.time, zone, c.nextOn)}
            <NoBreak>{c.link ? (isZoom ? ' · Zoom' : ' · online') : ''}</NoBreak>
          </h2>
          <p className="text-sm text-gray-600">
            <NoBreak>{when}</NoBreak> · all team leads · <NoBreak>{plan.header.eventLead.name}</NoBreak> runs it · notes go to the plan channel the same evening
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {c.link ? (
            <a href={c.link} target="_blank" rel="noopener noreferrer" className={`${openBtn} gap-2`}>
              <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="2" y="6" width="14" height="12" rx="2" />
                <path d="M16 10l6-3v10l-6-3" />
              </svg>
              {isZoom ? 'Join on Zoom' : 'Join the call'}
              <span className="sr-only">(opens in a new tab)</span>
            </a>
          ) : (
            <span className="text-sm text-gray-600">No meeting link yet</span>
          )}
          {plan.header.canEditPlan && (
            <a
              href="#notes"
              className="inline-flex min-h-[44px] items-center rounded-lg bg-primary-700 px-4 text-sm font-semibold text-white hover:bg-primary-800"
            >
              <span>Run the <NoBreak>check-in</NoBreak></span>
            </a>
          )}
        </div>
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="rounded-lg border border-primary-200 bg-primary-50 px-3.5 py-3 text-sm text-primary-900">
          <div className="font-semibold">
            Leads: update your team by <span className="whitespace-nowrap">{fmtIsoInZone(c.updateBy, zone)}</span>
          </div>
          <div className="mt-1">
            {updated} of {plural(total, 'team')} updated so far.
          </div>
        </div>
        <div className="rounded-lg border border-gray-200 bg-gray-50 px-3.5 py-3 text-sm text-gray-700">
          <div className="font-semibold">How it works</div>
          <div className="mt-1">
            Leads post a short update below. The agenda builds itself from the plan, so the call is only about what needs people.
          </div>
        </div>
      </div>
      <div className="mt-auto flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-gray-200 pt-1 text-sm text-gray-600">
        {c.last ? (
          <>
            <span>
              <span className="font-semibold text-gray-900">Last <NoBreak>check-in</NoBreak>:</span> {fmtDay(c.last.heldOn)}
              <NoBreak>{c.last.postedAt ? ' · notes posted to the plan channel' : c.last.notes ? ' · notes saved' : ' · no notes'}</NoBreak>
            </span>
            {c.last.notes && (
              <details className="w-full">
                <summary className="flex min-h-[44px] cursor-pointer items-center font-medium text-primary-700">
                  Read the last notes
                </summary>
                <p className="whitespace-pre-wrap break-words pb-3 text-gray-800"><NoBreak>{c.last.notes}</NoBreak></p>
              </details>
            )}
          </>
        ) : (
          <span className="py-3">No <NoBreak>check-in</NoBreak> held yet.</span>
        )}
      </div>
      {plan.header.canEditPlan && (
        <CheckInSettings
          planId={plan.header.planId}
          weekday={new Date(`${c.nextOn}T00:00:00Z`).getUTCDay()}
          time={c.time}
          timeZone={zone}
          link={c.link}
        />
      )}
    </section>
  )
}

function WaitItem({ t, line, href }: { t: PlanTaskDTO; line: string; href: string }) {
  return (
    <li className="flex items-center justify-between gap-3 rounded-lg border border-gray-200 px-3 py-2.5">
      <div className="min-w-0">
        <div className="text-sm font-medium text-gray-900"><NoBreak>{t.title}</NoBreak></div>
        <div className="text-[13px] text-amber-700">
          <span aria-hidden="true">◷ </span>
          <NoBreak>{line}</NoBreak>
        </div>
      </div>
      <Link href={href} className={openBtn}>
        Open<span className="sr-only"> <NoBreak>{t.title}</NoBreak></span>
      </Link>
    </li>
  )
}

function WaitingLists({ plan }: { plan: PlanAdultDTO }) {
  const { waitingOnViewer, viewerWaitingOn } = plan.checkIn
  const base = plan.header.basePath
  return (
    <section className={`${card} flex min-w-0 flex-col gap-3 p-5`} aria-labelledby="wait-h">
      <h2 id="wait-h" className="text-base font-semibold text-gray-900">Waiting on you</h2>
      {waitingOnViewer.length === 0 ? (
        <p className="text-sm text-gray-600">No one is waiting on you. Nice.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {waitingOnViewer.map((t) => (
            <WaitItem
              key={t.id}
              t={t}
              href={teamHref(base, t.teamId)}
              line={`${t.owner ? firstName(t.owner.name) : 'Someone'} has been waiting${t.waitingDays !== null ? ` ${waitedFor(t.waitingDays)}` : ''}`}
            />
          ))}
        </ul>
      )}
      <h3 className="mt-2 text-sm font-semibold text-gray-900">You&apos;re waiting on</h3>
      {viewerWaitingOn.length === 0 ? (
        <p className="text-sm text-gray-600">You&apos;re not waiting on anyone.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {viewerWaitingOn.map((t) => {
            return <WaitItem key={t.id} t={t} href={teamHref(base, t.teamId)} line={waitSentence('You', t)} />
          })}
        </ul>
      )}
      <p className="text-[13px] text-gray-600">When a task is done, the person waiting on it is told straight away.</p>
      <Link href={myTasksPath(base)} className="inline-flex min-h-[44px] items-center self-start text-sm font-medium text-primary-700 hover:underline">
        Go to My tasks →
      </Link>
    </section>
  )
}

function Agenda({ plan }: { plan: PlanAdultDTO }) {
  const { overdue, waiting, needsDecision } = plan.checkIn.agenda
  const today = todayFromHeader(plan.header)
  const lateMilestones = plan.milestones.filter((m) => m.overdue && !m.done)
  const leadOf = new Map(plan.teams.map((t) => [t.id, t.lead.name]))
  const shownTasks = overdue.slice(0, AGENDA_TASKS_SHOWN)
  const moreTasks = overdue.length - shownTasks.length
  const overdueCount = lateMilestones.length + overdue.length
  const num = 'flex h-7 w-7 flex-none items-center justify-center rounded-full bg-primary-50 font-semibold text-primary-900'
  return (
    <section className={`${card} flex min-w-0 flex-col gap-4 p-5`} aria-labelledby="agenda-h">
      <div>
        <h2 id="agenda-h" className="text-base font-semibold text-gray-900">Agenda, built automatically</h2>
        <p className="mt-1 text-[13px] text-gray-600">
          Built from the plan: overdue milestones and tasks, then anything waiting on someone, then decisions. It updates until the call starts.
        </p>
      </div>
      <ol className="flex flex-col gap-3.5 text-sm">
        <li className="flex gap-3">
          <span aria-hidden="true" className={num}>1</span>
          <div className="min-w-0 flex-1">
            <div className="font-semibold text-gray-900">
              Overdue ({overdueCount})
              {overdueCount > 0 && (
                <span className="font-normal text-gray-600">
                  {' '}· {[lateMilestones.length > 0 && plural(lateMilestones.length, 'milestone'), overdue.length > 0 && plural(overdue.length, 'task')].filter(Boolean).join(', ')}
                </span>
              )}
            </div>
            {overdueCount === 0 ? (
              <div className="mt-1 text-gray-600">Nothing overdue.</div>
            ) : (
              <ul className="mt-1.5 flex flex-col gap-2">
                {lateMilestones.map((m) => (
                  <li key={m.id}>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-semibold text-gray-900">Overdue milestone: {m.name}</span>
                      {m.dueDay && <LateChip dueDay={m.dueDay} today={today} />}
                    </div>
                    <div className="text-gray-600">
                      Brings it: <NoBreak>{(m.teamId && leadOf.get(m.teamId)) || plan.header.eventLead.name}</NoBreak>
                      {m.dueDay ? ` · was due ${fmtDay(m.dueDay)}` : ''}
                    </div>
                  </li>
                ))}
                {shownTasks.map((t) => (
                  <li key={t.id}>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-medium text-gray-900"><NoBreak>{t.title}</NoBreak></span>
                      {t.dueDay && <LateChip dueDay={t.dueDay} today={today} />}
                    </div>
                    <div className="text-gray-600">
                      Brings it: {t.owner?.name ?? 'no owner yet'}
                      <NoBreak>{t.blocks.length > 0 && ` · also holding up ${t.blocks.map((b) => `"${b.title}"`).join(', ')}`}</NoBreak>
                    </div>
                  </li>
                ))}
                {moreTasks > 0 && (
                  <li>
                    <Link href={teamHref(plan.header.basePath, null)} className="inline-flex min-h-[44px] items-center font-medium text-primary-700 underline hover:text-primary-800">
                      and {plural(moreTasks, 'more overdue task')} in Teams &amp; tasks →
                    </Link>
                  </li>
                )}
              </ul>
            )}
          </div>
        </li>
        <li className="flex gap-3">
          <span aria-hidden="true" className={num}>2</span>
          <div className="min-w-0 flex-1">
            <div className="font-semibold text-gray-900">Waiting on someone ({waiting.length})</div>
            {waiting.length === 0 ? (
              <div className="mt-1 text-gray-600">No one is waiting.</div>
            ) : (
              <ul className="mt-1.5 flex flex-col gap-1.5">
                {waiting.map((t) => (
                  <li key={t.id}>
                    <span className="font-medium text-gray-900"><NoBreak>{t.title}</NoBreak></span>{' '}
                    <span className="text-gray-600">
                      · {waitSentence(t.owner ? firstName(t.owner.name) : 'Someone', t)} · brings it: {t.owner ? firstName(t.owner.name) : 'anyone'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </li>
        <li className="flex gap-3">
          <span aria-hidden="true" className={num}>3</span>
          <div className="min-w-0 flex-1">
            <div className="font-semibold text-gray-900">Decisions needed ({needsDecision.length})</div>
            {needsDecision.length === 0 ? (
              <div className="mt-1 text-gray-600">No decisions needed: no team asked for help this week.</div>
            ) : (
              <ul className="mt-1.5 flex flex-col gap-1.5">
                {needsDecision.map((d, i) => (
                  <li key={`${d.teamName}-${i}`}>
                    <span className="font-medium text-gray-900"><NoBreak>{d.text}</NoBreak></span>{' '}
                    <span className="text-gray-600">· from {d.teamName}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </li>
        <li className="flex gap-3">
          <span aria-hidden="true" className={num}>4</span>
          <div className="min-w-0 flex-1">
            <div className="font-semibold text-gray-900">Any other business</div>
            <div className="mt-1 text-gray-600">
              Brings it: anyone · add yours in the plan channel before {fmtPlanClock(plan.checkIn.time, headerZone(plan.header), plan.checkIn.nextOn)}
            </div>
          </div>
        </li>
      </ol>
      {plan.header.canEditPlan && (
        <CheckInNotes
          planId={plan.header.planId}
          heldOn={plan.checkIn.nextOn}
          initialNotes={checkInExtras(plan).current?.notes ?? ''}
          posted={Boolean(checkInExtras(plan).current?.postedAt)}
        />
      )}
    </section>
  )
}

function LateChip({ dueDay, today }: { dueDay: string; today: string }) {
  return (
    <span className="whitespace-nowrap rounded-full bg-[#FEF2F2] px-2 py-0.5 text-xs font-semibold text-[#B91C1C]">
      <span aria-hidden="true">▲&nbsp;</span>
      <NoBreak>{overdueWords(dueDay, today)}</NoBreak>
    </span>
  )
}
