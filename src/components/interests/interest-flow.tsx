'use client'

/**
 * One interest assessment, as the visitor sees it (also the admin preview). Layout, drawings and colors follow the
 * sample page; every word comes from the version's content. Answers stay in this tab (sessionStorage, with the
 * version id) and never leave the browser in stage 1: the only thing sent is a count of the event, never an answer.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fill, type InterestAnswers, type InterestContent, type InterestKindKey, type Question } from '@/lib/interests/content'
import { buildResult, type AgeBand, type InterestResult } from '@/lib/interests/result'
import type { InterestPerson } from '@/lib/interests/server'
import { sampleAnswers, type SamplePerson } from '@/lib/interests/samples'
import { HeroDrawing, SceneDrawing } from './drawings'
import { ageLockKey, applyAnswer, flowPos, inviteAge, nextLock, readAgeLock, screenForStep, showNotThisPerson, stepOf, writeAgeLock, type AgeLock, type Screen } from '@/lib/interests/visit'

export interface InterestFlowProps {
  kind: InterestKindKey
  content: InterestContent
  versionId: string
  versionNumber: number
  slug: string | null
  via: string | null
  person: InterestPerson | null
  replyBy: 'COACH' | 'TEAM'
  /** Admin preview: no counting, its own saved state, "Fill in" buttons with the sample people, links to the other preview. */
  preview?: { samples: SamplePerson[]; links: Record<InterestKindKey, string> } | null
}

type Pick = '' | 'book' | 'write' | 'teen' | 'week' | 'no'
interface Saved {
  versionId: string
  at: 'start' | 'quiz' | 'result'
  i: number
  answers: InterestAnswers
  pick: Pick
  started: boolean
  /** Events already counted in this visit: each question is counted once, however often Back is used. */
  counted: string[]
}

const fresh = (versionId: string): Saved => ({ versionId, at: 'start', i: 0, answers: { picks: {} }, pick: '', started: false, counted: [] })

const COLORS = {
  young: { '--main': '#cc0a55', '--deep': '#8a0439', '--mark': '#ffa515', '--say': '#b8084b' },
  coach: { '--main': '#0a6a87', '--deep': '#06455a', '--mark': '#ffa515', '--say': '#0a6a87' },
} as const

const ansBtn = 'w-full rounded-[14px] bg-white px-[18px] py-[14px] min-h-[52px] text-start text-[17px] font-semibold leading-snug text-[#101a2b] hover:bg-[#ffedd0] focus:outline-none focus-visible:ring-[3px] focus-visible:ring-[var(--mark)] focus-visible:ring-offset-2'
const goBtn = 'inline-flex min-h-[50px] items-center rounded-full bg-[var(--mark)] px-[26px] py-[13px] font-bold text-[#101a2b] disabled:opacity-60 focus:outline-none focus-visible:ring-[3px] focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--main)]'
const linkBtn = 'min-h-[44px] px-1 font-bold underline underline-offset-4 focus:outline-none focus-visible:ring-[3px] focus-visible:ring-[var(--mark)]'
const pillBtn = 'min-h-[44px] rounded-full border-[1.5px] border-current px-4 py-2 text-[15px] font-bold focus:outline-none focus-visible:ring-[3px] focus-visible:ring-[var(--mark)]'
const softBtn = 'min-h-[52px] rounded-[14px] px-[18px] py-[14px] text-start font-semibold focus:outline-none focus-visible:ring-[3px] focus-visible:ring-[var(--mark)] focus-visible:ring-offset-2'

