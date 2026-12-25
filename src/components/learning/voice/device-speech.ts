'use client'

/**
 * Browser glue for reading lessons aloud with the device's own voices (Web Speech API): loading the
 * voice list, the listener's saved choices, and making sure only one thing on the device speaks.
 */
import { useEffect, useState } from 'react'
import type { VoiceLike } from '@/lib/lessons/device-voices'

export const speechSupported = () => typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined'

export interface DeviceVoices {
  /** false until the browser has had a chance to list its voices. */
  ready: boolean
  supported: boolean
  voices: VoiceLike[]
  byURI: Map<string, SpeechSynthesisVoice>
}

const snapshot = (): SpeechSynthesisVoice[] => {
  try {
    return window.speechSynthesis.getVoices()
  } catch {
    return []
  }
}

/**
 * The device's voices. Many browsers list none at first and fill the list later (Chrome fires
 * `voiceschanged`; Safari sometimes fires nothing), so this listens and also checks again for a few seconds.
 */
export function useDeviceVoices(): DeviceVoices {
  const [state, setState] = useState<DeviceVoices>({ ready: false, supported: true, voices: [], byURI: new Map() })
  useEffect(() => {
    if (!speechSupported()) {
      setState({ ready: true, supported: false, voices: [], byURI: new Map() })
      return
    }
    let stopped = false
    const read = (final = false) => {
      if (stopped) return
      const raw = snapshot()
      if (!raw.length && !final) return
      const byURI = new Map<string, SpeechSynthesisVoice>()
      const voices: VoiceLike[] = []
      for (const v of raw) {
        const uri = v.voiceURI || v.name
        if (byURI.has(uri)) continue
        byURI.set(uri, v)
        voices.push({ voiceURI: uri, name: v.name, lang: v.lang || '', localService: v.localService !== false, default: !!v.default })
      }
      setState({ ready: true, supported: true, voices, byURI })
    }
    read()
    const synth = window.speechSynthesis
    const onChange = () => read()
    synth.addEventListener?.('voiceschanged', onChange)
    const timers = [250, 700, 1500, 3000].map((ms, i, all) => setTimeout(() => read(i === all.length - 1), ms))
    return () => {
      stopped = true
      synth.removeEventListener?.('voiceschanged', onChange)
      timers.forEach(clearTimeout)
    }
  }, [])
  return state
}

// ---------------------------------------------------------------------------------------------
// Saved choices: per person, on this device
// ---------------------------------------------------------------------------------------------

export interface VoicePrefs {
  narratorURI: string | null
  /** "Different voices for each person" */
  multi: boolean
  speed: number
}

export const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2]
const DEFAULTS: VoicePrefs = { narratorURI: null, multi: true, speed: 1 }
const prefsKey = (userId?: string) => `soia.readAloud.prefs${userId ? `.${userId}` : ''}`

export function readPrefs(userId?: string): VoicePrefs {
  try {
    const raw = JSON.parse(window.localStorage.getItem(prefsKey(userId)) || 'null') as Partial<VoicePrefs> | null
    if (!raw || typeof raw !== 'object') return DEFAULTS
    return {
      narratorURI: typeof raw.narratorURI === 'string' ? raw.narratorURI : null,
      multi: typeof raw.multi === 'boolean' ? raw.multi : true,
      speed: SPEEDS.includes(Number(raw.speed)) ? Number(raw.speed) : 1,
    }
  } catch {
    return DEFAULTS
  }
}

export function writePrefs(userId: string | undefined, prefs: VoicePrefs) {
  try {
    window.localStorage.setItem(prefsKey(userId), JSON.stringify(prefs))
    window.dispatchEvent(new CustomEvent('soia-read-aloud-prefs'))
  } catch {
    // Private mode or storage blocked: the choice just isn't remembered.
  }
}

/** The exact place (paragraph + sentence) last reached in a lesson, on this device. */
export interface ReadPlace {
  key: string
  unit: number
  sentence: number
}
const placeKey = (userId: string | undefined, lessonId: string) => `soia.readAloud.place.${userId ?? 'me'}.${lessonId}`

export function readPlace(userId: string | undefined, lessonId: string): ReadPlace | null {
  try {
    const p = JSON.parse(window.localStorage.getItem(placeKey(userId, lessonId)) || 'null') as ReadPlace | null
    return p && typeof p.key === 'string' && Number.isInteger(p.unit) && Number.isInteger(p.sentence) ? p : null
  } catch {
    return null
  }
}
export function writePlace(userId: string | undefined, lessonId: string, place: ReadPlace | null) {
  try {
    if (place) window.localStorage.setItem(placeKey(userId, lessonId), JSON.stringify(place))
    else window.localStorage.removeItem(placeKey(userId, lessonId))
  } catch {
    // Not remembered on this device; the server keeps the rough place.
  }
}

// ---------------------------------------------------------------------------------------------
// One speaker at a time
// ---------------------------------------------------------------------------------------------

const CHANNEL = 'soia-read-aloud'

/**
 * Tells every other reader (other players or "Listen" buttons, in this tab or another) to stop, and
 * calls `onOtherStarted` when someone else starts. Returns a function that announces "I'm starting".
 */
export function useOneSpeaker(id: string, onOtherStarted: () => void): () => void {
  const [channel, setChannel] = useState<BroadcastChannel | null>(null)
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return
    const ch = new BroadcastChannel(CHANNEL)
    ch.onmessage = (e: MessageEvent<{ type?: string; id?: string }>) => {
      if (e.data?.type === 'start' && e.data.id !== id) onOtherStarted()
    }
    setChannel(ch)
    return () => ch.close()
  }, [id, onOtherStarted])
  return () => channel?.postMessage({ type: 'start', id })
}

/** Speak one short text once (the "Hear it" samples and the quiz's Listen buttons). */
export function speakOnce(
  text: string,
  voice: SpeechSynthesisVoice | null,
  opts: { rate?: number; pitch?: number; onEnd?: () => void } = {}
): SpeechSynthesisUtterance | null {
  if (!speechSupported()) return null
  const synth = window.speechSynthesis
  synth.cancel()
  const u = new SpeechSynthesisUtterance(text)
  if (voice) {
    u.voice = voice
    u.lang = voice.lang
  }
  u.rate = opts.rate ?? 1
  u.pitch = opts.pitch ?? 1
  u.onend = () => opts.onEnd?.()
  u.onerror = () => opts.onEnd?.()
  synth.speak(u)
  return u
}
