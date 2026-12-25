'use client'

/**
 * "Listen to this lesson" with the device's own reading voices (Web Speech API). No AI, no keys, no
 * files to make: it reads the lesson text as it is on the page, the moment the lesson is saved.
 *
 * - Speaks one sentence at a time (browsers cut off or stall on long utterances).
 * - Pause stops and later restarts the current sentence (speechSynthesis.pause is unreliable on Android).
 * - People in the course's cast get their own voices (see assignCastVoices).
 * - Waits at each exercise question and at the quiz, with a Continue button.
 * - Leaving the page, or another reader starting, stops the voice.
 */
import { toSpoken, type SayAs } from '@/lib/lessons/spoken-text'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  ChevronDown,
  ChevronUp,
  Headphones,
  ListOrdered,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  ChevronsLeft,
  ChevronsRight,
  X,
  Settings2,
  Volume2,
  ArrowDownToLine,
  CornerDownRight,
  Info,
} from 'lucide-react'
import { saveListenPosition } from '@/lib/actions/lms/lesson-audio'
import { buildSpeechUnits, type AudioTextBlock, type SpeechUnit, unitAfterContinue } from '@/lib/lessons/speech-units'
import { aboutMinutes, estimateSeconds, splitSentences } from '@/lib/lessons/sentences'
import {
  assignCastVoices,
  groupByAccent,
  pickNarrator,
  plainVoiceName,
  SAMPLE_TEXT,
  type CastMember,
  type VoiceProfile,
} from '@/lib/lessons/device-voices'
import { readPlace, readPrefs, SPEEDS, speakOnce, speechSupported, useDeviceVoices, useOneSpeaker, writePlace, writePrefs, type VoicePrefs } from './voice/device-speech'
import { FollowAlong } from './voice/highlight'

interface Props {
  lessonId: string
  lessonTitle: string
  blocks: AudioTextBlock[]
  cast?: CastMember[]
  /** Whose choices to remember on this device. */
  listenerId?: string
  /** "Say it like this" fixes for the voice (page text unchanged). */
  sayAs?: SayAs[]
  /** Rough saved place (estimated seconds at speed 1) from the server. */
  startAt?: number
  alreadyCompleted?: boolean
  /** Preview: the place is not saved. */
  saveProgress?: boolean
  /** Called once when the listener reaches 95% for the first time. */
  onCompleted?: () => void | Promise<void>
}

interface Item extends SpeechUnit {
  sentences: string[]
  est: number
  /** Estimated seconds (speed 1) before this item starts. */
  at: number
}

type Status = 'idle' | 'playing' | 'paused' | 'waiting' | 'ended'

