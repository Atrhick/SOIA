import { NoBreak } from '@/components/ui/no-break'
import Link from 'next/link'
import { STATUS_LEGEND, STATUS_META } from '@/lib/event-plans/status'
import type { PlanAdultDTO, PlanMilestoneDTO, PlanTaskDTO, PlanTeamDTO } from '@/lib/event-plans/types'
import { StatusPill } from './status-pill'
import { dueInWords, fmtPlanClock, overdueWords } from '@/lib/event-plans/dates'
import {
  canLogDecision,
  daysBetween,
  firstName,
  fmtDay,
  headerZone,
  isWaiting,
  plural,
  shortTeam,
  teamHref,
  todayFromHeader,
  waitingWords,
  weekdayLong,
} from './overview-format'

const card = 'rounded-xl border border-gray-200 bg-white'
const moreLink = 'inline-flex min-h-[44px] items-center self-start text-sm font-medium text-primary-700 hover:underline'
/** Binds a shape or a count to its word so a line never ends on the shape alone. */
const NBSP = '\u00A0'
/** The separator in small print: the dot stays with the word before it, so no line starts with "·". */
const SEP = `${NBSP}· `

/** The status legend with each shape tied to its word (STATUS_LEGEND split on its " · " separators). */
function Legend() {
  return (
    <span className="text-[13px] text-gray-600">
      {STATUS_LEGEND.split(' · ')
        .map((part) => part.replace(' ', NBSP))
        .join(SEP)}
    </span>
  )
}

function Bar({ done, total, label }: { done: number; total: number; label: string }) {
  const pct = total > 0 ? Math.round((done / total) * 100) : 0
  return (
    <div
      className="mt-2 h-1.5 rounded-full bg-gray-200"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
    >
      <div className="h-1.5 rounded-full bg-primary-700" style={{ width: `${pct}%` }} />
    </div>
  )
}

function StatCards({ plan }: { plan: PlanAdultDTO }) {
  const { totals, registered } = plan
  const byTeam = plan.teams.filter((t) => t.overdue > 0).map((t) => `${shortTeam(t.name)}${NBSP}${t.overdue}`)
  return (
    <div className="stat-grid grid grid-cols-2 gap-4 md:grid-cols-4">
      <div className={`${card} p-4`}>
        <div className="text-[13px] text-gray-600">Tasks done</div>
        <div className="mt-1 text-2xl font-bold text-gray-900">
          <NoBreak>{totals.done}</NoBreak> <span className="text-[15px] font-medium text-gray-600">of {totals.total}</span>
        </div>
        <Bar done={totals.done} total={totals.total} label="Tasks done" />
      </div>
      <div className={`${card} p-4`}>
        <div className="text-[13px] text-gray-600">Overdue</div>
        <div className={`mt-1 text-2xl font-bold ${totals.overdue > 0 ? 'text-red-700' : 'text-gray-900'}`}>{totals.overdue}</div>
        <div className="mt-1.5 text-[13px] text-gray-600">{byTeam.length ? byTeam.join(SEP) : 'Nothing overdue'}</div>
      </div>
      <div className={`${card} p-4`}>
        <div className="text-[13px] text-gray-600">Waiting on someone</div>
        <div className={`mt-1 text-2xl font-bold ${totals.waiting > 0 ? 'text-amber-700' : 'text-gray-900'}`}>{totals.waiting}</div>
        <div className="mt-1.5 text-[13px] text-gray-600">
          {totals.waiting > 0
            ? `Longest: ${totals.longestWaitDays > 0 ? plural(totals.longestWaitDays, 'day') : 'since today'}`
            : 'No one is waiting'}
        </div>
      </div>
      <div className={`${card} p-4`}>
        <div className="text-[13px] text-gray-600">Registered</div>
        {registered ? (
          <>
            <div className="mt-1 text-2xl font-bold text-gray-900">
              {registered.count}
              {registered.capacity !== null && (
                <span className="text-[15px] font-medium text-gray-600"> of {registered.capacity} places</span>
              )}
            </div>
            <div className="mt-1.5 text-[13px] text-gray-600">From the event <NoBreak>sign-up</NoBreak></div>
          </>
        ) : (
          <>
            <div className="mt-1 text-2xl font-bold text-gray-900">0</div>
            <div className="mt-1.5 text-[13px] text-gray-600">No <NoBreak>sign-up</NoBreak> for this event yet</div>
          </>
        )}
      </div>
    </div>
  )
}

