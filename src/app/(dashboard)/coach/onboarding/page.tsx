import Link from 'next/link'
import { FEE_OPEN_LINE, READY_LINE } from '@/lib/coach-path/boxes'
import { redirect } from 'next/navigation'
import { ArrowRight, Award, CalendarCheck, CheckCircle2, Clock, Hourglass, Sparkles, UserCircle } from 'lucide-react'
import { auth } from '@/lib/auth'
import { loadCoachPathPage } from '@/lib/coach-path/coach-ready'
import { pausedRefusalFor } from '@/lib/coach-path/paused'
import { coachFeeCard } from '@/lib/coach-fee/server'
import { CoachFeeCard } from '@/components/fees/coach-fee-card'
import { keepLine, type BoxState, type CoachBox } from '@/lib/coach-path/boxes'
import { coachUpcomingNight } from '@/lib/coach-path/practice-nights-server'
import { PRACTICE_NIGHTS_ON } from '@/lib/package-b-switch'
import { CoachNightLine, type CoachNight } from '@/components/practice-nights/coach-night'
import { NightTime } from '@/components/practice-nights/night-time'

/**
 * Coach path (Release 2): three boxes and one next step, in place of the old checklist. The coach never
 * ticks anything here; staff record Meet us and Practice night, and passing Coach Ready ticks itself.
 */
export default async function CoachPathPage({ searchParams }: { searchParams?: { paid?: string; cancelled?: string } }) {
  const session = await auth()
  if (!session || session.user.role !== 'COACH') redirect('/login')

  const data = await loadCoachPathPage(session.user.id)
  if (!data) redirect('/login')
  const { view, ambassadors, groups, profile, firstName } = data
  // Pause (Release 3): "Paused" takes the place of the Ready badge and next step (the line itself is in the coach layout).
  const paused = !!(await pausedRefusalFor(session.user))
  // Coach fee: shown while the coach is Ready and the fee is open (Pervis 2026-12-27), under the next step.
  const fee = view.next.kind === 'HOLD' ? null : await coachFeeCard(session.user.id, !!session.user.isImpersonating)
  const feeHasButton = !!fee && fee.status === 'DUE' && !fee.readOnly && (fee.dueCents === 0 || fee.online)
  const returned = searchParams?.paid === '1' ? 'paid' as const : searchParams?.cancelled === '1' ? 'cancelled' as const : null
  // Package B: the coach's upcoming practice night shows in box 3 (not once box 3 is done).
  const practiceDone = view.boxes.find((b) => b.key === 'PRACTICE')?.state === 'DONE'
  const upcoming = PRACTICE_NIGHTS_ON && !practiceDone && view.next.kind !== 'HOLD' ? await coachUpcomingNight(session.user.id) : null
  const night: CoachNight | null = upcoming
  const keep = view.next.kind === 'READY' || view.next.kind === 'HOLD' ? null : keepLine(ambassadors, groups)

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold text-gray-900">Coach path</h1>
        {paused ? null : view.next.kind === 'READY' && view.doneCount < 3 ? (
          <p className="mt-1 text-gray-600">You&apos;re Ready already. These steps are still here for you.</p>
        ) : view.next.kind !== 'HOLD' && view.next.kind !== 'READY' && <p className="mt-1 text-gray-600">Three steps, then a background check, and you&apos;re ready to coach. {view.doneCount} of 3 done.</p>}
      </div>

      {view.next.kind === 'HOLD' ? (
        <div className="rounded-xl border border-gray-200 bg-white p-6">
          <p className="text-gray-800">{view.next.line}</p>
          <Link href="/coach/support" className="mt-4 inline-flex items-center gap-2 rounded-lg bg-primary-700 px-4 py-2 text-sm font-medium text-white hover:bg-primary-800">
            Get in touch <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      ) : (
        <>
          {/* The one thing a tired coach needs to see comes first, above the boxes. */}
          {/* The fee card below has a Finish or Pay button: point to it instead of "Nothing for you to do". Display only; Ready never reads the fee. */}
          {paused ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-5" data-badge="paused">
              <p className="text-lg font-bold text-amber-900">Paused</p>
              <Link href="/coach/support" className="inline-flex items-center gap-2 rounded-lg bg-primary-700 px-4 py-2 text-sm font-medium text-white hover:bg-primary-800">
                Get in touch <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          ) : feeHasButton && view.next.kind !== 'READY' && view.next.kind !== 'BUTTON'
            ? <p className="rounded-xl border border-primary-200 bg-primary-50 p-5 font-medium text-gray-900" data-next="fee">Next: finish your coach fee below.</p>
            : night && view.next.kind === 'OURS'
              // Box 3 is booked: the top card names the night instead of "Nothing for you to do right now". No button.
              ? <p className="rounded-xl border border-primary-200 bg-primary-50 p-5 font-medium text-gray-900" data-next="practice-night">Your practice night is booked: <NightTime iso={night.startsAt} zone={night.zone} /> with {night.hostName}. The details are in step 3 below.</p>
              : <NextStepPanel next={view.next} firstName={firstName} />}

          {fee && <CoachFeeCard fee={fee} returned={returned} />}

          {keep && <p className="rounded-xl border border-green-200 bg-green-50 p-4 text-sm text-green-900">{keep}</p>}

          <ol className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {view.boxes.map((b, i) => (
              <Box key={b.key} b={b} n={i + 1} night={b.key === 'PRACTICE' ? night : null} readOnly={!!session.user.isImpersonating || paused} />
            ))}
          </ol>

          {(!profile.hasPhoto || !profile.hasBio) && (
            <Link href="/coach/onboarding/profile" className="flex items-center gap-3 rounded-xl border border-gray-200 bg-white p-4 text-sm text-gray-700 hover:bg-gray-50">
              <UserCircle className="h-5 w-5 shrink-0 text-gray-500" />
              <span className="min-w-0">Your profile (optional): add {!profile.hasPhoto && !profile.hasBio ? 'a photo and a short bio' : !profile.hasPhoto ? 'a photo' : 'a short bio'} so your young people can get to know you.</span>
            </Link>
          )}
        </>
      )}
    </div>
  )
}

