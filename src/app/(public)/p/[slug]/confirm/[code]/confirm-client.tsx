'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { confirmProgramSignup } from '@/lib/actions/program-pages'

const names = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)

export function ConfirmClient({ slug, code, programName, childNames, done }: { slug: string; code: string; programName: string; childNames: string[]; done: boolean }) {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const who = names(childNames) || 'your child'

  const go = () => start(async () => {
    setError(null)
    const r = await confirmProgramSignup(slug, code)
    if ('error' in r) { setError(r.error); return }
    router.push(`/p/${slug}/r/${r.token}`)
  })

  return (
    <div className="space-y-4 rounded-xl border bg-white p-6">
      <h1 className="text-xl font-bold text-gray-900">{done ? 'Already confirmed' : 'Please confirm'}</h1>
      <p className="text-gray-700">
        {done ? `You've already confirmed ${who} for ${programName}.` : `Someone signed up ${who} for ${programName}. If this was you, tap below to continue.`}
      </p>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <button type="button" onClick={go} disabled={pending} className="min-h-[44px] w-full rounded-lg bg-primary-700 px-4 font-semibold text-white disabled:opacity-60">
        {pending ? 'One moment...' : done ? 'Open my page' : 'Yes, this was me. Continue'}
      </button>
      {!done && <p className="text-sm text-gray-600">If this wasn&apos;t you, close this page and nothing more will happen.</p>}
    </div>
  )
}
