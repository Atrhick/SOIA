/**
 * Server side of the lesson speech helpers: everything in speech-units.ts, plus the hash and the
 * OpenAI voice settings used by the (now unused) MP3 maker.
 */
import { createHash } from 'crypto'

export * from './speech-units'

export function speechHash(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

export { DEFAULT_TTS_INSTRUCTIONS, DEFAULT_TTS_VOICE, supportsTtsInstructions, ttsInstructions } from './tts-voice'
