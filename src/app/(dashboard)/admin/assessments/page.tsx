import Link from 'next/link'
import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { CLOSED_REASON, canRestartFromNewWording, ensureInterestSeeds, invitePeople, openingProblems, readInterestSettings, versionList, INTERESTS_FEATURE } from '@/lib/interests/server'
import type { InterestKindKey } from '@/lib/interests/content'
import { INTERESTS_STAGE_2 } from '@/lib/interests-switch'
import { AssessmentActions, OpenToggle, TeamEmailForm, UseAgainButton } from './assessments-client'

export const dynamic = 'force-dynamic'

const TITLES: Record<InterestKindKey, { name: string; path: string }> = {
  young: { name: 'Young adults (16 to 24)', path: '/start/young-adults' },
  coach: { name: 'Coaches (18 and over)', path: '/start/coach' },
}
const fmt = (d: Date | null) => (d ? new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago', timeZoneName: 'short' }).format(d) : '')

export default async function AssessmentsAdmin() {
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN') redirect('/login')
  const canAct = !session.user.isImpersonating
  // The starting content goes in once, the first time an admin opens this page.
  if (canAct) await ensureInterestSeeds(session.user.id)
  const [row, ...rest] = await Promise.all([
    prisma.featureConfig.findUnique({ where: { feature: INTERESTS_FEATURE }, select: { isEnabled: true, settings: true } }),
    versionList('young'), versionList('coach'), openingProblems('young'), openingProblems('coach'),
  ])
  const [youngVersions, coachVersions, youngProblems, coachProblems] = rest as [Awaited<ReturnType<typeof versionList>>, Awaited<ReturnType<typeof versionList>>, string[], string[]]
  const [people, youngRestart, coachRestart] = await Promise.all([invitePeople(), canRestartFromNewWording('young'), canRestartFromNewWording('coach')])
  const restart = { young: youngRestart, coach: coachRestart }
  const settings = readInterestSettings(row?.settings)
  const data = { young: { versions: youngVersions, problems: youngProblems, open: settings.youngOpen }, coach: { versions: coachVersions, problems: coachProblems, open: settings.coachOpen } }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Assessments</h1>
        <p className="mt-1 max-w-3xl text-sm text-gray-700">
          The two short assessments people take before talking to us. Editing the words comes next; for now you can preview any version, as anyone&apos;s
          link would show it, and publish a draft. Nothing opens to the public until every check below is met.
        </p>
      </div>
      {(['young', 'coach'] as const).map((kind) => {
        const d = data[kind]
        const live = d.versions.find((v) => v.status === 'LIVE')
        const draft = d.versions.find((v) => v.status === 'DRAFT')
        return (
          <section key={kind} aria-labelledby={`h-${kind}`} className="rounded-xl border border-gray-200 bg-white p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 id={`h-${kind}`} className="text-lg font-semibold text-gray-900">{TITLES[kind].name}</h2>
                <p className="text-sm text-gray-700 break-all">{TITLES[kind].path}/&lt;their invite link name&gt;</p>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap items-start justify-between gap-3 rounded-lg bg-gray-50 p-3 text-sm text-gray-800">
              <div className="min-w-0">
                {d.problems.length ? (
                  <>
                    <p className="font-semibold">Closed to the public. Still needed:</p>
                    <ul className="mt-1 list-disc ps-5">{d.problems.map((x) => <li key={x}>{x !== CLOSED_REASON ? x : d.problems.length === 1 ? 'Press Open it (everything else is in place).' : 'The Open switch is off.'}</li>)}</ul>
                  </>
                ) : <p className="font-semibold text-green-800">Open to the public.</p>}
              </div>
              <OpenToggle kind={kind} open={d.open} canAct={canAct} blocked={d.problems.filter((x) => x !== CLOSED_REASON).length > 0} />
            </div>
            <dl className="mt-4 grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
              <div><dt className="font-semibold text-gray-900">Live</dt><dd className="text-gray-700">{live ? `Version ${live.number}, published ${fmt(live.publishedAt)}` : 'Nothing published yet'}</dd></div>
              <div><dt className="font-semibold text-gray-900">Draft</dt><dd className="text-gray-700">{draft ? `Version ${draft.number}, last changed ${fmt(draft.updatedAt)}` : 'No draft'}</dd></div>
            </dl>
            <AssessmentActions kind={kind} canAct={canAct} people={people} editor={INTERESTS_STAGE_2} restart={restart[kind]} live={live ? { id: live.id, number: live.number } : null} draft={draft ? { id: draft.id, number: draft.number, revision: draft.revision } : null} />
            {d.versions.length > 0 && (
              <details className="mt-4 text-sm">
                <summary className="min-h-[44px] cursor-pointer py-2 font-semibold text-gray-900">All versions ({d.versions.length})</summary>
                <ul className="mt-1 space-y-1 text-gray-700">
                  {d.versions.map((v) => (
                    <li key={v.id} className="flex flex-wrap gap-x-3">
                      <span>Version {v.number}: {v.status === 'LIVE' ? 'live' : v.status === 'DRAFT' ? 'draft' : 'retired'}{v.publishedAt ? `, published ${fmt(v.publishedAt)}` : ''}</span>
                      <Link className="font-medium text-primary-700 underline" href={`/admin/assessments/preview/${kind}?v=${v.id}`}>Preview</Link>
                      {INTERESTS_STAGE_2 && v.status === 'RETIRED' && <UseAgainButton kind={kind} id={v.id} number={v.number} canAct={canAct} />}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </section>
        )
      })}
      <section aria-labelledby="h-team" className="rounded-xl border border-gray-200 bg-white p-5">
        <h2 id="h-team" className="text-lg font-semibold text-gray-900">Team email</h2>
        <p className="mt-1 text-sm text-gray-700">Shown on the sent screen: &ldquo;If you haven&apos;t heard from us in two days, write to ...&rdquo;. Empty hides the line.</p>
        <TeamEmailForm initial={settings.teamEmail} canAct={canAct} />
        <p className="mt-3 text-sm text-gray-700">Interests feature (Admin &gt; Features): <strong>{row?.isEnabled ? 'on' : 'off'}</strong>. That switch alone never opens anything.</p>
      </section>
    </div>
  )
}
