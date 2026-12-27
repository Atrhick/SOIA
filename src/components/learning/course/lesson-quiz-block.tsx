'use client'

/**
 * The quiz at the end of a lesson. One question at a time, unlimited tries, no score needed:
 * it's there to help the lesson stick. After each answer: right or not yet (icon + words, never
 * colour alone), the reason for the answer chosen, and a line to remember.
 */
import Link from 'next/link'
import { toSpoken, type SayAs } from '@/lib/lessons/spoken-text'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { ArrowRight, BookOpen, Check, CheckCircle2, Eye, Lightbulb, Loader2, Lock, RotateCcw, Sparkles, Square, CheckSquare, Circle, CircleDot, Volume2, Square as Stop } from 'lucide-react'
import { answerQuizQuestion, retakeQuiz, revealQuizAnswer } from '@/lib/actions/lms/lesson-quiz'
import {
  applyAnswer,
  displayedQuestionIndex,
  emptyQuizState,
  headingSlug,
  resolveLookBack,
  type LessonRef,
  isMulti,
  optionOrder,
  revealAnswer,
  REVEAL_AFTER,
  roundComplete,
  roundSummary,
  startRetake,
  type LessonQuizContent,
  type QuizQuestion,
  type QuizState,
} from '@/lib/lms/lesson-quiz'
import { pickNarrator } from '@/lib/lessons/device-voices'
import { stripInlineMarkdown } from '@/lib/lessons/lesson-paragraphs'
import { AUDIO_PARAGRAPH } from '@/components/learning/lesson-text'
import { readPrefs, speakOnce, useDeviceVoices, useOneSpeaker } from '@/components/learning/voice/device-speech'
import { InlineText } from './lesson-markdown'

interface Props {
  blockId: string
  content: LessonQuizContent
  initial?: QuizState
  /** Preview: answers work but are not saved. Viewing as someone: shown, never changed. */
  mode?: 'live' | 'preview' | 'viewing-as'
  listenerId?: string
  sayAs?: SayAs[]
  /** Lessons a "Look back: Week 1, Title" can link to, and how to link to one. */
  lessons?: LessonRef[]
  lessonHref?: (lessonId: string) => string
  onFinished?: (lessonComplete: boolean) => void
  /** Replaces "There's no pass mark..." (Coach Ready: every question must be answered right). */
  doneNote?: string
}

type Feedback = { questionId: string; right: boolean; picked: string[] } | null

/** Under a "Right." heading, a reason that also starts "Right." would read twice. */
const withoutLeadingRight = (s: string) => s.replace(/^\s*(right|correct|yes)[.!:]\s*/i, '').replace(/^./, (c) => c.toUpperCase()) || s

