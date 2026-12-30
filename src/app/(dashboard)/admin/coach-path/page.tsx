import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AlertTriangle, CheckCircle2 } from 'lucide-react'
import { auth } from '@/lib/auth'
import { loadCoachPathOverview, loadCourseChoices, loadEarlierChecklistCounts } from '@/lib/coach-path/admin-data'
import { loadCoachReadyCourse } from '@/lib/coach-path/coach-ready'
import { loadSafetyPage } from '@/lib/coach-path/safety-page-server'
import { PRACTICE_NIGHTS_ON } from '@/lib/package-b-switch'
import { CoachReadyCoursePicker } from '@/components/coach-path/coach-ready-course-picker'
import { groupsMissingSecondAdult } from '@/lib/groups/second-adult-server'
import { checkInOverview, type CheckInRow } from '@/lib/groups/check-in-server'
import { ANSWER_LABEL, type CheckInAnswer } from '@/lib/groups/check-in'
import { CheckInHandledButton } from '@/components/groups/check-in-handled-button'

export const dynamic = 'force-dynamic'

const card = 'rounded-xl border border-gray-200 bg-white p-5 min-w-0'
const when = (iso: string) =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(new Date(iso))

function Stat({ label, value, warn, href }: { label: string; value: number; warn?: boolean; href?: string }) {
  const cls = `block rounded-xl border p-4 ${warn && value > 0 ? 'border-amber-300 bg-amber-50' : 'border-gray-200 bg-white'}`
  const body = (
    <>
      <p className="text-2xl font-bold text-gray-900">{value}</p>
      <p className="text-sm text-gray-700">{label}{href && value > 0 ? <span className="block font-semibold text-primary-700 underline">See who</span> : null}</p>
    </>
  )
  return href && value > 0 ? <a href={href} className={`${cls} hover:border-primary-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600`}>{body}</a> : <div className={cls}>{body}</div>
}