function PersonBadge({ person, notThis, clamp, content, dark }: { person: InterestPerson; notThis: boolean; clamp: boolean; content: InterestContent; dark: boolean }) {
  const role = person.role === 'COACH' ? content.ui.coachLabel : content.ui.ambassadorLabel
  return (
    <div className="flex items-start gap-3" data-person>
      {person.photoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={person.photoUrl} alt={fill(content.ui.photoAlt, { name: person.first })} className="h-12 w-12 flex-none rounded-full border-2 border-white object-cover sm:h-16 sm:w-16" />
      ) : (
        <span aria-hidden className="flex h-12 w-12 flex-none items-center justify-center rounded-full border-2 border-white bg-[var(--mark)] text-xl font-bold text-[#101a2b] sm:h-16 sm:w-16">{person.initials}</span>
      )}
      <div className="min-w-0 text-[15px] leading-snug">
        <p className="font-bold break-words">{person.first} <span className="font-normal">· {role}</span></p>
        {person.why && <p className={`mt-0.5 break-words ${clamp ? 'line-clamp-2 sm:line-clamp-none' : ''} ${dark ? 'text-white' : ''}`}>“{person.why}”</p>}
        {notThis && <p className="mt-0.5 font-semibold break-words">{fill(content.contact.notThisPerson, { name: person.first })}</p>}
      </div>
    </div>
  )
}

