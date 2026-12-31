'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { discardInterestDraft, makeInterestDraft, publishInterestDraft, restartInterestDraft, saveInterestTeamEmail, setInterestOpen, reuseInterestVersion } from '@/lib/actions/interests'

const KIND_NAME = { young: 'Young adults', coach: 'Coaches' } as const
const btn = 'inline-flex min-h-[44px] items-center rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-60'
const primary = `${btn} bg-primary-700 text-white hover:bg-primary-800`
const plain = `${btn} border border-gray-300 bg-white text-gray-900 hover:bg-gray-50`

function useAct() {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const run = (fn: () => Promise<{ ok: true; message: string } | { ok: false; error: string }>) =>
    start(async () => {
      const r = await fn().catch(() => ({ ok: false as const, error: 'That didn’t work. Please try again.' }))
      setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error })
      if (r.ok) router.refresh()
    })
  const note = msg && <p role={msg.ok ? 'status' : 'alert'} className={`mt-2 text-sm ${msg.ok ? 'text-green-800' : 'text-red-700'}`}>{msg.text}</p>
  return { pending, run, note }
}

export function AssessmentActions({ kind, canAct, live, draft, people, editor, restart }: { kind: 'young' | 'coach'; canAct: boolean; people: { slug: string; label: string }[]; editor: boolean; restart: boolean; live: { id: string; number: number } | null; draft: { id: string; number: number; revision: number } | null }) {
  const { pending, run, note } = useAct()
  const [slug, setSlug] = useState('')
  const target = draft ?? live
  const q = (id: string) => `/admin/assessments/preview/${kind}?v=${id}${slug.trim() ? `&slug=${encodeURIComponent(slug.trim())}` : ''}`
  return (
    <div className="mt-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-0 text-sm font-semibold text-gray-900">
          Preview as someone&apos;s link
          <select value={slug} onChange={(e) => setSlug(e.target.value)} className="mt-1 block w-72 max-w-full rounded-lg border border-gray-300 px-3 py-2 font-normal">
            <option value="">Nobody (the team version)</option>
            {people.map((x) => <option key={x.slug} value={x.slug}>{x.label}</option>)}
          </select>
        </label>
        {draft && <Link className={plain} href={q(draft.id)}>Preview draft {draft.number}</Link>}
        {live && <Link className={plain} href={q(live.id)}>Preview live {live.number}</Link>}
        {!target && <span className="text-sm text-gray-700">Nothing to preview yet.</span>}
      </div>
      <div className="mt-3 flex flex-wrap gap-3">
        {draft && editor && canAct && <Link className={primary} href={`/admin/assessments/edit/${draft.id}`}>Edit draft {draft.number}</Link>}
        {draft && <button type="button" disabled={!canAct || pending} className={editor ? plain : primary} onClick={() => { if (confirm(`Publish draft ${draft.number} of ${KIND_NAME[kind]}? It replaces what visitors see.`)) run(() => publishInterestDraft({ kind, id: draft.id, revision: draft.revision })) }}>Publish draft {draft.number}</button>}
        {draft && editor && <button type="button" disabled={!canAct || pending} className={plain} onClick={() => { if (confirm(`Throw away draft ${draft.number} of ${KIND_NAME[kind]}? Its changes are lost. Visitors never saw it.`)) run(() => discardInterestDraft({ kind, id: draft.id, revision: draft.revision })) }}>Throw away draft</button>}
        {!draft && <button type="button" disabled={!canAct || pending} className={plain} onClick={() => run(() => makeInterestDraft(kind))}>Make a new draft</button>}
        {draft && editor && restart && <button type="button" disabled={!canAct || pending} className={plain} onClick={() => { if (confirm(`Start draft ${draft.number} of ${KIND_NAME[kind]} again from the new wording? Your edits to this draft will be replaced by the new wording.`)) run(() => restartInterestDraft({ kind, id: draft.id, revision: draft.revision })) }}>Start again from the new wording</button>}
      </div>
      {draft && editor && restart && <p className="mt-2 text-sm text-gray-700">There is new starting wording. Draft {draft.number} has edits, so it kept its own words.</p>}
      {!canAct && <p className="mt-2 text-sm text-gray-700">Switch back to your own login to publish.</p>}
      {note}
    </div>
  )
}

/** "Use this again": an earlier version goes live again (stage 2). */
export function UseAgainButton({ kind, id, number, canAct }: { kind: 'young' | 'coach'; id: string; number: number; canAct: boolean }) {
  const { pending, run, note } = useAct()
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button type="button" disabled={!canAct || pending} className="min-h-[44px] font-medium text-primary-700 underline disabled:opacity-60" onClick={() => { if (confirm(`Use version ${number} of ${KIND_NAME[kind]} again? It replaces what visitors see now.`)) run(() => reuseInterestVersion({ kind, id })) }}>Use this again</button>
      {note}
    </span>
  )
}

export function OpenToggle({ kind, open, canAct, blocked }: { kind: 'young' | 'coach'; open: boolean; canAct: boolean; blocked: boolean }) {
  const { pending, run, note } = useAct()
  // While anything else is missing, Open is a quiet disabled button; the reasons are listed beside it.
  if (!open && blocked) {
    return (
      <div className="text-right">
        <button type="button" disabled aria-describedby={`why-${kind}`} className={`${plain} cursor-not-allowed text-gray-700`}>Open it</button>
        <p id={`why-${kind}`} className="mt-1 max-w-[16rem] text-sm text-gray-700">Can&apos;t open until everything listed is in place.</p>
      </div>
    )
  }
  return (
    <div className="text-right">
      <button type="button" disabled={!canAct || pending} className={open ? plain : primary} onClick={() => run(() => setInterestOpen({ kind, open: !open }))}>{open ? 'Close it' : 'Open it'}</button>
      {note}
    </div>
  )
}

export function TeamEmailForm({ initial, canAct }: { initial: string; canAct: boolean }) {
  const { pending, run, note } = useAct()
  const [v, setV] = useState(initial)
  return (
    <form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); run(() => saveInterestTeamEmail(v)) }}>
      <label className="text-sm font-semibold text-gray-900">
        Email
        <input type="email" value={v} onChange={(e) => setV(e.target.value)} placeholder="name@example.com" className="mt-1 block w-72 max-w-full rounded-lg border border-gray-300 px-3 py-2 font-normal" />
      </label>
      <button type="submit" disabled={!canAct || pending} className={plain}>Save</button>
      {note}
    </form>
  )
}