/** Coach path overview: counts, safety warnings and the list of coaches. Admins only. */
export default async function CoachPathPage() {
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN') redirect('/login')
  const [o, course, courses, earlier, noSecond, ci, safety] = await Promise.all([loadCoachPathOverview(), loadCoachReadyCourse(), loadCourseChoices(), loadEarlierChecklistCounts(), groupsMissingSecondAdult(), checkInOverview(), loadSafetyPage()])
  const readOnly = !!session.user.isImpersonating
  const c = o.counts
  return (
    <div className="space-y-6">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold text-gray-900">Coach path</h1>
        <p className="text-gray-600">Only Ready coaches take new young people or host calls with under-18s. Everyone else keeps the young people they already have.</p>
      </div>

      <section aria-labelledby="hosts-h" className={card}>
        <div className="flex items-start gap-3">
          {o.under18HostsBookable > 0 ? <CheckCircle2 className="h-6 w-6 flex-none text-green-700" aria-hidden /> : <AlertTriangle className="h-6 w-6 flex-none text-amber-600" aria-hidden />}
          <div className="min-w-0">
            <h2 id="hosts-h" className="font-bold text-gray-900">
              {o.under18HostsBookable > 0 ? `${o.under18HostsBookable} host${o.under18HostsBookable === 1 ? '' : 's'} can take under-18 calls` : 'No one can take an under-18 call right now'}
            </h2>
            <p className="text-sm text-gray-700">
              {o.under18HostsBookable > 0
                ? 'Admins and Ready coaches with weekly times who take 17 and under.'
                : 'Families with someone 17 or under see no times. Add an admin as a host for 17 and under, with weekly times.'}
              {' '}<Link href="/admin/discovery-calls/hosts" className="font-semibold text-primary-700 underline">Hosts</Link>
            </p>
          </div>
        </div>
        {o.callsWithNotReadyHost.length > 0 && (
          <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3">
            <h3 className="text-sm font-semibold text-amber-900">Booked under-18 calls with a host who isn&apos;t Ready ({o.callsWithNotReadyHost.length})</h3>
            <p className="text-sm text-amber-900">Nothing was cancelled or moved. Move each one to an admin or a Ready coach if you want to.</p>
            <ul className="mt-2 space-y-1 text-sm">
              {o.callsWithNotReadyHost.map((x) => (
                <li key={x.id} className="flex flex-wrap gap-x-2">
                  <Link href={`/admin/discovery-calls/${x.id}`} className="font-semibold text-primary-700 underline">{when(x.when)}</Link>
                  <span className="text-gray-800">{x.prospectFirst} with {x.hostName}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <section aria-labelledby="counts-h" className="space-y-3">
        <h2 id="counts-h" className="text-lg font-semibold text-gray-900">Counts</h2>
        <div className="stat-grid grid grid-cols-2 md:grid-cols-4 gap-3">
          <Stat label="Ready coaches" value={c.ready} />
          <Stat label="Existing coaches, catching up" value={c.catchingUp} />
          <Stat label="Catching up with under-18s" value={c.catchingUpWithUnder18} warn />
          <Stat label="New coaches" value={c.new} />
          <Stat label="Ambassadors with a coach who isn't Ready" value={c.ambassadorsWithNotReadyCoach} />
          <Stat label="Of them, under 18" value={c.under18WithNotReadyCoach} warn />
          <Stat label="Active groups led by a coach who isn't Ready" value={c.activeGroupsNotReady} />
          <Stat label="Active groups with an under-18 and no working second adult" value={noSecond.length} warn href="#second-h" />
          <Stat label="New ambassadors waiting for a Ready coach" value={c.waitingForCoach} warn href="#waiting-h" />
          <Stat label="Three steps done, waiting for the final check" value={c.waitingFinalCheck} warn href="#final-h" />
          <Stat label="Ready, fee due (no new ambassadors yet)" value={c.readyFeeDue} />
          <Stat label="Paused" value={c.paused} warn />
          <Stat label="Final check not recorded" value={c.bgNotRecorded} />
          <Stat label="Final check pending" value={c.bgPending} />
          <Stat label="Final check not clear" value={c.bgNotClear} warn />
          <Stat label="Coaches (active logins)" value={c.coaches} />
        </div>
      </section>

      <section id="check-ins" aria-labelledby="ci-h" className={`${card} scroll-mt-24`}>
        <h2 id="ci-h" className="text-lg font-semibold text-gray-900">After-meeting check-ins</h2>
        <p className="text-sm text-gray-600">Coaches and second adults answer separately after each weekly meeting. Neither sees the other&apos;s answer. Nothing here changes Ready.</p>
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Great (30 days)" value={ci.great} />
          <Stat label="Okay (30 days)" value={ci.okay} />
          <Stat label="Need help, still open" value={ci.openHelp.length} warn href="#help-h" />
          <Stat label="Second adult not there (30 days)" value={ci.noSecondAdult.length} warn href="#nosecond-h" />
        </div>
        {ci.openHelp.length > 0 && (
          <div className="mt-4">
            <h3 id="help-h" className="scroll-mt-24 font-semibold text-gray-900">Asked for help ({ci.openHelp.length})</h3>
            <p className="text-sm text-gray-600">Get in touch with them, then mark it handled.</p>
            <ul className="mt-2 divide-y divide-gray-100">
              {ci.openHelp.map((x) => <CheckInLine key={x.id} x={x} action={<CheckInHandledButton id={x.id} readOnly={readOnly} />} />)}
            </ul>
          </div>
        )}
        {ci.noSecondAdult.length > 0 && (
          <div className="mt-4">
            <h3 id="nosecond-h" className="scroll-mt-24 font-semibold text-gray-900">Second adult not there the whole time ({ci.noSecondAdult.length}, last 30 days)</h3>
            <ul className="mt-2 divide-y divide-gray-100">
              {ci.noSecondAdult.map((x) => <CheckInLine key={x.id} x={x} />)}
            </ul>
          </div>
        )}
      </section>

      {noSecond.length > 0 && (
        <section aria-labelledby="second-h" className={card}>
          <h2 id="second-h" className="text-lg font-semibold text-gray-900 scroll-mt-24">Groups with an under-18 and no working second adult ({noSecond.length})</h2>
          <p className="text-sm text-gray-600">Nothing is blocked. Open a group to choose a Ready coach or someone from the admin team as its second adult (on the coach&apos;s record, under Weekly groups).</p>
          <ul className="mt-3 divide-y divide-gray-100">
            {noSecond.map((g) => (
              <li key={g.id} className="py-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <Link href={`/admin/coaches/${g.coachId}#groups`} className="min-w-0 break-words font-semibold text-primary-700 underline">{g.name}</Link>
                <span className="text-sm text-gray-700">{g.gap} · Coach: {g.coachName} · {g.members} member{g.members === 1 ? '' : 's'}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {o.waitingFinalCheck.length > 0 && (
        <section aria-labelledby="final-h" className={card}>
          <h2 id="final-h" className="text-lg font-semibold text-gray-900 scroll-mt-24">Waiting for the final check ({o.waitingFinalCheck.length})</h2>
          <p className="text-sm text-gray-600">These coaches finished Meet us, Coach Ready and Practice night. Send each one the background check permission form, then record the result on their coach record. Ready comes only with a clear check.</p>
          <ul className="mt-3 divide-y divide-gray-100">
            {o.waitingFinalCheck.map((w) => (
              <li key={w.coachId} className="py-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <Link href={`/admin/coaches/${w.coachId}`} className="min-w-0 break-words font-semibold text-primary-700 underline">{w.name}</Link>
                <span className="text-sm text-gray-700">Final check: {w.bgLabel}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {o.waiting.length > 0 && (
        <section aria-labelledby="waiting-h" className={card}>
          <h2 id="waiting-h" className="text-lg font-semibold text-gray-900 scroll-mt-24">New ambassadors waiting for a Ready coach ({o.waiting.length})</h2>
          <p className="text-sm text-gray-600">Nobody is placed automatically. Once a coach is Ready, open each person and choose &quot;Place with this coach and create login&quot;.</p>
          <ul className="mt-3 divide-y divide-gray-100">
            {o.waiting.map((w) => (
              <li key={w.id} className="py-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <span className="min-w-0">
                  <Link href={`/admin/prospects/${w.id}`} className="font-semibold text-primary-700 underline">{w.name}</Link>
                  <span className="text-sm text-gray-700"> · {w.role}{w.under18 ? ' · under 18' : ''}</span>
                </span>
                <span className="text-sm text-gray-600">Waiting since {new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric' }).format(new Date(w.since))}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="course-h" className={card}>
        <h2 id="course-h" className="text-lg font-semibold text-gray-900">Coach Ready course</h2>
        <p className="text-sm text-gray-700">
          {!course
            ? 'No course chosen. Coaches see "Coming soon" in their Coach Ready box.'
            : course.open
              ? `Open to coaches: ${course.title} (${course.quizQuestions} quiz questions). A coach passes when every question has been answered right by them at least once.`
              : `Chosen: ${course.title}. Coaches still see "Coming soon" because ${course.status !== 'PUBLISHED' ? 'it is not published' : course.quizQuestions === 0 ? 'it has no quiz questions' : 'it is not open to coaches'}.`}
        </p>
        <CoachReadyCoursePicker current={course?.id ?? null} courses={courses} disabled={!!session.user.isImpersonating} />
      </section>

      {PRACTICE_NIGHTS_ON && (
        <section aria-labelledby="pn-h" className={card}>
          <h2 id="pn-h" className="text-lg font-semibold text-gray-900">Practice nights</h2>
          <p className="text-sm text-gray-700">Set a date, a host and the coaches for box 3. Coaches still waiting are listed at the top.</p>
          <Link href="/admin/coach-path/practice-nights" className="mt-2 inline-block text-sm font-semibold text-primary-700 underline">Open practice nights</Link>
        </section>
      )}

      <section aria-labelledby="safety-h" className={card}>
        <h2 id="safety-h" className="text-lg font-semibold text-gray-900">Safety page</h2>
        <p className="text-sm text-gray-700">
          {safety.publishedAt ? 'Published. Ambassadors, parents and coaches see "Who to tell" in their menu.' : 'Not published. Nobody but admins can see it. It needs the safety contact and a backup, each with a phone number, and Pervis\'s approval.'}
        </p>
        <Link href="/admin/coach-path/safety" className="mt-2 inline-block text-sm font-semibold text-primary-700 underline">Edit the safety page</Link>
      </section>

      <section aria-labelledby="list-h" className={card}>
        <h2 id="list-h" className="text-lg font-semibold text-gray-900">Coaches</h2>
        <p className="text-sm text-gray-600">Catching-up coaches with under-18s first. Open a coach to record their steps.</p>
        {o.rows.length === 0 ? <p className="mt-3 text-sm text-gray-700">No coaches yet.</p> : (
          <ul className="mt-3 divide-y divide-gray-100">
            {o.rows.map((r) => (
              <li key={r.coachId} className="py-3 flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <Link href={`/admin/coaches/${r.coachId}`} className="font-semibold text-primary-700 underline">{r.name || 'Unnamed coach'}</Link>
                  <p className="text-sm text-gray-700">{r.stateLabel} · {r.bgLabel}</p>
                  {r.state !== 'READY' && <p className="text-xs text-gray-600">Still to do: {r.stillToDo.join(' · ')}</p>}
                </div>
                <p className="text-sm text-gray-700">
                  {r.ambassadors} ambassador{r.ambassadors === 1 ? '' : 's'}
                  {r.under18 > 0 && <span className="font-semibold text-orange-800"> · {r.under18} under 18</span>}
                  {' · '}{r.activeGroups} group{r.activeGroups === 1 ? '' : 's'}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="earlier-h" className={card}>
        <h2 id="earlier-h" className="text-lg font-semibold text-gray-900">Earlier checklist (no longer used for Ready)</h2>
        <p className="text-sm text-gray-600">Counts only. Every past tick is kept; coaches no longer see these steps.</p>
        <div className="relative mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-gray-600">
              <tr><th className="py-1 pr-3 font-medium">Step</th><th className="py-1 pr-3 font-medium">Approved</th><th className="py-1 pr-3 font-medium">Submitted</th><th className="py-1 pr-3 font-medium">In progress</th><th className="py-1 font-medium">Not started</th></tr>
            </thead>
            <tbody className="divide-y divide-gray-100 text-gray-800">
              {earlier.map((t) => (
                <tr key={t.id}>
                  <td className="py-1 pr-3">{t.label}{t.isActive ? '' : <span className="text-gray-500"> (was already switched off)</span>}</td>
                  <td className="py-1 pr-3">{t.approved}</td><td className="py-1 pr-3">{t.submitted}</td><td className="py-1 pr-3">{t.inProgress}</td><td className="py-1">{t.notStarted}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}

function CheckInLine({ x, action }: { x: CheckInRow; action?: React.ReactNode }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
      <span className="min-w-0 break-words text-sm text-gray-800">
        <Link href={`/admin/coaches/${x.coachId}`} className="font-semibold text-primary-700 underline">{x.adultName}</Link>
        {x.asRole === 'SECOND_ADULT' ? ' (second adult)' : ''} · {x.groupName} · {x.when} · {ANSWER_LABEL[x.answer as CheckInAnswer] ?? x.answer}
        {x.secondAdultThere === false ? ' · second adult not there' : ''}
      </span>
      {action}
    </li>
  )
}