export function InterestFlow(p: InterestFlowProps) {
  const { content: c, kind } = p
  const key = p.preview ? `nt-interest-preview-${p.versionId}` : `nt-interest-${kind}`
  const [s, setS] = useState<Saved>(() => fresh(p.versionId))
  const lockKey = ageLockKey(kind, !!p.preview)
  const [lock, setLock] = useState<AgeLock>('')
  const [loaded, setLoaded] = useState(false)
  const [takesOpen, setTakesOpen] = useState(false)
  const [adult, setAdult] = useState(false)
  const [copied, setCopied] = useState<'' | 'ok' | 'fail'>('')
  const [announce, setAnnounce] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const moved = useRef(false)

  // Restore this tab's answers, only for the same version (a publish or an app update never mixes versions).
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(key)
      const v = raw ? (JSON.parse(raw) as Saved) : null
      const ok = v && v.versionId === p.versionId && v.answers && typeof v.answers.picks === 'object'
      const start = ok ? { ...fresh(p.versionId), ...v } : fresh(p.versionId)
      if (!ok && raw) sessionStorage.removeItem(key)
      setS(start)
      // This screen becomes the current history entry; nothing goes in the address.
      // (A reload keeps its place in the history: ntPos is read back from the entry.)
      history.replaceState({ ...(history.state ?? {}), ntFlow: key, ntStep: stepOf(start, c.questions.length), ntPos: flowPos(history.state, key) }, '')
    } catch {
      /* storage off or broken: start fresh */
    }
    setLock(readAgeLock(typeof sessionStorage === 'undefined' ? null : sessionStorage, lockKey))
    setLoaded(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, lockKey, p.versionId])

  // The browser (or phone) Back button: the previous question, then the first screen, then out of the page.
  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      const st = e.state as { ntFlow?: string; ntStep?: number } | null
      if (st?.ntFlow !== key || typeof st.ntStep !== 'number') return
      moved.current = true
      const step = st.ntStep
      setS((x) => ({ ...x, ...screenForStep(c, x.answers, step) }))
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [c, key])

  useEffect(() => {
    if (!loaded) return
    try { sessionStorage.setItem(key, JSON.stringify(s)) } catch { /* storage full or off */ }
  }, [s, key, loaded])

  // Events already counted in this visit (kept with the answers, so a reload doesn't count them again).
  const counted = useRef<Set<string>>(new Set())
  useEffect(() => { counted.current = new Set(s.counted ?? []) }, [s.counted])
  const count = useCallback((event: string) => {
    if (p.preview || counted.current.has(event)) return
    counted.current.add(event)
    setS((x) => ({ ...x, counted: [...(x.counted ?? []), event] }))
    // Fire and forget, never awaited: a failed or refused count never slows or stops the visitor.
    try {
      void fetch('/api/interests/event', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, versionNumber: p.versionNumber, slug: p.slug, event }) }).catch(() => undefined)
    } catch { /* offline */ }
  }, [kind, p.preview, p.slug, p.versionNumber])

  const total = c.questions.length
  const q: Question | undefined = c.questions[s.i]
  const result: InterestResult | null = useMemo(() => (s.at === 'result' ? buildResult(c, s.answers) : null), [c, s.at, s.answers])

  // Focus the new heading on every screen change (not on the first load).
  useEffect(() => {
    if (!moved.current) return
    heading.current?.focus({ preventScroll: true })
    heading.current?.closest('[data-flow]')?.scrollIntoView({ block: 'start' })
    setAnnounce(s.at === 'quiz' ? fill(c.ui.progress, { n: String(s.i + 1), total: String(total) }) : '')
  }, [s.at, s.i, c.ui.progress, total])

  /** Move to another screen; a new screen gets its own history entry (`replace` for Start over). */
  const go = (next: Partial<Saved>, how: 'push' | 'replace' = 'push') => {
    moved.current = true
    const screen: Screen = { at: next.at ?? s.at, i: next.i ?? s.i }
    const step = stepOf(screen, total)
    if (how === 'replace' || step !== stepOf(s, total)) {
      try {
        const pos = flowPos(history.state, key)
        if (how === 'replace') history.replaceState({ ntFlow: key, ntStep: step, ntPos: pos }, '')
        else history.pushState({ ntFlow: key, ntStep: step, ntPos: pos + 1 }, '')
      } catch { /* history off */ }
    }
    setS((x) => ({ ...x, ...next }))
  }

  const answer = (qi: number, answerId: string) => {
    const question = c.questions[qi]
    const answers = applyAnswer(c, s.answers, question.id, answerId)
    const chosen = question.answers?.find((a) => a.id === answerId)
    if (!s.started) count('STARTED')
    if (question.type === 'want' && chosen?.own) { setS((x) => ({ ...x, answers, started: true })); return }
    advance(qi, answers)
  }

  /** After question `qi`: the next question, or (it was the last, a tap question) the results. */
  const advance = (qi: number, answers: InterestAnswers) => {
    const ni = qi + 1
    if (!c.questions[ni]) { finish(answers); return }
    count(`Q:${c.questions[ni].id}`)
    go({ answers, i: ni, at: 'quiz', started: true })
  }

  /** The results. Counted once per visit (Back and a second tap don't count again: `count` skips what's counted). */
  const finish = (given: InterestAnswers) => {
    // Without a typed question, a typed text left in saved answers is dropped (it's never shown either way).
    const answers: InterestAnswers = { ...given }
    if (!c.questions.some((x) => x.type === 'text')) delete answers.text
    if (!buildResult(c, answers)) return
    count('FINISHED')
    if (c.questions.some((x) => x.type === 'want' && x.answers?.find((a) => a.id === answers.picks[x.id])?.own)) count('OWN_WORDS')
    go({ answers, at: 'result', started: true })
  }

  const back = () => {
    // An entry of ours behind this one: let the browser go there (popstate shows it). Else move in place.
    if (flowPos(history.state, key) > 0) { history.back(); return }
    if (s.i > 1) go({ i: s.i - 1 }, 'replace'); else go({ i: 0, at: 'start' }, 'replace')
  }
  // Start over clears the answers, never the under-18 lock (it has its own key).
  // The answers go first (storage and screen), then the history goes back to this page's first entry, so one more
  // Back leaves the page and Forward only finds empty screens (nothing old comes back).
  const startOver = () => {
    try { sessionStorage.removeItem(key) } catch { /* off */ }
    setTakesOpen(false); setAdult(false); setCopied('')
    moved.current = true
    setS(fresh(p.versionId))
    const pos = flowPos(history.state, key)
    try {
      if (pos > 0) history.go(-pos)
      else history.replaceState({ ntFlow: key, ntStep: 0, ntPos: 0 }, '')
    } catch { /* history off */ }
  }

  const fillSample = (sp: SamplePerson) => go({ ...fresh(p.versionId), answers: sampleAnswers(c, sp), at: 'result', started: true })

  const style = COLORS[kind] as unknown as React.CSSProperties
  const help = <footer className="px-4 py-6 text-[15px] sm:px-[5vw]"><p className="mx-auto max-w-[1120px]">{c.results.help}</p></footer>

  const previewBar = p.preview && (
    <div className="bg-amber-100 px-4 py-3 text-[15px] text-amber-950 sm:px-[5vw]">
      <div className="mx-auto flex max-w-[1120px] flex-wrap items-center gap-2">
        <span className="font-bold">Preview, version {p.versionNumber}. Nothing is saved, counted or sent.</span>
        {p.preview.samples.map((sp) => (
          <button key={sp.name} type="button" onClick={() => fillSample(sp)} className="min-h-[44px] rounded-full border border-amber-900 px-3 py-1 font-semibold">Fill in {sp.name}: {sp.label.toLowerCase()}</button>
        ))}
      </div>
    </div>
  )

  if (!loaded) return <div style={style} className="min-h-[60vh] bg-[var(--main)]" />

  // ---------- start: the first question ----------
  if (s.at === 'start' || !q && s.at !== 'result') {
    const first = c.questions[0]
    return (
      <div style={style} data-flow>
        {previewBar}
        <main className="bg-[var(--main)] px-4 py-6 text-white sm:px-[5vw] sm:py-12">
          <div className="mx-auto grid max-w-[1120px] grid-cols-1 items-center gap-8 md:grid-cols-2 md:gap-14">
            <div className="flex flex-col gap-4">
              {p.person && <PersonBadge person={p.person} notThis={false} clamp content={c} dark />}
              <h1 ref={heading} tabIndex={-1} className="text-[28px] font-bold leading-tight focus:outline-none focus-visible:outline-none focus-visible:ring-0 focus-visible:ring-offset-0 sm:text-[40px] lg:text-[54px] lg:leading-[1.1]">{c.title}</h1>
              <p className="order-3 text-[17px] sm:text-[19px] md:order-2">{c.intro}</p>
              <div className="order-2 grid gap-2.5 md:order-3">
                {first.answers!.map((a) => (
                  <button key={a.id} type="button" aria-pressed={s.answers.picks[first.id] === a.id} onClick={() => answer(0, a.id)} className={`${ansBtn} ${s.answers.picks[first.id] === a.id ? 'shadow-[inset_0_0_0_4px_var(--mark)]' : ''}`}>{a.text}</button>
                ))}
              </div>
              <p className="order-4 text-[15px]">{c.fine}</p>
            </div>
            <div><HeroDrawing kind={kind} label={c.ui.heroAlt} /></div>
          </div>
        </main>
        {help}
      </div>
    )
  }

  // ---------- one question per screen ----------
  if (s.at === 'quiz' && q) {
    const picked = q.answers?.find((a) => a.id === s.answers.picks[q.id])
    const ownOpen = q.type === 'want' && !!picked?.own
    return (
      <div style={style} data-flow>
        {previewBar}
        <main className="bg-[var(--main)] px-4 py-6 text-white sm:px-[5vw] sm:py-12">
          <div className="mx-auto min-h-[420px] max-w-[680px]">
            <div className="flex items-center gap-3.5 text-[15px] font-bold">
              <button type="button" onClick={back} className={linkBtn}>{c.ui.back}</button>
              <span aria-hidden className="h-2 flex-1 overflow-hidden rounded-full bg-white/30"><span className="block h-full bg-[var(--mark)]" style={{ width: `${((s.i + 1) / total) * 100}%` }} /></span>
              <span>{fill(c.ui.progress, { n: String(s.i + 1), total: String(total) })}</span>
            </div>
            <p className="sr-only" aria-live="polite">{announce}</p>
            {q.type === 'text' ? (
              <TextQuestion key={q.id} q={q} c={c} initial={s.answers.text ?? ''} headingRef={heading} onDone={(t) => finish({ ...s.answers, text: t.trim() })} />
            ) : (
              <>
                <h2 ref={heading} tabIndex={-1} className="mt-5 text-[25px] font-bold leading-tight focus:outline-none focus-visible:outline-none focus-visible:ring-0 focus-visible:ring-offset-0 sm:text-[34px]">{q.text}</h2>
                <div className="mt-5 grid gap-2.5">
                  {q.answers!.map((a) => (
                    <button key={a.id} type="button" aria-pressed={picked?.id === a.id} onClick={() => answer(s.i, a.id)} className={`${ansBtn} ${picked?.id === a.id ? 'shadow-[inset_0_0_0_4px_var(--mark)]' : ''}`}>{a.text}</button>
                  ))}
                </div>
                {ownOpen && (
                  <OwnWords key={`own-${q.id}`} c={c} initial={s.answers.own ?? ''} onDone={(own) => advance(s.i, { ...s.answers, own })} />
                )}
              </>
            )}
          </div>
        </main>
        {help}
      </div>
    )
  }

  // ---------- results ----------
  if (!result) {
    // Saved answers that no longer fit (shouldn't happen: the version id is checked). Start again.
    return (
      <div style={style} data-flow>
        {previewBar}
        <main className="bg-[var(--main)] px-4 py-10 text-white sm:px-[5vw]"><div className="mx-auto max-w-[680px]"><button type="button" onClick={startOver} className={goBtn}>{c.ui.startOver}</button></div></main>
        {help}
      </div>
    )
  }

  const age = kind === 'young' ? inviteAge(lock, result.ageBand) : null
  const links = p.preview?.links ?? { young: '/start/young-adults', coach: '/start/coach' }
  return (
    <div style={style} data-flow>
      {previewBar}
      <main className="bg-[var(--main)] px-4 py-8 text-white sm:px-[5vw] sm:py-14">
        <div className="mx-auto grid max-w-[1120px] grid-cols-1 items-center gap-6 md:grid-cols-[6fr_5fr] md:gap-12">
          <div>
            <p className="mb-2 text-[15px]">{result.eyebrow}</p>
            <h1 ref={heading} tabIndex={-1} className="text-[34px] font-bold leading-tight [overflow-wrap:anywhere] focus:outline-none focus-visible:outline-none focus-visible:ring-0 focus-visible:ring-offset-0 sm:text-[46px] lg:text-[54px] lg:leading-[1.1]">{result.headline}</h1>
            <p className="mt-3.5 text-[20px] font-bold sm:text-[25px]">{result.when}</p>
            <p className="mt-3.5 text-[19px]">{result.scene}</p>
            <p className="mt-3.5 text-[19px]">{result.closing}</p>
          </div>
          <div><SceneDrawing drawing={result.drawing} label={c.ui.sceneAlt} /></div>
        </div>
      </main>

      <section className="px-4 py-8 sm:px-[5vw] sm:py-14">
        <div className="mx-auto grid max-w-[1120px] grid-cols-1 gap-8 md:grid-cols-2 md:gap-16">
          <div>
            <h2 className="text-[26px] font-bold sm:text-[38px]">{result.startedHeading}</h2>
            {result.quote && (
              <div className="mt-4 rounded-2xl bg-[#f3f1ee] px-5 py-4">
                <b className="block text-[15px] text-[var(--say)]">{result.quote.label}</b>
                <span className="text-[21px] font-semibold leading-snug [overflow-wrap:anywhere]">“{result.quote.text}”</span>
              </div>
            )}
            {result.proofs.length ? (
              <ul className="mt-4 grid gap-3.5">
                {result.proofs.map((t) => (
                  <li key={t} className="relative ps-[34px] before:absolute before:start-0 before:top-1 before:h-[18px] before:w-[18px] before:rounded-full before:bg-[#7db928]">{t}</li>
                ))}
              </ul>
            ) : (
              <p className="mt-4">{result.nothingYet}</p>
            )}
          </div>
          <div>
            <h2 className="text-[26px] font-bold sm:text-[38px]">{result.levelsHeading}</h2>
            {result.levels.map((l) => (
              <div key={l.id} className="mt-[18px]">
                <div className="flex flex-wrap justify-between gap-x-3 gap-y-0.5"><strong className="text-[18px]">{l.name}</strong><em className="font-bold not-italic text-[var(--say)]">{l.label}</em></div>
                <span aria-hidden className="mt-1.5 grid grid-cols-3 gap-[5px]">{[0, 1, 2].map((i) => <i key={i} className={`h-3 rounded-full ${i <= l.level ? 'bg-[var(--main)]' : 'bg-[#c9c6c1]'}`} />)}</span>
                {l.note && <small className="text-[14px]">{l.note}</small>}
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="bg-[var(--deep)] px-4 py-8 text-white sm:px-[5vw] sm:py-14">
        <div className="mx-auto grid max-w-[1120px] grid-cols-1 items-center gap-8 md:grid-cols-2 md:gap-16">
          <div>
            <h2 className="text-[26px] font-bold sm:text-[38px]">{result.nextHeading}</h2>
            <p className="mt-3">{result.next}</p>
          </div>
          <div className="rounded-[22px] bg-[var(--mark)] p-5 text-[#101a2b] sm:p-8">
            <h3 className="text-[20px] font-bold">{result.stepHeading}</h3>
            <p className="my-3 text-[20px] font-semibold leading-snug sm:text-[25px]">{result.step}</p>
            <button type="button" className={pillBtn} onClick={() => navigator.clipboard?.writeText(result.step).then(() => setCopied('ok'), () => setCopied('fail')) ?? setCopied('fail')}>
              {copied === 'ok' ? c.ui.copied : copied === 'fail' ? c.ui.copyFailed : c.ui.copy}
            </button>
          </div>
        </div>
      </section>

      <section className="px-4 py-8 sm:px-[5vw] sm:py-14" aria-labelledby="invite-h">
        <div className="mx-auto max-w-[1120px]">
          <Invite c={c} kind={kind} age={age} doubt={result.doubt} pick={s.pick} person={p.person} replyBy={p.replyBy} slug={p.preview ? null : p.slug} via={p.preview ? null : p.via} links={links}
            adult={adult} setAdult={setAdult} takesOpen={takesOpen} setTakesOpen={setTakesOpen}
            onPick={(pick) => setS((x) => ({ ...x, pick }))}
            lock={(a) => { const n = nextLock(lock, a as AgeBand | null); if (n !== lock) { setLock(n); writeAgeLock(sessionStorage, lockKey, n) } }} />
        </div>
      </section>

      <footer className="px-4 py-6 text-[15px] sm:px-[5vw]">
        <div className="mx-auto flex max-w-[1120px] flex-wrap items-center gap-x-3 gap-y-2">
          <p>{c.results.footer}</p>
          <button type="button" onClick={startOver} className={pillBtn}>{c.ui.startOver}</button>
        </div>
        <p className="mx-auto mt-4 max-w-[1120px]">{c.results.help}</p>
      </footer>
    </div>
  )
}

function OwnWords({ c, initial, onDone }: { c: InterestContent; initial: string; onDone: (own: string) => void }) {
  const [v, setV] = useState(initial)
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => { ref.current?.focus() }, [])
  const ok = v.trim().length > 0
  return (
    <form className="mt-5" onSubmit={(e) => { e.preventDefault(); if (ok) onDone(v.trim()) }}>
      <label htmlFor="own-words" className="block font-bold">{c.own.label}</label>
      <p className="mt-1 text-[15px]">{c.own.hint}</p>
      <input ref={ref} id="own-words" type="text" value={v} maxLength={c.own.maxLength} onChange={(e) => setV(e.target.value)} autoComplete="off" className="mt-2 w-full rounded-[14px] bg-white px-[18px] py-[15px] text-[17px] text-[#101a2b]" />
      <div className="mt-3"><button type="submit" disabled={!ok} className={goBtn}>{c.ui.ownContinue}</button></div>
    </form>
  )
}

function TextQuestion({ q, c, initial, headingRef, onDone }: { q: Question; c: InterestContent; initial: string; headingRef: React.RefObject<HTMLHeadingElement | null>; onDone: (t: string) => void }) {
  const [v, setV] = useState(initial)
  return (
    <form onSubmit={(e) => { e.preventDefault(); onDone(v) }}>
      <h2 ref={headingRef} tabIndex={-1} className="mt-5 text-[25px] font-bold leading-tight focus:outline-none focus-visible:outline-none focus-visible:ring-0 focus-visible:ring-offset-0 sm:text-[34px]"><label htmlFor="f-text">{q.text}</label></h2>
      {q.hint && <p className="mt-3 text-[15px]">{q.hint}</p>}
      <input id="f-text" type="text" value={v} maxLength={q.maxLength ?? 140} onChange={(e) => setV(e.target.value)} autoComplete="off" className="mt-2 w-full rounded-[14px] bg-white px-[18px] py-[15px] text-[17px] text-[#101a2b]" />
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button type="submit" className={goBtn}>{c.ui.seePage ?? ''}</button>
        <button type="button" onClick={() => onDone('')} className={linkBtn}>{c.ui.skip ?? ''}</button>
      </div>
    </form>
  )
}

function Invite(p: {
  c: InterestContent; kind: InterestKindKey; age: string | null; doubt: InterestResult['doubt']; pick: Pick; person: InterestPerson | null; replyBy: 'COACH' | 'TEAM'; slug: string | null; via: string | null
  adult: boolean; setAdult: (v: boolean) => void; takesOpen: boolean; setTakesOpen: (v: boolean) => void
  links: Record<InterestKindKey, string>
  onPick: (p: Pick) => void; lock: (age: string | null) => void
}) {
  const { c } = p
  const v = c.invite
  const qs = p.via ? `?via=${encodeURIComponent(p.via)}` : ''
  const slugPath = p.slug ? `/${encodeURIComponent(p.slug)}` : ''
  // Rule 4: once the under-16 or the parent step has been seen, a changed age in this tab doesn't open the adult path.
  useEffect(() => { if (p.age === 'u16' || p.age === 'teen') p.lock(p.age) })
  const notThis = showNotThisPerson({ kind: p.kind, age: p.age as never, replyBy: p.replyBy })
  // "You said, ..." and our reply. Young adults: above the invitation's heading, whatever their age. Coaches: after
  // the opening paragraph and the fee line, before the question (the replies are written to be read there).
  // No doubt picked ("Nothing really"): nothing, and no gap.
  const said = p.doubt && (
    <div data-doubt className={p.kind === 'young' ? 'mb-8' : 'mt-6'}>
      <h3 className="text-[20px] font-bold">{p.doubt.heading}</h3>
      <p className="mt-3">{p.doubt.reply}</p>
    </div>
  )
  const before = p.kind === 'young' ? said : null
  const badge = p.person && <div className="rounded-2xl bg-[#f3f1ee] p-4 text-[#101a2b]"><PersonBadge person={p.person} notThis={notThis} clamp={false} content={c} dark={false} /></div>

  if (p.kind === 'young' && p.age === 'u16' && v.under16) {
    return <div>{before}<h2 id="invite-h" className="text-[26px] font-bold sm:text-[38px]">{v.under16.heading}</h2><p className="mt-3">{v.under16.text}</p></div>
  }
  if (p.kind === 'young' && p.age === 'older' && v.over24) {
    return (
      <div>
        {before}
        <h2 id="invite-h" className="text-[26px] font-bold sm:text-[38px]">{v.over24.heading}</h2>
        <p className="mt-3">{v.over24.text}</p>
        <a href={`${p.links.coach}${slugPath}${qs}`} className={`mt-4 inline-flex ${softBtn} bg-[#f3f1ee] text-[#101a2b]`}>{v.over24.button}</a>
      </div>
    )
  }
  const teen = p.kind === 'young' && p.age === 'teen'
  const name = p.person && p.replyBy === 'COACH' ? p.person.first : null
  const options: { key: Pick; label: string }[] = teen
    ? [{ key: 'teen', label: c.contact.teen?.button ?? '' }, { key: 'week', label: v.options.week }, { key: 'no', label: v.options.no }]
    : [{ key: 'book', label: v.options.book }, { key: 'write', label: name ? fill(v.options.write, { name }) : v.options.writeTeam }, { key: 'week', label: v.options.week }, { key: 'no', label: v.options.no }]
  const needsTick = p.kind === 'coach'
  return (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <div>
        {before}
        <h2 id="invite-h" className="text-[26px] font-bold sm:text-[38px]">{v.heading}</h2>
        <p className="mt-3">{v.text}</p>
        {v.price && <p className="mt-3 font-semibold">{v.price}</p>}
        {p.kind === 'coach' && said}
        {v.takes && (
          <div className="mt-3">
            <button type="button" aria-expanded={p.takesOpen} onClick={() => p.setTakesOpen(!p.takesOpen)} className={pillBtn}>{v.takes.button}</button>
            {p.takesOpen && <ul className="mt-3 grid list-disc gap-2 ps-6">{v.takes.items.map((t) => <li key={t}>{t}</li>)}</ul>}
          </div>
        )}
        {v.ownProgram && <p className="mt-3">{v.ownProgram}</p>}
        {teen && c.contact.teen?.intro && <p className="mt-3">{c.contact.teen.intro}</p>}
        {/* Phones and tablets: the person sits above the choices; wide screens: beside them. */}
        {badge && <div className="mt-6 lg:hidden">{badge}</div>}
        <h3 className="mt-6 text-[20px] font-bold">{v.question}</h3>
        {needsTick && c.contact.adultTick && (
          // Kept above the choices: booking a time and asking to be written to both need it (stages 3 and 4).
          <div className="mt-3">
            <label className="inline-flex min-h-[44px] items-center gap-3 font-semibold">
              <input type="checkbox" checked={p.adult} onChange={(e) => p.setAdult(e.target.checked)} className="h-5 w-5" />
              {c.contact.adultTick}
            </label>
            {c.contact.underAge && <p className="mt-1 text-[15px]"><a href={`${p.links.young}${slugPath}${qs}`} className="underline underline-offset-4">{c.contact.underAge}</a></p>}
          </div>
        )}
        <div className="mt-3 flex flex-wrap gap-2.5">
          {options.map((o) => (
            <button key={o.key} type="button" aria-pressed={p.pick === o.key} onClick={() => p.onPick(o.key)} className={`${softBtn} ${p.pick === o.key ? 'bg-[var(--main)] text-white' : 'bg-[#f3f1ee] text-[#101a2b]'}`}>{o.label}</button>
          ))}
        </div>
        <div aria-live="polite">
          {p.pick === 'week' && <ul className="mt-5 grid gap-3.5">{v.week.map((t) => <li key={t} className="relative ps-[34px] before:absolute before:start-0 before:top-1 before:h-[18px] before:w-[18px] before:rounded-full before:bg-[#7db928]">{t}</li>)}</ul>}
          {p.pick === 'no' && <p className="mt-4">{v.notNow}</p>}
          {(p.pick === 'book' || p.pick === 'write' || p.pick === 'teen') && <p className="mt-4 font-semibold">{c.ui.notConnected}</p>}
        </div>
      </div>
      {badge && <div className="hidden self-start lg:block">{badge}</div>}
    </div>
  )
}