function NextMilestoneCell({ m, today }: { m: PlanMilestoneDTO | null; today: string }) {
  if (!m) return <span className="text-gray-600">None left</span>
  return (
    <>
      <div className="text-gray-900">{m.name}</div>
      {m.dueDay &&
        (m.overdue ? (
          <div className="text-[13px] text-red-700">
            <span aria-hidden="true">▲{NBSP}</span>
            {fmtDay(m.dueDay)}{SEP}<NoBreak>{overdueWords(daysBetween(m.dueDay, today))}</NoBreak>
          </div>
        ) : (
          <div className="text-[13px] text-gray-600">
            {fmtDay(m.dueDay)}{SEP}<NoBreak>{dueInWords(daysBetween(today, m.dueDay))}</NoBreak>
          </div>
        ))}
    </>
  )
}

function TeamStatusCell({ team }: { team: PlanTeamDTO }) {
  const sug = STATUS_META[team.suggested]
  return (
    <>
      <StatusPill status={team.status ?? team.suggested} />
      {team.status === null && <div className="mt-1 text-xs text-gray-600">Suggested{SEP}not set yet</div>}
      {/* The lead's status differs from what the tasks suggest: show both, as Teams & tasks does. */}
      {team.status !== null && team.status !== team.suggested && (
        <div className="mt-1 text-xs text-gray-700">
          Suggested:{' '}
          <span className="whitespace-nowrap">
            <span aria-hidden="true">{sug.shape}{NBSP}</span>
            <NoBreak>{sug.word}</NoBreak>
          </span>
        </div>
      )}
    </>
  )
}