export function LessonQuizBlock({ blockId, content, initial, mode = 'live', listenerId, sayAs, lessons = [], lessonHref, onFinished, doneNote }: Props) {
  const uid = useId()
  const [state, setState] = useState<QuizState>(initial ?? emptyQuizState(content))
  const [picked, setPicked] = useState<string[]>([])
  const [feedback, setFeedback] = useState<Feedback>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showSummary, setShowSummary] = useState(() => roundComplete(content, initial ?? emptyQuizState(content)))
  const headingRef = useRef<HTMLHeadingElement>(null)
  const feedbackRef = useRef<HTMLDivElement>(null)
  const questionRef = useRef<HTMLParagraphElement>(null)
  const readOnly = mode === 'viewing-as'

  const [revealedId, setRevealedId] = useState<string | null>(null)
  // While feedback or a revealed answer shows, stay on that question (state has moved on).
  const shownIndex = displayedQuestionIndex(content, state, { feedbackId: feedback?.questionId, revealedId })
  const question: QuizQuestion | undefined = content.questions[shownIndex]
  const qState = question ? state.questions[question.id] : undefined
  const options = useMemo(() => (question ? optionOrder(question, state.round) : []), [question, state.round])
  const multi = question ? isMulti(question) : false
  const total = content.questions.length
  const finishedOnce = !!state.finishedAt

  useEffect(() => {
    if (feedback) feedbackRef.current?.focus()
  }, [feedback])

  // ---- Read aloud (same narrator the lesson player uses) ---------------------------------------
  const device = useDeviceVoices()
  const [speaking, setSpeaking] = useState(false)
  const stopSpeaking = useCallback(() => {
    setSpeaking(false)
  }, [])
  const announce = useOneSpeaker(`quiz-${uid}`, stopSpeaking)
  const canListen = device.ready && device.supported && device.voices.length > 0
  const listen = () => {
    if (!question) return
    if (speaking) {
      window.speechSynthesis.cancel()
      setSpeaking(false)
      return
    }
    const prefs = readPrefs(listenerId)
    const narrator = pickNarrator(device.voices, prefs.narratorURI, navigator.language || 'en-US')
    const voice = narrator ? device.byURI.get(narrator.voiceURI) ?? null : null
    const say = feedback
      ? `${feedback.right ? 'Right.' : 'Not yet.'} ${options
          .filter((o) => feedback.picked.includes(o.id))
          .map((o) => stripInlineMarkdown(o.why))
          .join(' ')} ${feedback.right ? stripInlineMarkdown(question.why) : ''}`
      : `${stripInlineMarkdown(question.text)} ${multi ? 'Choose all that apply.' : 'Choose one.'} ${options.map((o, i) => `${i + 1}. ${stripInlineMarkdown(o.text)}.`).join(' ')}`
    announce()
    setSpeaking(true)
    speakOnce(toSpoken(say, sayAs).text, voice, { rate: prefs.speed, onEnd: () => setSpeaking(false) })
  }
  const speakingRef = useRef(false)
  speakingRef.current = speaking
  // Leaving the page while it reads: stop it.
  useEffect(
    () => () => {
      if (speakingRef.current) window.speechSynthesis?.cancel()
    },
    []
  )

  // ---- Answering -------------------------------------------------------------------------------
  const toggle = (id: string) => {
    if (feedback || readOnly) return
    setPicked((p) => (multi ? (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]) : [id]))
  }

  const check = async () => {
    if (!question || !picked.length || busy || readOnly) return
    setError(null)
    if (mode === 'preview') {
      const r = applyAnswer(content, state, question.id, picked)
      if (r.right === null) return
      setState(r.state)
      setFeedback({ questionId: question.id, right: r.right, picked })
      return
    }
    setBusy(true)
    const r = await answerQuizQuestion(blockId, question.id, picked)
    setBusy(false)
    if ('error' in r && r.error) {
      setError(r.error)
      return
    }
    if ('success' in r && r.success) {
      setState(r.state)
      if (r.right !== null) setFeedback({ questionId: question.id, right: r.right, picked })
      if (r.justFinished) onFinished?.(!!r.lessonComplete)
    }
  }

  const reveal = async () => {
    if (!question || busy || readOnly) return
    setError(null)
    if (mode === 'preview') {
      const s2 = revealAnswer(content, state, question.id)
      setState(s2)
      setFeedback(null)
      setPicked([])
      advance(s2, question.id)
      return
    }
    setBusy(true)
    const r = await revealQuizAnswer(blockId, question.id)
    setBusy(false)
    if ('error' in r && r.error) {
      setError(r.error)
      return
    }
    if ('success' in r && r.success) {
      setState(r.state)
      setFeedback(null)
      setPicked([])
      if (r.justFinished) onFinished?.(!!r.lessonComplete)
      advance(r.state, question.id)
    }
  }

  // After "Show me the answer", keep the answer on screen until they tap Next.
  const advance = (s: QuizState, revealed?: string) => {
    if (revealed) setRevealedId(revealed)
    else if (roundComplete(content, s)) setShowSummary(true)
  }

  const tryAgain = () => {
    setFeedback(null)
    setPicked([])
    questionRef.current?.focus()
  }
  const next = () => {
    setFeedback(null)
    setRevealedId(null)
    setPicked([])
    if (roundComplete(content, state)) setShowSummary(true)
    setTimeout(() => headingRef.current?.focus(), 0)
  }

  const retake = async () => {
    if (readOnly) return
    setError(null)
    if (mode === 'preview') {
      setState(startRetake(content, state))
    } else {
      setBusy(true)
      const r = await retakeQuiz(blockId)
      setBusy(false)
      if ('error' in r && r.error) {
        setError(r.error)
        return
      }
      if ('success' in r && r.success) setState(r.state)
    }
    setShowSummary(false)
    setFeedback(null)
    setPicked([])
    setTimeout(() => headingRef.current?.focus(), 0)
  }

  const lookBack = (heading: string) => {
    const el = document.getElementById(headingSlug(heading))
    if (!el) return
    el.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
    el.setAttribute('tabindex', '-1')
    el.focus({ preventScroll: true })
  }

  // Which "Look back" headings exist on this page (checked once the summary shows).
  const [anchors, setAnchors] = useState<Set<string>>(new Set())
  useEffect(() => {
    if (!showSummary) return
    const ids = new Set<string>()
    for (const q of content.questions) if (q.lookBack && document.getElementById(headingSlug(q.lookBack))) ids.add(headingSlug(q.lookBack))
    setAnchors(ids)
  }, [showSummary, content.questions])

  if (!total) return null

  // ---- Screen ----------------------------------------------------------------------------------
  const summary = roundSummary(content, state)
  const revealedQ = revealedId ? content.questions.find((q) => q.id === revealedId) : null
  const shown = question

  return (
    <section aria-labelledby={`${uid}-title`} className="my-6 rounded-xl border-2 border-sky-100 bg-sky-50/50 p-4 sm:p-5" data-lesson-quiz>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <h3
          id={`${uid}-title`}
          ref={headingRef}
          tabIndex={-1}
          data-audio-key={`${blockId}:quiz`}
          className={`${AUDIO_PARAGRAPH} flex min-w-0 items-center gap-2 text-lg font-semibold text-gray-900 focus:outline-none`}
        >
          <Sparkles className="h-5 w-5 shrink-0 text-sky-700" aria-hidden="true" />
          <span className="min-w-0">Quiz: what stuck?</span>
        </h3>
        {finishedOnce && (showSummary || state.round <= 1 ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-green-100 px-2.5 py-1 text-sm font-medium text-green-800">
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Finished
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 rounded-full bg-gray-100 px-2.5 py-1 text-sm font-medium text-gray-700">
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Finished before
          </span>
        ))}
      </div>
      {!showSummary && (
        <p className="mb-3 text-sm text-gray-700">
          {state.round > 1 ? 'Another go. The answers are in a new order. ' : ''}No timer and no score to pass. Try as many times as you like.
        </p>
      )}

      {readOnly && (
        <p className="mb-3 flex items-center gap-2 rounded-lg border bg-white p-3 text-sm text-gray-700">
          <Lock className="h-4 w-4 shrink-0" aria-hidden="true" /> You are viewing as this person, so their quiz answers cannot be changed.
        </p>
      )}
      {mode === 'preview' && <p className="mb-3 rounded-lg border bg-white p-3 text-sm text-gray-700">Preview: the quiz works here, but nothing is saved.</p>}

      {showSummary ? (
        <div>
          <p className="text-base font-semibold text-gray-900" role="status">
            {summary.rightFirstTime === summary.total
              ? `All ${summary.total} right first time.`
              : `You got ${summary.rightFirstTime} of ${summary.total} right first time.`}
          </p>
          <p className="mt-1 text-sm text-gray-700">That&rsquo;s the quiz done for this lesson. {doneNote ?? <>There&rsquo;s no pass mark. Your coach can see which questions were tricky, so you can talk about them.</>}</p>
          {summary.review.length > 0 && (
            <div className="mt-4">
              <p className="text-sm font-medium text-gray-900">Worth a second look:</p>
              <ul className="mt-2 space-y-2">
                {summary.review.map((q) => (
                  <li key={q.id} className="rounded-lg border bg-white p-3 text-sm">
                    <p className="text-gray-900">
                      <InlineText text={q.text} />
                    </p>
                    {q.why && (
                      <p className="mt-1 flex items-start gap-1.5 text-gray-700">
                        <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
                        <span>
                          <InlineText text={q.why} />
                        </span>
                      </p>
                    )}
                    {q.lookBack && <LookBack text={q.lookBack} lessons={lessons} lessonHref={lessonHref} onPage={anchors.has(headingSlug(q.lookBack))} onJump={lookBack} />}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {!readOnly && (
            <button
              type="button"
              onClick={retake}
              disabled={busy}
              className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-lg border border-gray-300 bg-white px-4 font-medium text-gray-900 hover:bg-gray-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:opacity-60"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <RotateCcw className="h-4 w-4" aria-hidden="true" />} Try it again
            </button>
          )}
        </div>
      ) : shown ? (
        <div>
          {/* Progress */}
          <div className="mb-3 flex items-center justify-between gap-3">
            <p className="text-sm font-medium text-gray-700">
              Question {content.questions.indexOf(shown) + 1} of {total}
            </p>
            <ol className="flex items-center gap-1.5" aria-hidden="true">
              {content.questions.map((q) => {
                const s = state.questions[q.id]
                const isNow = q.id === shown.id
                return (
                  <li
                    key={q.id}
                    className={`h-2.5 rounded-full transition-all motion-reduce:transition-none ${isNow ? 'w-6 bg-sky-700' : s?.roundDone ? 'w-2.5 bg-sky-400' : 'w-2.5 bg-gray-300'}`}
                  />
                )
              })}
            </ol>
          </div>

          <div className="flex flex-col items-start gap-1 sm:flex-row sm:justify-between sm:gap-2">
            <p ref={questionRef} tabIndex={-1} id={`${uid}-q`} className="text-base font-semibold text-gray-900 focus:outline-none sm:text-lg">
              <InlineText text={shown.text} />
            </p>
            {canListen && (
              <button
                type="button"
                onClick={listen}
                aria-label={speaking ? 'Stop reading' : feedback ? 'Read the feedback aloud' : 'Read the question aloud'}
                className="-ml-2 flex min-h-11 shrink-0 items-center gap-1 rounded-md px-2 text-sm font-medium text-primary-800 sm:ml-0 hover:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
              >
                {speaking ? <Stop className="h-4 w-4" aria-hidden="true" /> : <Volume2 className="h-4 w-4" aria-hidden="true" />}
                {speaking ? 'Stop' : 'Listen'}
              </button>
            )}
          </div>
          <p className="mt-1 text-sm text-gray-600" id={`${uid}-hint`}>
            {multi ? 'Choose all that apply.' : 'Choose one.'}
          </p>

          <div role={multi ? 'group' : 'radiogroup'} aria-labelledby={`${uid}-q`} aria-describedby={`${uid}-hint`} className="mt-3 space-y-2">
            {options.map((o) => {
              const chosen = (feedback ? feedback.picked : revealedQ ? [] : picked).includes(o.id)
              const showRight = (feedback?.right || !!revealedQ) && o.correct
              const showWrongPick = feedback && !feedback.right && chosen
              const Icon = multi ? (chosen ? CheckSquare : Square) : chosen ? CircleDot : Circle
              const locked = !!feedback || !!revealedQ || readOnly
              return (
                <div key={o.id}>
                  <button
                    type="button"
                    role={multi ? 'checkbox' : 'radio'}
                    aria-checked={chosen}
                    aria-disabled={locked || undefined}
                    onClick={() => toggle(o.id)}
                    className={`flex min-h-12 w-full items-start gap-3 rounded-lg border-2 bg-white px-3 py-2.5 text-left text-base focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1 ${
                      showRight
                        ? 'border-green-600'
                        : showWrongPick
                          ? 'border-amber-500'
                          : chosen
                            ? 'border-sky-700'
                            : 'border-gray-200 hover:border-gray-300'
                    } ${locked ? 'cursor-default' : ''}`}
                  >
                    <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${chosen ? 'text-sky-800' : 'text-gray-500'}`} aria-hidden="true" />
                    <span className="min-w-0 flex-1 text-gray-900">
                      <InlineText text={o.text} />
                      {showRight && (
                        <span className="mt-1 flex items-center gap-1 text-sm font-medium text-green-800">
                          <Check className="h-4 w-4 shrink-0" aria-hidden="true" /> Right answer
                        </span>
                      )}
                      {showWrongPick && !o.correct && (
                        <span className="mt-1 flex items-center gap-1 text-sm font-medium text-amber-900">
                          <RotateCcw className="h-4 w-4 shrink-0" aria-hidden="true" /> Not this one
                        </span>
                      )}
                    </span>
                  </button>
                </div>
              )
            })}
          </div>

          {/* Feedback */}
          {feedback && (
            <div
              ref={feedbackRef}
              tabIndex={-1}
              role="status"
              className={`mt-4 rounded-lg border-2 p-3 focus:outline-none ${feedback.right ? 'border-green-200 bg-green-50' : 'border-amber-200 bg-amber-50'}`}
            >
              <p className={`flex items-center gap-2 font-semibold ${feedback.right ? 'text-green-900' : 'text-amber-950'}`}>
                {feedback.right ? <CheckCircle2 className="h-5 w-5" aria-hidden="true" /> : <RotateCcw className="h-5 w-5" aria-hidden="true" />}
                {feedback.right ? 'Right.' : 'Not yet.'}
              </p>
              {feedback.right || !multi ? (
                options
                  .filter((o) => feedback.picked.includes(o.id) && o.why)
                  .map((o) => (
                    <p key={o.id} className="mt-1 text-sm text-gray-800">
                      {feedback.picked.length > 1 && <span className="font-medium">&ldquo;{stripInlineMarkdown(o.text)}&rdquo;: </span>}
                      <InlineText text={feedback.right ? withoutLeadingRight(o.why) : o.why} />
                    </p>
                  ))
              ) : (
                // Choose all that apply, not right yet: say which picks were right without giving the rest away.
                <>
                  {options
                    .filter((o) => feedback.picked.includes(o.id))
                    .map((o) => (
                      <p key={o.id} className="mt-1 text-sm text-gray-800">
                        <span className="font-medium">&ldquo;{stripInlineMarkdown(o.text)}&rdquo;: </span>
                        {o.correct ? 'yes, that’s one of them.' : <InlineText text={o.why || 'not this one.'} />}
                      </p>
                    ))}
                  <p className="mt-1 text-sm text-gray-800">
                    {question && question.options.some((o) => o.correct && !feedback.picked.includes(o.id))
                      ? 'There’s at least one more right answer.'
                      : 'You have all the right ones, plus one that isn’t.'}
                  </p>
                </>
              )}
              {feedback.right && shown.why && (
                <p className="mt-2 flex items-start gap-1.5 text-sm text-gray-800">
                  <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
                  <span>
                    <span className="font-medium">Remember: </span>
                    <InlineText text={shown.why} />
                  </span>
                </p>
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                {feedback.right ? (
                  <button
                    type="button"
                    onClick={next}
                    className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-sky-800 px-4 font-semibold text-white hover:bg-sky-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-700 focus-visible:ring-offset-2"
                  >
                    {roundComplete(content, state) ? 'See how you did' : 'Next question'} <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={tryAgain}
                      className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-sky-800 px-4 font-semibold text-white hover:bg-sky-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-700 focus-visible:ring-offset-2"
                    >
                      <RotateCcw className="h-4 w-4" aria-hidden="true" /> Try again
                    </button>
                    {(qState?.roundMisses ?? 0) >= REVEAL_AFTER && (
                      <button
                        type="button"
                        onClick={reveal}
                        disabled={busy}
                        className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-gray-300 bg-white px-4 font-medium text-gray-900 hover:bg-gray-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:opacity-60"
                      >
                        <Eye className="h-4 w-4" aria-hidden="true" /> Show me the answer
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          )}

          {revealedQ && (
            <div ref={feedbackRef} tabIndex={-1} role="status" className="mt-4 rounded-lg border-2 border-gray-200 bg-white p-3 focus:outline-none">
              <p className="flex items-center gap-2 font-semibold text-gray-900">
                <Eye className="h-5 w-5" aria-hidden="true" /> Here&rsquo;s the answer.
              </p>
              {revealedQ.options
                .filter((o) => o.correct && o.why)
                .map((o) => (
                  <p key={o.id} className="mt-1 text-sm text-gray-800">
                    <InlineText text={withoutLeadingRight(o.why)} />
                  </p>
                ))}
              {revealedQ.why && (
                <p className="mt-2 flex items-start gap-1.5 text-sm text-gray-800">
                  <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
                  <span>
                    <span className="font-medium">Remember: </span>
                    <InlineText text={revealedQ.why} />
                  </span>
                </p>
              )}
              <button
                type="button"
                onClick={next}
                className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-lg bg-sky-800 px-4 font-semibold text-white hover:bg-sky-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-700 focus-visible:ring-offset-2"
              >
                {roundComplete(content, state) ? 'See how you did' : 'Next question'} <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}

          {!feedback && !revealedQ && !readOnly && (
            <button
              type="button"
              onClick={check}
              disabled={!picked.length || busy}
              className="mt-4 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-sky-800 px-6 font-semibold text-white hover:bg-sky-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-700 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:bg-gray-300 disabled:text-gray-700 sm:w-auto"
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} Check my answer
            </button>
          )}
        </div>
      ) : null}

      {error && (
        <p className="mt-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}

/**
 * "Look back at ...": another lesson ("Week 1, Title": a link there; quiz answers are saved, so they
 * are still here on return), a heading on this page (scrolls to it), or plain text if neither exists.
 */
function LookBack({
  text,
  lessons,
  lessonHref,
  onPage,
  onJump,
}: {
  text: string
  lessons: LessonRef[]
  lessonHref?: (id: string) => string
  onPage: boolean
  onJump: (heading: string) => void
}) {
  const cls = 'mt-1 inline-flex min-h-11 items-center gap-1.5 font-medium text-primary-800 underline'
  const target = resolveLookBack(text, lessons).lesson
  if (target && lessonHref)
    return (
      <Link href={lessonHref(target.id)} className={cls}>
        <BookOpen className="h-4 w-4" aria-hidden="true" /> Look back at &ldquo;{target.title}&rdquo;
      </Link>
    )
  if (onPage)
    return (
      <a
        href={`#${headingSlug(text)}`}
        onClick={(e) => {
          e.preventDefault()
          onJump(text)
        }}
        className={cls}
      >
        <BookOpen className="h-4 w-4" aria-hidden="true" /> Look back at &ldquo;{text}&rdquo;
      </a>
    )
  return (
    <p className="mt-1 flex items-center gap-1.5 text-gray-700">
      <BookOpen className="h-4 w-4 shrink-0" aria-hidden="true" /> Look back at &ldquo;{text}&rdquo;
    </p>
  )
}
