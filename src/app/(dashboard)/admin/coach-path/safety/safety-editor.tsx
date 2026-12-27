'use client'

import Link from 'next/link'
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { publishSafetyPage, saveSafetyPage, unpublishSafetyPage } from '@/lib/actions/safety-page'
import { publishProblems, SAFETY_TOKENS, type SafetyPage } from '@/lib/coach-path/safety-page'
import { SafetyPageView } from '@/components/coach-path/safety-page-view'

type Fields = Pick<SafetyPage, 'text' | 'contactName' | 'contactPhone' | 'backupName' | 'backupPhone'>

const input = 'mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-base text-gray-900 focus:border-primary-700 focus:outline-none focus:ring-2 focus:ring-primary-200'
const card = 'rounded-2xl border border-gray-200 bg-white p-4 sm:p-6'
const btn = 'inline-flex min-h-11 items-center rounded-lg px-4 text-sm font-semibold disabled:opacity-50'

export function SafetyEditor({ initial, publishedAt, publishedBy, viewingAs }: { initial: Fields; publishedAt: string | null; publishedBy: string | null; viewingAs: boolean }) {
  const router = useRouter()
  const [f, setF] = useState<Fields>(initial)
  const [saved, setSaved] = useState<Fields>(initial)
  const [approved, setApproved] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string; problems?: string[] } | null>(null)
  const [busy, start] = useTransition()
  const dirty = JSON.stringify(f) !== JSON.stringify(saved)
  const problems = publishProblems(saved)
  const set = (k: keyof Fields) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value })

  const run = (fn: () => Promise<{ ok: true; message: string } | { ok: false; error: string; problems?: string[] }>, after?: () => void) =>
    start(async () => {
      const r = await fn()
      setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error, problems: r.problems })
      if (r.ok) { after?.(); router.refresh() }
    })

  return (
    <div className="space-y-5">
      {viewingAs && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Switch back to your own login to change this page.</p>}
      {msg && (
        <div role="status" className={`rounded-lg p-3 text-sm ${msg.ok ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-800'}`}>
          {msg.text}
          {msg.problems && <ul className="mt-1 list-disc pl-5">{msg.problems.map((p) => <li key={p}>{p}</li>)}</ul>}
        </div>
      )}

      <section className={card} aria-labelledby="status-h">
        <h2 id="status-h" className="text-lg font-semibold text-gray-900">Status</h2>
        {publishedAt ? (
          <>
            <p className="mt-1 text-sm text-gray-700">
              Published on {new Date(publishedAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}{publishedBy ? ` by ${publishedBy}` : ''}.
              Ambassadors, parents and coaches see &ldquo;Who to tell&rdquo; in their menu. Saving a change updates the live page at once.
            </p>
            <div className="mt-3 flex flex-wrap gap-3">
              <Link href="/safety" className={`${btn} border border-gray-300 text-gray-800`}>Open the page</Link>
              <button type="button" disabled={busy || viewingAs} onClick={() => { if (confirm('Unpublish the safety page? Nobody but admins will see it.')) run(() => unpublishSafetyPage()) }} className={`${btn} border border-red-300 text-red-700`}>
                Unpublish
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="mt-1 text-sm text-gray-700">Not published. Only admins can see it.</p>
            {problems.length > 0 ? (
              <div className="mt-2 text-sm text-gray-800">
                <p className="font-semibold">Before it can be published:</p>
                <ul className="mt-1 list-disc pl-5">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
              </div>
            ) : dirty ? (
              <p className="mt-2 text-sm text-gray-800">Save your changes first, then publish.</p>
            ) : (
              <div className="mt-3 space-y-3">
                <label className="flex items-start gap-2 text-sm text-gray-900">
                  <input type="checkbox" className="mt-1 h-5 w-5" checked={approved} onChange={(e) => setApproved(e.target.checked)} />
                  <span>Pervis has read and approved this text and both contacts.</span>
                </label>
                <button type="button" disabled={busy || viewingAs || !approved} onClick={() => run(() => publishSafetyPage(true))} className={`${btn} bg-primary-700 text-white`}>
                  Publish
                </button>
              </div>
            )}
            <Link href="/safety" className="mt-3 inline-block text-sm font-medium text-primary-700 underline">Preview the page</Link>
          </>
        )}
      </section>

      <section className={card} aria-labelledby="who-h">
        <h2 id="who-h" className="text-lg font-semibold text-gray-900">Who to tell</h2>
        <p className="mt-1 text-sm text-gray-600">Both people need a name and a phone number before the page can go live. The numbers become tap-to-call.</p>
        <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="block text-sm font-medium text-gray-800">Safety contact&apos;s name<input className={input} value={f.contactName} onChange={set('contactName')} maxLength={80} /></label>
          <label className="block text-sm font-medium text-gray-800">Safety contact&apos;s phone<input className={input} type="tel" value={f.contactPhone} onChange={set('contactPhone')} maxLength={30} placeholder="555-123-4567" /></label>
          <label className="block text-sm font-medium text-gray-800">Backup contact&apos;s name<input className={input} value={f.backupName} onChange={set('backupName')} maxLength={80} /></label>
          <label className="block text-sm font-medium text-gray-800">Backup contact&apos;s phone<input className={input} type="tel" value={f.backupPhone} onChange={set('backupPhone')} maxLength={30} placeholder="555-123-4567" /></label>
        </div>
      </section>

      <section className={card} aria-labelledby="text-h">
        <h2 id="text-h" className="text-lg font-semibold text-gray-900">The text</h2>
        <p className="mt-1 text-sm text-gray-600">
          A line starting &ldquo;# &rdquo; is the title, &ldquo;## &rdquo; a heading, &ldquo;- &rdquo; a bullet, &ldquo;1. &rdquo; a numbered step, and **words** are bold. {SAFETY_TOKENS.contactName}, {SAFETY_TOKENS.contactPhone}, {SAFETY_TOKENS.backupName} and {SAFETY_TOKENS.backupPhone} are filled in from the boxes above and must stay in the text. The &ldquo;Need to tell someone now?&rdquo; buttons under the title come from the boxes.
        </p>
        <label className="sr-only" htmlFor="safety-text">The text</label>
        <textarea id="safety-text" className={`${input} min-h-[28rem] font-mono text-sm`} value={f.text} onChange={set('text')} maxLength={12000} />
        <div className="mt-3 flex flex-wrap gap-3">
          <button type="button" disabled={busy || viewingAs || !dirty} onClick={() => run(() => saveSafetyPage(f), () => setSaved(f))} className={`${btn} bg-primary-700 text-white`}>
            {publishedAt ? 'Save (updates the live page)' : 'Save draft'}
          </button>
          {dirty && <button type="button" disabled={busy} onClick={() => setF(saved)} className={`${btn} border border-gray-300 text-gray-800`}>Undo changes</button>}
        </div>
      </section>

      <section className={card} aria-labelledby="prev-h">
        <h2 id="prev-h" className="mb-3 text-lg font-semibold text-gray-900">Preview{dirty ? ' (not saved yet)' : ''}</h2>
        <SafetyPageView page={f} />
      </section>
    </div>
  )
}