const TOP_ROOM = 96
const BOTTOM_ROOM = 112
const findEl = (key: string) => (typeof document === 'undefined' ? null : document.querySelector(`[data-audio-key="${CSS.escape(key)}"]`))
const reducedMotion = () => {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}
function comfortablyInView(el: Element): boolean {
  const r = el.getBoundingClientRect()
  const room = window.innerHeight - TOP_ROOM - BOTTOM_ROOM
  if (r.height > room) return r.top >= TOP_ROOM - 8 && r.top < window.innerHeight - BOTTOM_ROOM
  return r.top >= TOP_ROOM - 8 && r.bottom <= window.innerHeight - BOTTOM_ROOM + 8
}
/** Typing in a field, or a control that uses these keys itself. */
function keyBelongsToTarget(e: KeyboardEvent): boolean {
  const el = e.target as HTMLElement | null
  if (!el) return false
  if (el.isContentEditable) return true
  const tag = el.tagName
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (tag === 'INPUT') {
    const type = (el as HTMLInputElement).type
    return type !== 'checkbox' && type !== 'radio' && type !== 'button'
  }
  if ((e.key === ' ' || e.key === 'Enter') && (tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY')) return true
  return false
}

const btn =
  'flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-gray-700 hover:bg-gray-100 disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2'
const NARRATOR: VoiceProfile = { voiceURI: null, pitch: 1, rate: 1 }

export function DeviceVoicePlayer({ lessonId, lessonTitle, blocks, cast = [], sayAs, listenerId, startAt = 0, alreadyCompleted = false, saveProgress = true, onCompleted }: Props) {
  const uid = useId()
  const device = useDeviceVoices()
  const [prefs, setPrefs] = useState<VoicePrefs>({ narratorURI: null, multi: true, speed: 1 })
  useEffect(() => setPrefs(readPrefs(listenerId)), [listenerId])

  // ---- What gets read ------------------------------------------------------------------------
  const castNames = useMemo(() => cast.map((c) => c.name), [cast])
  const items = useMemo<Item[]>(() => {
    let at = 0
    const out: Item[] = []
    for (const u of buildSpeechUnits(blocks, lessonTitle, { cast: castNames, interactive: true })) {
      const sentences = splitSentences(u.text)
      if (!sentences.length) continue
      const est = estimateSeconds(u.text)
      out.push({ ...u, sentences, est, at })
      at += est
    }
    return out
  }, [blocks, lessonTitle, castNames])
  const total = items.length ? items[items.length - 1].at + items[items.length - 1].est : 0
  const sections = useMemo(
    () => items.map((it, index) => ({ it, index })).filter(({ it }) => it.kind === 'heading' || it.kind === 'title'),
    [items]
  )

  // ---- Voices ----------------------------------------------------------------------------------
  const userLang = typeof navigator !== 'undefined' ? navigator.language || 'en-US' : 'en-US'
  const narrator = useMemo(() => pickNarrator(device.voices, prefs.narratorURI, userLang), [device.voices, prefs.narratorURI, userLang])
  const castProfiles = useMemo(() => assignCastVoices(device.voices, narrator, cast, userLang), [device.voices, narrator, cast, userLang])
  const groups = useMemo(() => groupByAccent(device.voices, userLang), [device.voices, userLang])
  const hasEnglish = groups.length > 0
  const noVoices = device.ready && (!device.supported || !hasEnglish)
  const needsChoice = device.ready && hasEnglish && !narrator

  // ---- Player state (refs drive the speech callbacks; state drives the screen) ---------------------
  const [status, setStatus] = useState<Status>('idle')
  const [pos, setPos] = useState({ unit: 0, sentence: 0 })
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [showSections, setShowSections] = useState(false)
  const [showVoices, setShowVoices] = useState(false)
  /** Phones: the full card stays folded into one row until Play or Options is tapped. */
  const [opened, setOpened] = useState(false)
  const [following, setFollowing] = useState(true)
  const [cardVisible, setCardVisible] = useState(true)
  const [miniClosed, setMiniClosed] = useState(false)
  const [sampling, setSampling] = useState<string | null>(null)
  const statusRef = useRef<Status>('idle')
  const posRef = useRef(pos)
  const token = useRef(0)
  const utterance = useRef<SpeechSynthesisUtterance | null>(null)
  const watchdog = useRef<ReturnType<typeof setTimeout> | null>(null)
  const follow = useRef(new FollowAlong())
  const followingRef = useRef(true)
  const activeKey = useRef<string | null>(null)
  const completed = useRef(alreadyCompleted)
  const lastSaved = useRef(startAt)
  const cardRef = useRef<HTMLDivElement>(null)
  const started = status !== 'idle'

  const setStatusBoth = (s: Status) => {
    statusRef.current = s
    setStatus(s)
  }
  const setPosBoth = (p: { unit: number; sentence: number }) => {
    posRef.current = p
    setPos(p)
  }

  // Start where they left off: the exact sentence on this device, else the server's rough place.
  const placed = useRef(false)
  useEffect(() => {
    if (placed.current || !items.length) return
    placed.current = true
    const local = readPlace(listenerId, lessonId)
    let p = { unit: 0, sentence: 0 }
    if (local && items[local.unit]?.key === local.key) p = { unit: local.unit, sentence: Math.min(local.sentence, items[local.unit].sentences.length - 1) }
    else if (startAt > 0) {
      let u = 0
      for (let i = 0; i < items.length; i++) if (items[i].at <= startAt) u = i
      p = { unit: u, sentence: 0 }
    }
    if (alreadyCompleted && p.unit >= items.length - 1) p = { unit: 0, sentence: 0 }
    setPosBoth(p)
  }, [items, listenerId, lessonId, startAt, alreadyCompleted])

  // ---- Saving the place ------------------------------------------------------------------------
  const save = useCallback(
    (unit: number, done = false) => {
      if (!saveProgress) return
      const it = items[unit]
      const sec = it ? Math.round(it.at) : Math.round(total)
      lastSaved.current = sec
      void saveListenPosition(lessonId, sec, done).catch(() => {
        // A dropped connection shouldn't stop the reading; the next save catches up.
      })
    },
    [items, lessonId, saveProgress, total]
  )
  const remember = useCallback(
    (p: { unit: number; sentence: number }) => {
      const it = items[p.unit]
      if (it && saveProgress) writePlace(listenerId, lessonId, { key: it.key, unit: p.unit, sentence: p.sentence })
    },
    [items, listenerId, lessonId, saveProgress]
  )
  const checkCompleted = useCallback(
    (unit: number, ended = false) => {
      if (completed.current || !total) return
      const it = items[unit]
      const reached = ended ? total : it ? it.at : 0
      if (reached / total >= 0.95) {
        completed.current = true
        save(unit, true)
        void onCompleted?.()
      }
    },
    [items, total, save, onCompleted]
  )

  // ---- Highlight -------------------------------------------------------------------------------
  const highlight = useCallback(
    (p: { unit: number; sentence: number }, scroll: 'follow' | 'force' | 'none' = 'follow') => {
      const it = items[p.unit]
      const key = it && it.kind !== 'title' ? it.key : null
      if (activeKey.current && activeKey.current !== key) findEl(activeKey.current)?.removeAttribute('data-audio-active')
      activeKey.current = key
      const el = key ? findEl(key) : null
      follow.current.paragraph(el)
      if (!el || !it) return
      el.setAttribute('data-audio-active', 'true')
      follow.current.sentence(it.sentences[p.sentence] ?? '', p.sentence)
      const doScroll = scroll === 'force' || (scroll === 'follow' && followingRef.current)
      if (doScroll && !comfortablyInView(el)) el.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' })
    },
    [items]
  )
  const clearHighlight = useCallback(() => {
    if (activeKey.current) findEl(activeKey.current)?.removeAttribute('data-audio-active')
    activeKey.current = null
    follow.current.clear()
  }, [])

  // ---- Speaking --------------------------------------------------------------------------------
  const profileFor = useCallback(
    (it: Item): VoiceProfile => (it.speaker && prefs.multi ? castProfiles[it.speaker] ?? NARRATOR : NARRATOR),
    [castProfiles, prefs.multi]
  )
  const stopSpeech = useCallback(() => {
    token.current++
    if (watchdog.current) clearTimeout(watchdog.current)
    watchdog.current = null
    if (speechSupported()) window.speechSynthesis.cancel()
  }, [])

  // Kept in a ref so the utterance callbacks always call the latest version.
  const speakAtRef = useRef<(p: { unit: number; sentence: number }) => void>(() => {})
  const advanceRef = useRef<() => void>(() => {})

  const speakAt = useCallback(
    (p: { unit: number; sentence: number }) => {
      const it = items[p.unit]
      if (!it || !speechSupported()) return
      const sentence = it.sentences[p.sentence]
      if (!sentence) return
      const synth = window.speechSynthesis
      const wasBusy = synth.speaking || synth.pending
      stopSpeech()
      const my = token.current
      setPosBoth(p)
      remember(p)
      highlight(p)
      const prof = profileFor(it)
      const voice = (prof.voiceURI ? device.byURI.get(prof.voiceURI) : null) ?? (narrator ? device.byURI.get(narrator.voiceURI) : null) ?? null
      // The voice hears the spoken form (brand, ranges, names...); highlighting maps back to the page.
      const spoken = toSpoken(sentence, sayAs)
      const u = new SpeechSynthesisUtterance(spoken.text)
      if (voice) {
        u.voice = voice
        u.lang = voice.lang
      } else u.lang = 'en-US'
      u.rate = Math.min(2.5, Math.max(0.5, prefs.speed * prof.rate))
      u.pitch = prof.pitch
      u.onboundary = (e) => {
        if (token.current === my && e.name !== 'sentence') follow.current.word(spoken.toPage(e.charIndex))
      }
      u.onend = () => {
        if (token.current === my) advanceRef.current()
      }
      u.onerror = (e) => {
        if (token.current !== my) return
        if (e.error === 'interrupted' || e.error === 'canceled') return
        setError(
          e.error === 'not-allowed'
            ? 'Tap play to start the reading. Your browser only lets it start from a tap.'
            : e.error === 'network' || e.error === 'synthesis-unavailable'
              ? 'That voice needs the internet. Check your connection, or pick an on-device voice in Voices.'
              : 'The reading stopped. Tap play to carry on.'
        )
        statusRef.current = 'paused'
        setStatus('paused')
      }
      utterance.current = u // keep a reference: some browsers drop callbacks of collected utterances
      const go = () => {
        if (token.current !== my) return
        synth.speak(u)
        // If a browser never reports the end, carry on anyway (and check again while it's still talking).
        const limit = (it.est / it.sentences.length / u.rate) * 2500 + 4000
        const arm = () => {
          watchdog.current = setTimeout(() => {
            if (token.current !== my || statusRef.current !== 'playing') return
            if (synth.speaking) arm()
            else advanceRef.current()
          }, limit)
        }
        arm()
      }
      // Safari and some Android browsers ignore speak() right after cancel().
      if (wasBusy) setTimeout(go, 60)
      else go()
    },
    [items, stopSpeech, remember, highlight, profileFor, device.byURI, narrator, prefs.speed, sayAs]
  )
  speakAtRef.current = speakAt

  // The end of the lesson: counted as listened to, the place cleared.
  const finish = useCallback(
    (unit: number) => {
      stopSpeech()
      setStatusBoth('ended')
      checkCompleted(unit, true)
      save(unit, completed.current)
      writePlace(listenerId, lessonId, null)
    },
    [stopSpeech, checkCompleted, save, listenerId, lessonId]
  )

  const advance = useCallback(() => {
    const p = posRef.current
    const it = items[p.unit]
    if (!it) return
    if (p.sentence + 1 < it.sentences.length) {
      speakAtRef.current({ unit: p.unit, sentence: p.sentence + 1 })
      return
    }
    // End of a paragraph.
    if (it.pause) {
      stopSpeech()
      setStatusBoth('waiting')
      save(p.unit)
      return
    }
    const next = p.unit + 1
    if (next >= items.length) {
      finish(p.unit)
      return
    }
    checkCompleted(next)
    if (Math.abs(items[next].at - lastSaved.current) >= 10) save(next)
    speakAtRef.current({ unit: next, sentence: 0 })
  }, [items, stopSpeech, save, checkCompleted, finish])
  advanceRef.current = advance

  // ---- One speaker at a time -------------------------------------------------------------------
  const onOtherStarted = useCallback(() => {
    if (statusRef.current !== 'playing') return
    token.current++
    if (watchdog.current) clearTimeout(watchdog.current)
    statusRef.current = 'paused'
    setStatus('paused')
  }, [])
  const announce = useOneSpeaker(`player-${uid}`, onOtherStarted)

  // ---- Controls --------------------------------------------------------------------------------
  const play = useCallback(
    (from?: { unit: number; sentence: number }) => {
      if (noVoices) return
      if (needsChoice) {
        setOpened(true)
        setShowVoices(true)
        setNote('Pick a voice first. The voices on this device need the internet.')
        return
      }
      setError(null)
      setNote(null)
      announce()
      let p = from ?? posRef.current
      if (!from && statusRef.current === 'ended') p = { unit: 0, sentence: 0 }
      if (!from && statusRef.current === 'waiting') {
        const next = unitAfterContinue(posRef.current.unit, items.length)
        if (next === null) {
          // "Continue" after the last stop (the quiz): the reading is over. Close the mini player
          // and put focus on the quiz, or else on the next step.
          finish(posRef.current.unit)
          setMiniClosed(true)
          const target =
            document.querySelector<HTMLElement>('[data-lesson-quiz]') ?? document.querySelector<HTMLElement>('[data-lesson-next]')
          if (target) {
            if (!target.hasAttribute('tabindex') && !/^(A|BUTTON)$/.test(target.tagName)) target.setAttribute('tabindex', '-1')
            target.scrollIntoView({ block: 'start', behavior: 'smooth' })
            target.focus({ preventScroll: true })
          }
          return
        }
        p = { unit: next, sentence: 0 }
      }
      followingRef.current = true
      setFollowing(true)
      setMiniClosed(false)
      setOpened(true)
      setStatusBoth('playing')
      speakAt(p)
    },
    [noVoices, needsChoice, announce, items.length, speakAt, finish]
  )
  const pause = useCallback(() => {
    stopSpeech()
    setStatusBoth('paused')
    save(posRef.current.unit)
  }, [stopSpeech, save])
  const toggle = useCallback(() => {
    if (statusRef.current === 'playing') pause()
    else play()
  }, [pause, play])

  const jump = useCallback(
    (unit: number, andPlay: boolean) => {
      const u = Math.max(0, Math.min(items.length - 1, unit))
      const p = { unit: u, sentence: 0 }
      followingRef.current = true
      setFollowing(true)
      if (andPlay || statusRef.current === 'playing') {
        play(p)
        return
      }
      setPosBoth(p)
      remember(p)
      highlight(p, 'force')
      if (statusRef.current === 'ended' || statusRef.current === 'waiting') setStatusBoth('paused')
    },
    [items.length, play, remember, highlight]
  )
  const prevPara = () => {
    const p = posRef.current
    // Back to the start of this paragraph if we're a little way in; otherwise the paragraph before.
    jump(p.sentence > 0 ? p.unit : p.unit - 1, false)
  }
  const nextPara = () => jump(posRef.current.unit + 1, false)
  const currentSectionIdx = (() => {
    let s = -1
    for (let i = 0; i < sections.length; i++) if (sections[i].index <= pos.unit) s = i
    return s
  })()
  const prevSection = () => {
    const cur = sections[currentSectionIdx]
    const target = cur && cur.index < pos.unit ? cur.index : sections[currentSectionIdx - 1]?.index ?? 0
    jump(target, false)
  }
  const nextSection = () => {
    const n = sections[currentSectionIdx + 1]
    if (n) jump(n.index, false)
  }

  const changePrefs = (next: Partial<VoicePrefs>) => {
    const merged = { ...prefs, ...next }
    setPrefs(merged)
    writePrefs(listenerId, merged)
  }
  // A new speed or voice takes effect from the current sentence.
  const restartIfPlaying = useRef(false)
  useEffect(() => {
    if (!restartIfPlaying.current) {
      restartIfPlaying.current = true
      return
    }
    if (statusRef.current === 'playing') speakAtRef.current(posRef.current)
  }, [prefs.speed, prefs.multi, narrator?.voiceURI])

  const hear = (voiceURI: string) => {
    if (statusRef.current === 'playing') pause()
    announce()
    setSampling(voiceURI)
    speakOnce(SAMPLE_TEXT, device.byURI.get(voiceURI) ?? null, { rate: prefs.speed, onEnd: () => setSampling((s) => (s === voiceURI ? null : s)) })
  }

  // ---- Page wiring -----------------------------------------------------------------------------
  // Stop the voice when leaving the page or closing the tab.
  useEffect(() => {
    const stop = () => {
      token.current++
      if (speechSupported()) window.speechSynthesis.cancel()
    }
    window.addEventListener('pagehide', stop)
    return () => {
      window.removeEventListener('pagehide', stop)
      stop()
      if (watchdog.current) clearTimeout(watchdog.current)
      clearHighlight()
      document.documentElement.removeAttribute('data-lesson-audio-live')
    }
  }, [clearHighlight])

  // iPhone stops speech when the screen locks. Coming back: show it paused at the same sentence.
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState !== 'visible' || statusRef.current !== 'playing') return
      setTimeout(() => {
        const synth = window.speechSynthesis
        if (statusRef.current === 'playing' && !synth.speaking && !synth.pending) {
          token.current++
          setStatusBoth('paused')
          setNote('The reading paused while you were away. Tap play to carry on from the same sentence.')
        }
      }, 600)
    }
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [])

  // Tap a paragraph (once listening has started) to listen from there.
  useEffect(() => {
    if (!started || !items.length) return
    document.documentElement.setAttribute('data-lesson-audio-live', 'true')
    const byKey = new Map(items.map((it, i) => [it.key, i]))
    const onClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null
      if (!target || target.closest('a,button,input,select,textarea,label,summary,audio,video')) return
      const el = target.closest('[data-audio-key]')
      if (!el || window.getSelection()?.toString()) return
      const i = byKey.get(el.getAttribute('data-audio-key') || '')
      if (i !== undefined) jump(i, true)
    }
    document.addEventListener('click', onClick)
    return () => {
      document.removeEventListener('click', onClick)
      document.documentElement.removeAttribute('data-lesson-audio-live')
    }
  }, [started, items, jump])

  // The reader scrolling themselves stops auto-scroll (programmatic scrolling fires none of these).
  useEffect(() => {
    if (status !== 'playing') return
    const away = () => {
      if (!followingRef.current) return
      followingRef.current = false
      setFollowing(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown'].includes(e.key) && !keyBelongsToTarget(e)) away()
    }
    window.addEventListener('wheel', away, { passive: true })
    window.addEventListener('touchmove', away, { passive: true })
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('wheel', away)
      window.removeEventListener('touchmove', away)
      window.removeEventListener('keydown', onKey)
    }
  }, [status])
  const backToReading = () => {
    followingRef.current = true
    setFollowing(true)
    highlight(posRef.current, 'force')
  }

  // Keyboard: space/k play-pause, left/j previous paragraph, right/l next paragraph.
  useEffect(() => {
    if (noVoices || !items.length) return
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || keyBelongsToTarget(e)) return
      const k = e.key.toLowerCase()
      if (k === ' ' || k === 'k') {
        if (statusRef.current === 'idle' && k === ' ') return // space still scrolls until they start listening
        e.preventDefault()
        toggle()
      } else if ((k === 'arrowleft' || k === 'j') && statusRef.current !== 'idle') {
        e.preventDefault()
        prevPara()
      } else if ((k === 'arrowright' || k === 'l') && statusRef.current !== 'idle') {
        e.preventDefault()
        nextPara()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // Mini player: once listening has started and the main card has scrolled away.
  useEffect(() => {
    const el = cardRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(([entry]) => {
      setCardVisible(entry.isIntersecting)
      if (entry.isIntersecting) setMiniClosed(false)
    })
    io.observe(el)
    return () => io.disconnect()
  }, [noVoices])
  // Not once the lesson has been read to the end: nothing left to control from there.
  const showMini = started && status !== 'ended' && !cardVisible && !miniClosed && !noVoices
  useEffect(() => {
    if (!showMini) return
    const prev = document.body.style.paddingBottom
    document.body.style.paddingBottom = 'calc(5.5rem + env(safe-area-inset-bottom))'
    return () => {
      document.body.style.paddingBottom = prev
    }
  }, [showMini])

  // ---- Screen ----------------------------------------------------------------------------------
  if (!items.length) return null

  if (noVoices) {
    return (
      <div className="mb-6 rounded-lg border bg-white p-3 text-sm text-gray-700 sm:p-4" role="note">
        <p className="flex items-start gap-2">
          <Headphones className="mt-0.5 h-4 w-4 shrink-0 text-gray-500" aria-hidden="true" />
          <span>
            <span className="font-medium text-gray-900">Read-aloud isn&rsquo;t available on this device or browser.</span> The lesson works the same as
            text. To listen, add an English voice in your device&rsquo;s settings (iPhone: Settings, Accessibility, Spoken Content. Android: Settings,
            Text-to-speech. Windows: Settings, Time &amp; language, Speech), or open the lesson in Chrome, Edge or Safari.
          </span>
        </p>
      </div>
    )
  }

  const PlayIcon = status === 'playing' ? Pause : Play
  const current = items[pos.unit]
  const nowLabel = sections[currentSectionIdx]?.it.label || lessonTitle
  const remainingSec = Math.max(0, total - (current?.at ?? 0)) / (prefs.speed || 1)
  const playLabel = status === 'playing' ? 'Pause' : status === 'waiting' ? 'Continue' : started || pos.unit > 0 ? 'Resume' : 'Play'
  const speakerName = current?.speaker && prefs.multi ? current.speaker : null

  // Phones (below 640 px), before the first tap: one compact row; the full card opens on Play or Options.
  // Desktop and tablet always show the full card. A voice that must be chosen first shows the full card at once.
  const compact = !opened && !started && !needsChoice && !error
  const carryOn = pos.unit > 0
  const openOptions = () => {
    setOpened(true)
    requestAnimationFrame(() => document.getElementById(`${uid}-voices-btn`)?.focus())
  }

  return (
    <>
      {compact && (
        <div className="mb-6 flex min-h-[72px] items-center gap-3 rounded-lg border bg-white p-3 sm:hidden" role="region" aria-label="Listen to this lesson">
          <button
            type="button"
            onClick={() => play()}
            disabled={!device.ready}
            aria-label={device.ready ? (carryOn ? `Carry on listening from paragraph ${pos.unit + 1}` : 'Play: listen to this lesson') : 'Loading the voices on this device'}
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-primary-700 text-white shadow hover:bg-primary-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2 disabled:opacity-60"
          >
            <Play className="h-5 w-5" aria-hidden="true" />
          </button>
          <div className="min-w-0 flex-1" aria-hidden="true">
            <p className="text-sm font-medium leading-tight text-gray-900">{carryOn ? 'Carry on listening' : 'Listen to this lesson'}</p>
            <p className="mt-0.5 text-xs leading-tight text-gray-600">{carryOn ? `${aboutMinutes(remainingSec)} left` : aboutMinutes(total / (prefs.speed || 1))}</p>
          </div>
          <button
            type="button"
            onClick={openOptions}
            aria-expanded={false}
            aria-controls={`${uid}-card`}
            aria-label="Listening options: speed, voices and sections"
            className="flex min-h-11 shrink-0 items-center gap-1 rounded-md px-2 text-sm font-medium text-gray-700 hover:bg-gray-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
          >
            <Settings2 className="h-5 w-5" aria-hidden="true" /> <span className="max-[359px]:hidden">Options</span>
          </button>
        </div>
      )}
      <div
        ref={cardRef}
        id={`${uid}-card`}
        className={`mb-6 rounded-lg border bg-white p-3 sm:p-4 ${compact ? 'hidden sm:block' : ''}`}
        role="region"
        aria-label="Listen to this lesson"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2 text-sm font-medium text-gray-900">
            <Headphones className="h-4 w-4 shrink-0 text-primary-700" aria-hidden="true" />
            <span>
              Listen to this lesson <span className="whitespace-nowrap font-normal text-gray-600">· {aboutMinutes(total / (prefs.speed || 1))}</span>
            </span>
          </div>
          <div className="flex items-center gap-1">
            <label className="flex items-center gap-1 text-sm text-gray-600">
              <span className="sr-only sm:not-sr-only">Speed</span>
              <select
                value={prefs.speed}
                onChange={(e) => changePrefs({ speed: Number(e.target.value) })}
                className="h-11 rounded-md border border-gray-300 bg-white px-2 text-sm text-gray-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                aria-label="Reading speed"
              >
                {SPEEDS.map((s) => (
                  <option key={s} value={s}>
                    {s}×
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              id={`${uid}-voices-btn`}
              onClick={() => setShowVoices((v) => !v)}
              aria-expanded={showVoices}
              aria-controls={`${uid}-voices`}
              className="flex min-h-11 items-center gap-1 rounded-md px-2 text-sm font-medium text-gray-700 hover:bg-gray-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
            >
              <Settings2 className="h-4 w-4" aria-hidden="true" /> Voices
            </button>
          </div>
        </div>

        {showVoices && (
          <div id={`${uid}-voices`} className="mt-3 rounded-lg border bg-gray-50 p-3">
            {cast.length > 0 && (
              <div className="mb-3 flex items-start justify-between gap-3 border-b pb-3">
                <div className="min-w-0">
                  <p id={`${uid}-multi`} className="text-sm font-medium text-gray-900">
                    Different voices for each person
                  </p>
                  <p className="text-xs text-gray-600">{prefs.multi ? 'People in the stories have their own voices.' : 'One voice reads everything.'}</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={prefs.multi}
                  aria-labelledby={`${uid}-multi`}
                  onClick={() => changePrefs({ multi: !prefs.multi })}
                  className={`relative inline-flex h-11 w-16 shrink-0 items-center rounded-full p-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2`}
                >
                  <span className={`absolute inset-x-1 h-7 rounded-full transition-colors motion-reduce:transition-none ${prefs.multi ? 'bg-primary-700' : 'bg-gray-300'}`} aria-hidden="true" />
                  <span
                    className={`relative h-6 w-6 rounded-full bg-white shadow transition-transform motion-reduce:transition-none ${prefs.multi ? 'translate-x-8' : 'translate-x-1'}`}
                    aria-hidden="true"
                  />
                </button>
              </div>
            )}
            <fieldset>
              <legend className="mb-1 text-sm font-medium text-gray-900">Narrator</legend>
              <div className="max-h-72 overflow-y-auto pr-1">
                {groups.map((g) => (
                  <div key={g.accent} className="mb-2" role="group" aria-label={g.accent}>
                    <p className="px-1 pt-1 text-xs font-semibold uppercase tracking-wide text-gray-600" aria-hidden="true">
                      {g.accent}
                    </p>
                    <ul>
                      {g.voices.map((v) => {
                        const checked = narrator?.voiceURI === v.voiceURI
                        const inputId = `${uid}-v-${v.voiceURI}`
                        return (
                          <li key={v.voiceURI} className="flex items-center gap-2">
                            <label
                              htmlFor={inputId}
                              className={`flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-2 text-sm ${checked ? 'bg-white font-medium text-gray-900 shadow-sm' : 'text-gray-800 hover:bg-white'}`}
                            >
                              <input
                                id={inputId}
                                type="radio"
                                name={`${uid}-narrator`}
                                checked={checked}
                                onChange={() => changePrefs({ narratorURI: v.voiceURI })}
                                className="h-4 w-4 shrink-0 accent-primary-700"
                              />
                              <span className="min-w-0 break-words">{plainVoiceName(v)}</span>
                              {!v.localService && <span className="shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-900">Needs internet</span>}
                            </label>
                            <button
                              type="button"
                              onClick={() => hear(v.voiceURI)}
                              className="flex min-h-11 shrink-0 items-center gap-1 rounded-md px-2 text-sm text-primary-800 hover:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                              aria-label={`Hear ${plainVoiceName(v)}`}
                            >
                              <Volume2 className="h-4 w-4" aria-hidden="true" />
                              {sampling === v.voiceURI ? 'Playing' : 'Hear it'}
                            </button>
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                ))}
              </div>
            </fieldset>
            <p className="mt-2 flex items-start gap-1.5 text-xs text-gray-600">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              These are the voices on this device, so they differ between phones and computers. Voices marked &ldquo;Needs internet&rdquo; send the text to your
              browser&rsquo;s maker to be read.
            </p>
          </div>
        )}

        {started && current && (
          <p className="mt-2 truncate text-sm text-gray-600" aria-live="polite">
            {status === 'waiting' ? (
              <span className="font-medium text-gray-900">Your turn. Tap Continue when you&rsquo;re ready.</span>
            ) : status === 'ended' ? (
              <span className="font-medium text-gray-900">Finished reading this lesson.</span>
            ) : (
              <>
                Now: <span className="font-medium text-gray-900">{nowLabel}</span>
                {speakerName && <span className="text-gray-600"> · {speakerName}</span>}
              </>
            )}
          </p>
        )}

        {/* Where it's reading: drag to move by paragraph */}
        <div className="mt-3">
          <input
            type="range"
            min={0}
            max={Math.max(1, items.length - 1)}
            step={1}
            value={pos.unit}
            onChange={(e) => jump(Number(e.target.value), false)}
            aria-label="Place in the lesson"
            aria-valuetext={`Paragraph ${pos.unit + 1} of ${items.length}${nowLabel ? `, ${nowLabel}` : ''}`}
            className="h-6 w-full cursor-pointer accent-primary-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
          />
          <div className="mt-1 flex justify-between text-xs text-gray-600">
            <span>{started || pos.unit > 0 ? `Paragraph ${pos.unit + 1} of ${items.length}` : 'Times are estimates'}</span>
            <span>{started ? `${aboutMinutes(remainingSec)} left` : aboutMinutes(total / (prefs.speed || 1))}</span>
          </div>
        </div>

        <div className="mt-2 flex items-center justify-center gap-1 sm:gap-3">
          <button type="button" onClick={prevSection} aria-label="Previous section" className={btn}>
            <SkipBack className="h-5 w-5" aria-hidden="true" />
          </button>
          <button type="button" onClick={prevPara} aria-label="Previous paragraph" className={btn}>
            <ChevronsLeft className="h-6 w-6" aria-hidden="true" />
          </button>
          {status === 'waiting' ? (
            <button
              type="button"
              onClick={() => play()}
              className="mx-1 flex h-14 shrink-0 items-center gap-2 rounded-full bg-primary-700 px-5 font-semibold text-white shadow hover:bg-primary-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2"
            >
              <CornerDownRight className="h-5 w-5" aria-hidden="true" /> Continue
            </button>
          ) : (
            <button
              type="button"
              onClick={toggle}
              disabled={!device.ready}
              aria-label={device.ready ? (playLabel === 'Resume' && !started ? `Carry on from paragraph ${pos.unit + 1}` : playLabel) : 'Loading the voices on this device'}
              className="mx-1 flex h-14 w-14 disabled:opacity-60 shrink-0 items-center justify-center rounded-full bg-primary-700 text-white shadow hover:bg-primary-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2"
            >
              <PlayIcon className="h-6 w-6" aria-hidden="true" />
            </button>
          )}
          <button type="button" onClick={nextPara} disabled={pos.unit >= items.length - 1} aria-label="Next paragraph" className={btn}>
            <ChevronsRight className="h-6 w-6" aria-hidden="true" />
          </button>
          <button type="button" onClick={nextSection} disabled={!sections[currentSectionIdx + 1]} aria-label="Next section" className={btn}>
            <SkipForward className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Coming back to a lesson: say in words where it will carry on from. */}
        {!started && pos.unit > 0 && !noVoices && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-primary-50 px-3 py-2 text-sm text-gray-800">
            <p className="min-w-0">
              Carry on from paragraph {pos.unit + 1}
              {nowLabel && nowLabel !== lessonTitle ? <> in &ldquo;{nowLabel}&rdquo;</> : null}. Tap play.
            </p>
            <button
              type="button"
              onClick={() => {
                jump(0, false)
                writePlace(listenerId, lessonId, null)
                save(0)
              }}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-md px-2 font-medium text-primary-800 underline hover:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
            >
              <SkipBack className="h-4 w-4" aria-hidden="true" /> Start from the beginning
            </button>
          </div>
        )}

        {sections.length > 1 && (
          <div className="mt-3 border-t pt-2">
            <button
              type="button"
              onClick={() => setShowSections((v) => !v)}
              aria-expanded={showSections}
              aria-controls={`${uid}-sections`}
              className="flex min-h-11 w-full items-center justify-between gap-2 rounded-md px-1 text-sm font-medium text-gray-700 hover:bg-gray-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
            >
              <span className="flex items-center gap-2">
                <ListOrdered className="h-4 w-4" aria-hidden="true" /> Sections ({sections.length})
              </span>
              {showSections ? <ChevronUp className="h-4 w-4" aria-hidden="true" /> : <ChevronDown className="h-4 w-4" aria-hidden="true" />}
            </button>
            {showSections && (
              <ol id={`${uid}-sections`} className="mt-1 max-h-72 overflow-y-auto">
                {sections.map((s, i) => {
                  const isCurrent = i === currentSectionIdx && started
                  return (
                    <li key={s.it.key}>
                      <button
                        type="button"
                        onClick={() => jump(s.index, true)}
                        aria-current={isCurrent ? 'true' : undefined}
                        className={`flex min-h-11 w-full items-center justify-between gap-3 rounded-md px-2 text-left text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${
                          isCurrent ? 'bg-primary-50 font-medium text-primary-800' : 'text-gray-700 hover:bg-gray-50'
                        }`}
                        style={{ paddingLeft: `${0.5 + Math.max(0, (s.it.level ?? 1) - 1) * 0.75}rem` }}
                      >
                        <span className="min-w-0 break-words">{s.it.label}</span>
                        <span className="shrink-0 text-xs text-gray-600">{Math.max(0, Math.round(s.it.at / 60))} min</span>
                      </button>
                    </li>
                  )
                })}
              </ol>
            )}
          </div>
        )}

        <p className="mt-2 text-xs text-gray-600">
          {started ? 'Tap any paragraph to listen from there.' : 'Read by a voice on your device. Once it’s playing, the part being read is highlighted. Tap any paragraph to jump there.'}
        </p>
        {needsChoice && !showVoices && <p className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">This device&rsquo;s voices need the internet. Open Voices to pick one.</p>}
        {note && (
          <p className="mt-2 rounded-md bg-primary-50 px-3 py-2 text-sm text-primary-900" role="status">
            {note}
          </p>
        )}
        {error && (
          <p className="mt-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
            {error}
          </p>
        )}
      </div>

      {status === 'playing' && !following && (
        <button
          type="button"
          onClick={backToReading}
          className={`fixed left-1/2 z-30 flex min-h-11 -translate-x-1/2 items-center gap-2 rounded-full bg-gray-900 px-4 text-sm font-medium text-white shadow-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2 lg:ml-32 ${
            showMini ? 'bottom-24' : 'bottom-6'
          }`}
          style={{ marginBottom: 'env(safe-area-inset-bottom)' }}
        >
          <ArrowDownToLine className="h-4 w-4" aria-hidden="true" /> Back to where it&rsquo;s reading
        </button>
      )}

      {showMini && (
        <div
          role="region"
          aria-label="Lesson reading controls"
          className="fixed inset-x-0 bottom-0 z-30 border-t bg-white/95 shadow-[0_-2px_8px_rgba(0,0,0,0.08)] backdrop-blur lg:left-64"
          style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
        >
          <div className="h-1 w-full bg-gray-100" aria-hidden="true">
            <div className="h-1 bg-primary-700" style={{ width: `${total ? Math.min(100, ((current?.at ?? 0) / total) * 100) : 0}%` }} />
          </div>
          <div className="mx-auto flex max-w-5xl items-center gap-1 px-2 py-1.5 sm:gap-2 sm:px-4">
            {status === 'waiting' ? (
              <button
                type="button"
                onClick={() => play()}
                className="flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-primary-700 px-4 text-sm font-semibold text-white hover:bg-primary-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2"
              >
                <CornerDownRight className="h-4 w-4" aria-hidden="true" /> Continue
              </button>
            ) : (
              <button
                type="button"
                onClick={toggle}
                aria-label={playLabel}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary-700 text-white hover:bg-primary-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2"
              >
                <PlayIcon className="h-5 w-5" aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              onClick={() => cardRef.current?.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' })}
              className="min-h-11 min-w-0 flex-1 rounded-md px-1 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
              aria-label={`Now reading: ${nowLabel}. Show the full player`}
            >
              <span className="block truncate text-sm font-medium text-gray-900">{status === 'waiting' ? 'Your turn' : nowLabel}</span>
              <span className="block truncate text-xs text-gray-600">{status === 'waiting' ? 'Answer, then tap Continue' : `${aboutMinutes(remainingSec)} left`}</span>
            </button>
            {status !== 'waiting' && (
              <>
                <button type="button" onClick={prevPara} aria-label="Previous paragraph" className={btn}>
                  <ChevronsLeft className="h-5 w-5" aria-hidden="true" />
                </button>
                <button type="button" onClick={nextPara} aria-label="Next paragraph" disabled={pos.unit >= items.length - 1} className={btn}>
                  <ChevronsRight className="h-5 w-5" aria-hidden="true" />
                </button>
              </>
            )}
            <button type="button" onClick={() => setMiniClosed(true)} aria-label="Hide the mini player (the reading keeps going)" className={btn}>
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
    </>
  )
}
