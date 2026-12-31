'use client'

/**
 * The word editor (stage 2). Every text of the draft is a field (textFields), grouped by where it shows. Scored
 * questions can swap an answer's low / medium / high. Save keeps problems; Publish is blocked until there are none
 * and the latest words are saved. Two admins can't overwrite each other: the server refuses an older revision.
 */
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useState, useTransition } from 'react'
import type { InterestContent, InterestKindKey } from '@/lib/interests/content'
import { editProblems, fieldProblem, levelName, setLevel, setText, textFields, type TextField } from '@/lib/interests/editor'
import { publishInterestDraft, saveInterestDraft } from '@/lib/actions/interests'

const NAMES: Record<InterestKindKey, string> = { young: 'Young adults (16 to 24)', coach: 'Coaches (18 and over)' }
const btn = 'inline-flex min-h-[44px] items-center rounded-lg px-4 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60'
const primary = `${btn} bg-primary-700 text-white hover:bg-primary-800`
const plain = `${btn} border border-gray-300 bg-white text-gray-900 hover:bg-gray-50`
const when = (iso: string) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago' }).format(new Date(iso)) + ' CT'

export function InterestEditor(p: { kind: InterestKindKey; id: string; number: number; revision: number; content: InterestContent; lastSaved: { by: string | null; at: string } }) {
  const router = useRouter()
  const [content, setContent] = useState(p.content)
  const [saved, setSaved] = useState(() => JSON.stringify(p.content))
  const [revision, setRevision] = useState(p.revision)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [showAll, setShowAll] = useState(false)
  const [pending, start] = useTransition()
  const dirty = JSON.stringify(content) !== saved
  const fields = useMemo(() => textFields(content), [content])
  const problems = useMemo(() => editProblems(content), [content])
  const sections = useMemo(() => {
    const out: { name: string; fields: TextField[]; question: number | null }[] = []
    for (const f of fields) {
      const question = f.path[0] === 'questions' ? (f.path[1] as number) : null
      // Questions are grouped by their place (two questions with the same text stay apart); other parts by section name.
      let s = out.find((x) => (question !== null ? x.question === question : x.question === null && x.name === f.section))
      if (!s) out.push((s = { name: f.section, fields: [], question }))
      s.fields.push(f)
    }
    return out
  }, [fields])

  // Unsaved words: the browser asks before leaving.
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const save = () => start(async () => {
    const sent = content
    const r = await saveInterestDraft({ kind: p.kind, id: p.id, revision, content: sent }).catch(() => ({ ok: false as const, error: 'That didn’t save. Please try again.' }))
    if (r.ok) { setRevision(r.revision); setSaved(JSON.stringify(sent)); setMsg({ ok: true, text: `Saved at ${when(new Date().toISOString())}.` }) }
    else setMsg({ ok: false, text: r.error })
  })
  const publish = () => {
    if (!confirm(`Publish version ${p.number}? It replaces what visitors see. Anyone partway through carries on with the words they started with.`)) return
    start(async () => {
      const r = await publishInterestDraft({ kind: p.kind, id: p.id, revision }).catch(() => ({ ok: false as const, error: 'That didn’t work. Please try again.' }))
      if (r.ok) { setSaved(JSON.stringify(content)); router.push('/admin/assessments') } else setMsg({ ok: false, text: r.error })
    })
  }
  const shown = showAll ? problems : problems.slice(0, 8)

  return (
    <div className="space-y-5">
      <div className="sticky top-16 z-10 -mx-4 border-b border-gray-200 bg-white/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <Link href="/admin/assessments" className="text-sm font-medium text-primary-700 underline">Back to Assessments</Link>
            <h1 className="text-xl font-bold text-gray-900">Edit draft {p.number}: {NAMES[p.kind]}</h1>
            <p className="text-sm text-gray-700">{dirty ? 'Unsaved changes.' : p.lastSaved.by && !msg ? `Last saved by ${p.lastSaved.by} at ${when(p.lastSaved.at)}.` : 'All changes saved.'}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={save} disabled={!dirty || pending} className={dirty ? primary : plain}>Save</button>
            <Link href={`/admin/assessments/preview/${p.kind}?v=${p.id}`} target="_blank" className={plain}>Preview (saved words)</Link>
            <button type="button" onClick={publish} disabled={dirty || pending || problems.length > 0} className={plain} aria-describedby="publish-why">Publish</button>
          </div>
        </div>
        <p id="publish-why" className="mt-1 text-sm text-gray-700">{problems.length ? `${problems.length} ${problems.length === 1 ? 'thing' : 'things'} to fix before publishing.` : dirty ? 'Save first, then publish.' : 'Ready to publish.'}</p>
        {msg && <p role={msg.ok ? 'status' : 'alert'} className={`mt-1 text-sm font-semibold ${msg.ok ? 'text-green-800' : 'text-red-700'}`}>{msg.text}</p>}
      </div>

      {problems.length > 0 && (
        <section aria-labelledby="fix-h" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">
          <h2 id="fix-h" className="font-semibold">To fix before publishing</h2>
          <ul className="mt-2 list-disc space-y-1 ps-5">
            {shown.map((x, i) => <li key={i}>{x.id ? <a href={`#${x.id}`} onClick={() => openFor(x.id!)} className="underline">{x.section} · {x.text}</a> : x.text}</li>)}
          </ul>
          {problems.length > shown.length && <button type="button" onClick={() => setShowAll(true)} className="mt-2 min-h-[44px] font-semibold underline">Show all {problems.length}</button>}
        </section>
      )}

      <p className="text-sm text-gray-700">Every word visitors, coaches and the team see is here. The number of questions and answers stays the same in this release. Use {'{words}'} only where a field lists them.</p>

      {sections.map((s, si) => {
        const bad = s.fields.filter((f) => fieldProblem(f)).length
        const q = s.question !== null ? content.questions[s.question] : null
        return (
          // Keyed by place, not name: a question's section is named after its text, which changes as it is typed.
          <details key={`sec-${si}`} id={`sec-${si}`} open={si === 0} className="rounded-xl border border-gray-200 bg-white">
            <summary className="flex min-h-[48px] cursor-pointer flex-wrap items-center gap-x-3 px-4 py-3 font-semibold text-gray-900">
              <span className="min-w-0 break-words">{s.name}</span>
              {bad > 0 && <span className="text-sm font-semibold text-red-700">{bad} to fix</span>}
            </summary>
            <div className="space-y-4 border-t border-gray-100 px-4 py-4">
              {q && q.type === 'scored' && (
                <fieldset className="rounded-lg bg-gray-50 p-3">
                  <legend className="px-1 text-sm font-semibold text-gray-900">Low, medium and high answers</legend>
                  <p className="text-sm text-gray-700">Choosing a level swaps it with the answer that had it.</p>
                  <div className="mt-2 space-y-2">
                    {q.answers!.map((a, ai) => (
                      <label key={a.id} className="flex flex-wrap items-center gap-3 text-sm">
                        <select value={a.points} onChange={(e) => setContent((c) => setLevel(c, s.question!, ai, Number(e.target.value)))} className="min-h-[44px] rounded-lg border border-gray-300 px-2">
                          {[1, 2, 3].map((n) => <option key={n} value={n}>{levelName(n)}</option>)}
                        </select>
                        <span className="min-w-0 break-words text-gray-900">{a.text || `Answer ${ai + 1}`}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
              {s.fields.map((f) => <Field key={f.id} f={f} onChange={(v) => setContent((c) => setText(c, f.path, v))} />)}
            </div>
          </details>
        )
      })}
    </div>
  )
}

/** Open the section holding a field before jumping to it. */
function openFor(id: string) {
  const el = document.getElementById(id)
  const d = el?.closest('details')
  if (d && !d.open) d.open = true
  setTimeout(() => el?.focus(), 0)
}

function Field({ f, onChange }: { f: TextField; onChange: (v: string) => void }) {
  const problem = fieldProblem(f)
  const len = Array.from(f.value).length
  const long = f.max > 100
  const cls = `mt-1 block w-full rounded-lg border px-3 py-2 text-base text-gray-900 ${problem ? 'border-red-600' : 'border-gray-300'}`
  const describe = `${f.id}-help${problem ? ` ${f.id}-err` : ''}`
  return (
    <div>
      <label htmlFor={f.id} className="block text-sm font-semibold text-gray-900">{f.label}{!f.required && <span className="font-normal text-gray-700"> (can be empty)</span>}</label>
      {long ? (
        <textarea id={f.id} value={f.value} onChange={(e) => onChange(e.target.value)} rows={Math.min(8, Math.max(2, Math.ceil(len / 70)))} aria-invalid={!!problem} aria-describedby={describe} className={cls} />
      ) : (
        <input id={f.id} type="text" value={f.value} onChange={(e) => onChange(e.target.value)} aria-invalid={!!problem} aria-describedby={describe} className={cls} />
      )}
      <p id={`${f.id}-help`} className={`mt-1 text-sm ${len > f.max ? 'font-semibold text-red-700' : 'text-gray-700'}`}>
        {len} of {f.max}{f.words.length ? ` · You can use ${f.words.map((w) => `{${w}}`).join(', ')}` : ''}
      </p>
      {problem && <p id={`${f.id}-err`} className="text-sm font-semibold text-red-700">{problem}</p>}
    </div>
  )
}