function TeamsTable({ plan, today }: { plan: PlanAdultDTO; today: string }) {
  const base = plan.header.basePath
  return (
    <section className={card} aria-labelledby="teams-h">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 pb-3 pt-4">
        <h2 id="teams-h" className="text-base font-semibold text-gray-900">Teams</h2>
        <Legend />
        {plan.header.canEditPlan && plan.teams.length > 0 && (
          <Link href={`${base}/teams#add-team`} className="inline-flex min-h-[44px] items-center text-sm font-medium text-primary-700 hover:underline">
            Add a team
          </Link>
        )}
      </div>
      {plan.teams.length === 0 ? (
        <p className="px-4 pb-4 text-sm text-gray-600">
          No teams yet.{' '}
          {plan.header.canEditPlan ? (
            <Link href={`${base}/teams#add-team`} className="inline-flex min-h-[24px] items-center font-medium text-primary-700 hover:underline">Add a team</Link>
          ) : (
            'The event lead or an admin adds them.'
          )}
        </p>
      ) : (
        <>
          {/* Below 1280px: one card per team. From 1280px (xl) the table, beside the side column. */}
          <ul className="divide-y divide-gray-100 border-t border-gray-100 xl:hidden">
            {plan.teams.map((t) => (
              <li key={t.id} className="flex flex-col gap-2 px-4 py-3">
                {/* No wrap: a long team name wraps inside its own column and the pill stays top right. */}
                <div className="flex items-start justify-between gap-3">
                  <Link href={teamHref(base, t.id)} className="min-h-[44px] min-w-0 flex-1 break-words py-2 font-semibold text-gray-900 hover:underline">
                    {t.name}
                  </Link>
                  <div className="flex-none pt-2 text-right"><TeamStatusCell team={t} /></div>
                </div>
                <div className="text-sm text-gray-700">Lead: {t.lead.name}</div>
                <div className="text-[13px] text-gray-600">
                  <NoBreak>{t.done}</NoBreak> of {t.total} done
                  <Bar done={t.done} total={t.total} label={`${t.name} progress`} />
                </div>
                <div className="text-sm">
                  <span className="text-gray-600">Next milestone: </span>
                  <NextMilestoneCell m={t.nextMilestone} today={today} />
                </div>
                {t.channelHref && (
                  <Link href={t.channelHref} className={moreLink}>Team channel</Link>
                )}
              </li>
            ))}
          </ul>
          {/* Wider screens: the table. */}
          <div className="relative hidden overflow-x-auto xl:block">
            <table className="w-full min-w-[600px] border-separate border-spacing-0 text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-gray-600">
                  <th scope="col" className="w-[22%] border-b border-gray-200 bg-gray-50 px-4 py-2.5 font-semibold">Team</th>
                  <th scope="col" className="w-[16%] border-b border-gray-200 bg-gray-50 px-4 py-2.5 font-semibold">Lead</th>
                  <th scope="col" className="w-[17%] border-b border-gray-200 bg-gray-50 px-4 py-2.5 font-semibold">Progress</th>
                  <th scope="col" className="w-[22%] border-b border-gray-200 bg-gray-50 px-4 py-2.5 font-semibold">Next milestone</th>
                  <th scope="col" className="w-[23%] border-b border-gray-200 bg-gray-50 px-4 py-2.5 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody>
                {plan.teams.map((t, i) => {
                  const b = i === plan.teams.length - 1 ? '' : 'border-b border-gray-100'
                  return (
                    <tr key={t.id}>
                      <th scope="row" className={`${b} px-4 py-3.5 text-left font-semibold text-gray-900`}>
                        <Link href={teamHref(base, t.id)} className="hover:underline">{t.name}</Link>
                        {t.channelHref && (
                          <div>
                            <Link href={t.channelHref} className="inline-flex min-h-[44px] items-center text-[13px] font-medium text-primary-700 hover:underline">
                              Team channel
                            </Link>
                          </div>
                        )}
                      </th>
                      <td className={`${b} px-4 py-3.5 text-gray-900`}>{t.lead.name}</td>
                      <td className={`${b} px-4 py-3.5`}>
                        <div className="text-[13px] text-gray-600"><NoBreak>{t.done}</NoBreak> of {t.total} done</div>
                        <Bar done={t.done} total={t.total} label={`${t.name} progress`} />
                      </td>
                      <td className={`${b} px-4 py-3.5`}><NextMilestoneCell m={t.nextMilestone} today={today} /></td>
                      <td className={`${b} px-4 py-3.5`}><TeamStatusCell team={t} /></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  )
}

function CheckInCard({ plan }: { plan: PlanAdultDTO }) {
  const c = plan.checkIn
  const on = c.link ? (/zoom\./i.test(c.link) ? ' on Zoom' : ' online') : ''
  return (
    <section className="flex flex-col rounded-xl border border-primary-200 bg-primary-50 p-4 text-sm text-primary-900" aria-labelledby="checkin-h">
      <h2 id="checkin-h" className="font-semibold">
        Weekly <NoBreak>check-in</NoBreak> · <NoBreak>{weekdayLong(c.nextOn)}</NoBreak>s {fmtPlanClock(c.time, headerZone(plan.header), c.nextOn)}{on}
      </h2>
      <p className="mt-1">
        Leads set their team&apos;s status at the <NoBreak>check-in</NoBreak>; the app suggests one. Notes and decisions go to the plan channel
        the same evening. Next: {fmtDay(c.nextOn)}.
      </p>
      <Link href={`${plan.header.basePath}/check-in`} className={moreLink}><span>Open the <NoBreak>check-in</NoBreak> →</span></Link>
    </section>
  )
}

function attentionLine(t: PlanTaskDTO, today: string): string {
  const bits: string[] = [t.owner ? firstName(t.owner.name) : 'No owner']
  if (t.overdue && t.dueDay) {
    const late = daysBetween(t.dueDay, today)
    bits.push(overdueWords(late))
  }
  const w = waitingWords(t)
  if (w) bits.push(w)
  return bits.join(' · ')
}

function NeedsAttention({ plan, today }: { plan: PlanAdultDTO; today: string }) {
  const open = plan.tasks.filter((t) => t.group !== 'DONE')
  const overdue = open.filter((t) => t.overdue).sort((a, b) => (a.dueDay ?? '').localeCompare(b.dueDay ?? ''))
  const waiting = open.filter((t) => !t.overdue && isWaiting(t)).sort((a, b) => (b.waitingDays ?? 0) - (a.waitingDays ?? 0))
  const all = [...overdue, ...waiting] // overdue first; a task both overdue and waiting is listed once
  const shown = all.slice(0, 3)
  return (
    <section className={`${card} flex flex-col gap-3 p-4`} aria-labelledby="attn-h">
      <h2 id="attn-h" className="text-base font-semibold text-gray-900">Needs attention</h2>
      {shown.length === 0 ? (
        <p className="text-sm text-gray-600">Nothing overdue and no one waiting. Nice.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {shown.map((t) => (
            <li key={t.id} className="flex gap-2.5">
              {/* F13 (QA round 3): the task link is a 44px target on phones; the mark lines up with its first line. */}
              {t.overdue ? (
                <span aria-hidden="true" className="w-4 flex-none pt-[11px] text-[13px] leading-[21px] text-red-700">▲</span>
              ) : (
                <span aria-hidden="true" className="w-4 flex-none pt-[11px] text-sm leading-[21px] text-amber-700">◷</span>
              )}
              <div className="min-w-0">
                <Link
                  href={teamHref(plan.header.basePath, t.teamId)}
                  className="inline-flex min-h-[44px] items-center break-words py-2.5 text-sm font-medium leading-[21px] text-gray-900 underline decoration-gray-300 underline-offset-2 [overflow-wrap:anywhere] hover:decoration-gray-900"
                >
                  <span>
                    <span className="sr-only">{t.overdue ? 'Overdue: ' : 'Waiting: '}</span>
                    <NoBreak>{t.title}</NoBreak>
                  </span>
                </Link>
                <div className="text-[13px] text-gray-600"><NoBreak>{attentionLine(t, today)}</NoBreak></div>
              </div>
            </li>
          ))}
        </ul>
      )}
      {all.length > 0 && (
        <Link href={`${plan.header.basePath}/teams`} className={moreLink}>See all {all.length} →</Link>
      )}
    </section>
  )
}

function NextMilestones({ plan }: { plan: PlanAdultDTO }) {
  const upcoming = plan.milestones
    .filter((m) => !m.done && !m.overdue && m.dueDay)
    .sort((a, b) => (a.dueDay ?? '').localeCompare(b.dueDay ?? ''))
    .slice(0, 3)
  return (
    <section className={`${card} flex flex-col gap-3 p-4`} aria-labelledby="ms-h">
      <h2 id="ms-h" className="text-base font-semibold text-gray-900">Next milestones</h2>
      {upcoming.length === 0 ? (
        <p className="text-sm text-gray-600">No milestones coming up.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {upcoming.map((m) => (
            <li key={m.id} className="flex gap-3 text-sm">
              <span className="w-[84px] flex-none whitespace-nowrap text-gray-600">{fmtDay(m.dueDay)}</span>
              <span className="min-w-0 text-gray-900">
                {m.name}
                {m.teamName && <span className="text-gray-600">{SEP}{shortTeam(m.teamName)}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      <Link href={`${plan.header.basePath}/timeline`} className={moreLink}>Open the timeline →</Link>
    </section>
  )
}

function Decisions({ plan }: { plan: PlanAdultDTO }) {
  const latest = [...plan.decisions].sort((a, b) => b.decidedOn.localeCompare(a.decidedOn)).slice(0, 3)
  return (
    <section className={`${card} flex flex-col gap-3 p-4`} aria-labelledby="dec-h">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="dec-h" className="text-base font-semibold text-gray-900">Decisions</h2>
        {canLogDecision(plan) && (
          <Link
            href={`${plan.header.basePath}/check-in#log-decision`}
            className="inline-flex min-h-[44px] items-center rounded-lg border border-gray-300 bg-white px-3.5 text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            Log a decision
          </Link>
        )}
      </div>
      {latest.length === 0 ? (
        <p className="text-sm text-gray-600">No decisions logged yet.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {latest.map((d) => (
            <li key={d.id} className="text-sm">
              <div className="font-medium text-gray-900"><NoBreak>{d.decision}</NoBreak></div>
              <div className="text-[13px] text-gray-600">
                {fmtDay(d.decidedOn)} · decided by {firstName(d.decidedBy.name)}
                {d.teamName ? ` · ${shortTeam(d.teamName)}` : ''}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** The overview below the shell (Main.dc.html). Server-rendered; no client state needed. */
export function OverviewBody({ plan }: { plan: PlanAdultDTO }) {
  const today = todayFromHeader(plan.header)
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <StatCards plan={plan} />
      {/* Source order = the phone order: Needs attention straight after the numbers, then Teams + Check-in,
          then Next milestones + Decisions. From 1280px a two-column grid puts Needs attention at the top of
          the side column (row 1), Teams + Check-in on the left across both rows, the rest under it (row 2). */}
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_300px] xl:grid-rows-[auto_1fr] 2xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 xl:col-start-2 xl:row-start-1">
          <NeedsAttention plan={plan} today={today} />
        </div>
        <div className="flex min-w-0 flex-col gap-5 xl:col-start-1 xl:row-span-2 xl:row-start-1">
          <TeamsTable plan={plan} today={today} />
          <CheckInCard plan={plan} />
        </div>
        <div className="flex min-w-0 flex-col gap-5 xl:col-start-2 xl:row-start-2">
          <NextMilestones plan={plan} />
          <Decisions plan={plan} />
        </div>
      </div>
    </div>
  )
}
