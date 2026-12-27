import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ArrowRight, CheckCircle2, Clock, Hourglass, Sparkles, UserCircle } from 'lucide-react'
import { auth } from '@/lib/auth'
import { loadCoachPathPage } from '@/lib/coach-path/coach-ready'
import { keepLine, type BoxState, type CoachBox } from '@/lib/coach-path/boxes'

/**
 * Coach path (Release 2): three boxes and one next step, in place of the old checklist. The coach never
 * ticks anything here; staff record Meet us and Practice night, and passing Coach Ready ticks itself.
 */
export default async function CoachPathPage() {
  const session = await auth()
  if (!session || session.user.role !== 'COACH') redirect('/login')

  const data = await loadCoachPathPage(session.user.id)
  if (!data) redirect('/login')
  const { view, ambassadors, groups, profile } = data
  const keep = view.next.kind === 'READY' || view.next.kind === 'HOLD' ? null : keepLine(ambassadors, groups)

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold text-gray-900">Coach path</h1>
        {view.next.kind !== 'HOLD' && <p className="mt-1 text-gray-600">Three steps, and you&apos;re ready to welcome young people. {view.doneCount} of 3 done.</p>}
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
          {keep && <p className="rounded-xl border border-green-200 bg-green-50 p-4 text-sm text-green-900">{keep}</p>}

          <ol className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {view.boxes.map((b, i) => (
              <Box key={b.key} b={b} n={i + 1} />
            ))}
          </ol>

          <NextStepPanel next={view.next} />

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

const STATE_STYLE: Record<BoxState, { ring: string; label: string; Icon: typeof CheckCircle2; icon: string }> = {
  DONE: { ring: 'border-green-300 bg-green-50', label: 'Done', Icon: CheckCircle2, icon: 'text-green-700' },
  YOURS: { ring: 'border-primary-300 bg-white', label: 'Your turn', Icon: Sparkles, icon: 'text-primary-700' },
  OURS: { ring: 'border-gray-200 bg-white', label: "We're on it", Icon: Clock, icon: 'text-gray-500' },
  SOON: { ring: 'border-gray-200 bg-gray-50', label: 'Coming soon', Icon: Hourglass, icon: 'text-gray-500' },
}

function Box({ b, n }: { b: CoachBox; n: number }) {
  const st = STATE_STYLE[b.state]
  return (
    <li className={`rounded-xl border p-4 ${st.ring}`} data-box={b.key} data-state={b.state}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">Step {n}</span>
        <span className={`inline-flex items-center gap-1 text-xs font-medium ${st.icon}`}>
          <st.Icon className="h-4 w-4" /> {st.label}
        </span>
      </div>
      <h2 className="mt-2 text-lg font-semibold text-gray-900">{b.title}</h2>
      <p className="mt-1 text-sm text-gray-700">{b.line}</p>
    </li>
  )
}

function NextStepPanel({ next }: { next: Exclude<import('@/lib/coach-path/boxes').NextStep, { kind: 'HOLD' }> }) {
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
  if (next.kind === 'READY') {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-green-300 bg-green-50 p-5">
        <p className="font-medium text-green-900">{next.line}</p>
        <Link href="/coach" className="inline-flex items-center gap-2 rounded-lg bg-primary-700 px-4 py-2 text-sm font-medium text-white hover:bg-primary-800">
          Go to my home page <ArrowRight className="h-4 w-4" />
        </Link>
      </div>
    )
  }
  return <p className="rounded-xl border border-gray-200 bg-white p-5 text-gray-800" data-next="ours">{next.line}</p>
}