const BOOKED_STYLE = { ring: 'border-primary-300 bg-white', label: 'Booked', Icon: CalendarCheck, icon: 'text-primary-700' }

const STATE_STYLE: Record<BoxState, { ring: string; label: string; Icon: typeof CheckCircle2; icon: string }> = {
  DONE: { ring: 'border-green-300 bg-green-50', label: 'Done', Icon: CheckCircle2, icon: 'text-green-700' },
  YOURS: { ring: 'border-primary-300 bg-white', label: 'Your turn', Icon: Sparkles, icon: 'text-primary-700' },
  OURS: { ring: 'border-gray-200 bg-white', label: 'Our turn', Icon: Clock, icon: 'text-gray-600' },
  SOON: { ring: 'border-gray-200 bg-gray-50', label: 'Coming soon', Icon: Hourglass, icon: 'text-gray-500' },
}

function Box({ b, n, night, readOnly }: { b: CoachBox; n: number; night: CoachNight | null; readOnly: boolean }) {
  const st = night ? BOOKED_STYLE : STATE_STYLE[b.state]
  return (
    <li className={`rounded-xl border p-4 ${st.ring}`} data-box={b.key} data-state={night ? 'BOOKED' : b.state}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">Step {n}</span>
        <span className={`inline-flex items-center gap-1 text-xs font-medium ${st.icon}`}>
          <st.Icon className="h-4 w-4" /> {st.label}
        </span>
      </div>
      <h2 className="mt-2 text-lg font-semibold text-gray-900">{b.title}</h2>
      <p className="text-xs text-gray-600">{b.time}</p>
      <p className="mt-1 text-sm text-gray-700">{night ? 'Your practice night is booked.' : b.line}</p>
      {night && <CoachNightLine night={night} readOnly={readOnly} />}
    </li>
  )
}

function NextStepPanel({ next, firstName }: { next: Exclude<import('@/lib/coach-path/boxes').NextStep, { kind: 'HOLD' }>; firstName: string }) {
  if (next.kind === 'READY') {
    return (
      <div className="space-y-3">
        {next.badge ? (
          <div className="flex items-center gap-4 rounded-xl border border-amber-300 bg-gradient-to-r from-amber-50 to-green-50 p-5 coach-badge-in" data-badge="coach-ready">
            <span className="flex h-14 w-14 flex-none items-center justify-center rounded-full bg-amber-400 text-white shadow">
              <Award className="h-8 w-8" aria-hidden />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wide text-amber-800">Coach Ready badge</p>
              <p className="text-lg font-bold text-gray-900">You did it{firstName ? `, ${firstName}` : ''}. You&apos;re Ready to coach.</p>
              <p className="text-sm text-gray-700">{next.feeOpen ? FEE_OPEN_LINE : READY_LINE}</p>
            </div>
          </div>
        ) : (
          <p className="rounded-xl border border-green-300 bg-green-50 p-5 font-medium text-green-900">{next.line}</p>
        )}
        {next.button && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary-200 bg-primary-50 p-5">
            <p className="font-medium text-gray-900">Coach Ready is open for you too. It&apos;s worth doing.</p>
            <Link href={next.button.href} className="inline-flex items-center gap-2 rounded-lg bg-primary-700 px-4 py-2 text-sm font-medium text-white hover:bg-primary-800">
              {next.button.label} <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        )}
      </div>
    )
  }
  if (next.kind === 'BUTTON') {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary-200 bg-primary-50 p-5">
        <p className="font-medium text-gray-900">{next.line}</p>
        <Link href={next.href} className="inline-flex items-center gap-2 rounded-lg bg-primary-700 px-4 py-2 text-sm font-medium text-white hover:bg-primary-800">
          {next.label} <ArrowRight className="h-4 w-4" />
        </Link>
      </div>
    )
  }
  return <p className="rounded-xl border border-gray-200 bg-white p-5 text-gray-800" data-next="ours">{next.line}</p>
}
