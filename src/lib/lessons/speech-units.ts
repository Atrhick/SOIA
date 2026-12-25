/**
 * Turns a lesson's TEXT blocks into plain speakable text for the "Listen" player.
 * Pure and browser-safe (the device-voice player builds its speech in the browser); unit tested.
 * Server-only helpers (speechHash, the OpenAI voice settings) live in audio-text.ts.
 */
import { parseMarkdown } from '@/lib/lms/markdown'
import { paragraphKey, stripInlineMarkdown } from './lesson-paragraphs'

export interface AudioTextBlock {
  /** Block id: ties each spoken paragraph to the paragraph on the page. */
  id?: string
  type: string
  title?: string | null
  sortOrder: number
  content: unknown
}

export const MAX_CHUNK_CHARS = 4000

const decodeEntities = (s: string) =>
  s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))

/** End a heading or list line with a full stop so the voice pauses. */
const asSentence = (line: string) => {
  const t = line.trim()
  if (!t) return ''
  return /[.!?:;]$/.test(t) ? t : `${t}.`
}

export function htmlToSpeakable(html: string): string {
  let s = html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<img[^>]*>/gi, ' ')
    .replace(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/gi, (_, inner) => `\n\n${asSentence(inner.replace(/<[^>]+>/g, ''))}\n\n`)
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_, inner) => `\n${asSentence(inner.replace(/<[^>]+>/g, ''))}\n`)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|blockquote|ul|ol|tr)>/gi, '\n\n')
    .replace(/<[^>]+>/g, ' ')
  s = decodeEntities(s)
  s = s.replace(/https?:\/\/\S+/g, ' ')
  return tidy(s)
}

/** Placeholder answer spots in the workbook ("[Write here]", "[Choose one]"): never read aloud. */
const PLACEHOLDER = /\[(?:write|choose|type|fill|add|your|enter|circle|pick|list|answer|insert)\b[^\]]*\]/gi
const CHECKBOX = /\[\s?[xX]?\s?\]/g

/** Said at the end of an exercise, after its prompt has been read. */
export const EXERCISE_CUE = 'Pause the audio here and write your answer.'
const EXERCISE_HEADING = /^exercise(?:\s+\d+[a-z]?)?\s*(?:[:.\-–—]\s*|$)/i

/** One line of lesson text as the voice should say it; '' when nothing is left to say. */
export function speakableLine(raw: string): string {
  let s = stripInlineMarkdown(raw)
    .replace(/<[^>]+>/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(PLACEHOLDER, ' ')
    .replace(CHECKBOX, ' ')
    .replace(/_{2,}/g, ' ')
  s = decodeEntities(s)
    .replace(/#(?=\d)/g, 'number ')
    .replace(/[*#|~`>\\]/g, ' ')
    .replace(/(^|\s)_+|_+(?=\s|$)/g, '$1')
    .replace(/\s+/g, ' ')
    .replace(/ ([.,!?;:])/g, '$1')
    .replace(/^[\s.,;:!?\-–—]+/, '')
    .trim()
  return /[A-Za-z0-9À-￿]/.test(s) ? s : ''
}

export type SpeechUnitKind = 'title' | 'heading' | 'text'

/** One paragraph (or heading) of speech, tied by `key` to the paragraph it reads on the page. */
export interface SpeechUnit {
  key: string
  kind: SpeechUnitKind
  level?: number
  label?: string
  text: string
  /** A person from the course's cast speaking this line (dialogue); the narrator otherwise. */
  speaker?: string
  /** The device-voice player stops after this unit and waits for "Continue" (an exercise or the quiz). */
  pause?: 'exercise' | 'quiz'
}

export interface SpeechOptions {
  /** Names in the course's cast list: a quote labelled with one of them is that person speaking. */
  cast?: string[]
  /**
   * For the device-voice player: also read EXERCISE and LESSON_QUIZ blocks, and mark where to wait
   * for the learner (instead of saying "pause the audio").
   */
  interactive?: boolean
}

/** Said in interactive mode where the player waits for the learner. */
export const WAIT_CUE = 'Take a moment to answer. Tap Continue when you are ready.'
/** After the first wait in a lesson, only this short cue is said. */
export const WAIT_CUE_SHORT = 'Your turn.'

/** Where "Continue" goes from a waiting stop: the next unit, or null when that was the last one (the lesson ends). */
export const unitAfterContinue = (unit: number, count: number): number | null => (unit + 1 < count ? unit + 1 : null)

/** Say the full wait cue the first time in a lesson, then only "Your turn." */
function shortenRepeatCues(units: SpeechUnit[]) {
  let seen = false
  for (const u of units) {
    if (!u.pause || u.pause !== 'exercise' || !u.text.endsWith(WAIT_CUE)) continue
    if (seen) u.text = `${u.text.slice(0, -WAIT_CUE.length)}${WAIT_CUE_SHORT}`
    seen = true
  }
  return units
}

const castLookup = (cast?: string[]) => {
  const m = new Map<string, string>()
  for (const name of cast ?? []) if (name.trim()) m.set(name.trim().toLowerCase(), name.trim())
  return m
}

/** Speech units for one markdown TEXT block, keyed `${keyPrefix}:${paragraph}`. */
export function markdownSpeechUnits(md: string, keyPrefix: string, opts: SpeechOptions = {}): SpeechUnit[] {
  const units: SpeechUnit[] = []
  const cast = castLookup(opts.cast)
  let exerciseOpen = false
  const closeExercise = () => {
    if (!exerciseOpen) return
    exerciseOpen = false
    const last = units[units.length - 1]
    if (!last) return
    if (opts.interactive) {
      last.text = `${asSentence(last.text)} ${WAIT_CUE}`
      last.pause = 'exercise'
    } else last.text = `${asSentence(last.text)} ${EXERCISE_CUE}`
  }
  parseMarkdown(md).forEach((p, index) => {
    if (p.pageOnly) return // shown on the page only (tables of times, rating lists, references)
    const key = paragraphKey(keyPrefix, index)
    if (p.type === 'heading') {
      closeExercise()
      const words = speakableLine(p.text)
      if (!words) return
      const label = stripInlineMarkdown(p.text).replace(/[*#]/g, '').trim() || words
      let text = asSentence(words)
      if (EXERCISE_HEADING.test(words)) {
        const rest = words.replace(EXERCISE_HEADING, '').trim()
        text = rest ? `Exercise. ${asSentence(rest)}` : 'Exercise.'
        exerciseOpen = true
      }
      units.push({ key, kind: 'heading', level: p.level, label, text })
      return
    }
    let text = ''
    const lines = (t: string) => t.split('\n').map(speakableLine).filter(Boolean)
    if (p.type === 'paragraph') {
      text = lines(p.text).join(' ')
    } else if (p.type === 'quote') {
      const body = lines(p.text).join(' ')
      const speaker = p.label ? cast.get(p.label.trim().toLowerCase()) : undefined
      if (speaker) {
        // Dialogue: the person's own voice says the line; their name is shown, not read.
        if (body) units.push({ key, kind: 'text', text: body, speaker })
        return
      }
      text = body && p.label ? `${asSentence(speakableLine(p.label))} ${body}` : body
    } else if (p.type === 'list') {
      text = p.items.map(speakableLine).filter(Boolean).map(asSentence).join(' ')
    } else if (p.type === 'table') {
      text = [p.header, ...p.rows]
        .map((row) => row.map(speakableLine).filter(Boolean).join(', '))
        .filter(Boolean)
        .map(asSentence)
        .join(' ')
    }
    if (text) units.push({ key, kind: 'text', text })
  })
  closeExercise()
  return units
}

export function markdownToSpeakable(md: string): string {
  return markdownSpeechUnits(md, 'md')
    .map((u) => u.text)
    .join('\n\n')
}

function tidy(s: string): string {
  return s
    .split(/\n{2,}/)
    .map((p) => p.replace(/[ \t]*\n[ \t]*/g, ' ').replace(/[ \t]+/g, ' ').replace(/ ([.,!?;:])/g, '$1').trim())
    .filter(Boolean)
    .join('\n\n')
}

/** Plain words of a short markdown snippet (an exercise intro or question), '' when nothing to say. */
const snippet = (md: string) =>
  markdownSpeechUnits(md, 'x')
    .map((u) => u.text)
    .join(' ')

/** Interactive mode: an EXERCISE block read question by question, waiting after each. */
function exerciseSpeechUnits(id: string, title: string | null | undefined, content: unknown): SpeechUnit[] {
  const c = (content && typeof content === 'object' ? content : {}) as { intro?: unknown; prompts?: unknown }
  const prompts = Array.isArray(c.prompts) ? (c.prompts as { id?: unknown; label?: unknown; kind?: unknown; options?: unknown }[]) : []
  const units: SpeechUnit[] = []
  const name = title?.trim() ? speakableLine(title) : ''
  units.push({ key: `${id}:title`, kind: 'heading', level: 3, label: name ? `Exercise: ${title!.trim()}` : 'Exercise', text: name ? `Exercise. ${asSentence(name)}` : 'Exercise.' })
  if (typeof c.intro === 'string' && snippet(c.intro)) units.push({ key: `${id}:intro`, kind: 'text', text: snippet(c.intro) })
  prompts.forEach((p, i) => {
    if (typeof p.label !== 'string') return
    let text = asSentence(snippet(p.label) || speakableLine(p.label))
    const options = Array.isArray(p.options) ? p.options.filter((o): o is string => typeof o === 'string').map(speakableLine).filter(Boolean) : []
    if ((p.kind === 'single' || p.kind === 'multi') && options.length) {
      // Each choice is its own sentence, so the voice pauses between them.
      text = `${text} ${p.kind === 'single' ? 'Choose one.' : 'Choose all that apply.'} ${options.map(asSentence).join(' ')}`
    }
    if (!text.trim()) return
    units.push({ key: `${id}:${typeof p.id === 'string' ? p.id : `p${i + 1}`}`, kind: 'text', text: `${text} ${WAIT_CUE}`, pause: 'exercise' })
  })
  return units
}

/** Interactive mode: the lesson quiz is announced, then the player waits (the quiz reads its own questions aloud). */
function quizSpeechUnits(id: string, content: unknown): SpeechUnit[] {
  const c = (content && typeof content === 'object' ? content : {}) as { questions?: unknown }
  const n = Array.isArray(c.questions) ? c.questions.length : 0
  if (!n) return []
  const count = n === 1 ? 'one quick question' : `${n} quick questions`
  return [
    {
      key: `${id}:quiz`,
      kind: 'heading',
      level: 2,
      label: 'Quiz',
      text: `Quiz. ${count[0].toUpperCase()}${count.slice(1)} to help it stick. Each one has a Listen button if you want it read to you. Tap Continue when you are done.`,
      pause: 'quiz',
    },
  ]
}

/** Every spoken unit of the lesson: the title, then each TEXT block's paragraphs in sortOrder. */
export function buildSpeechUnits(blocks: AudioTextBlock[], title?: string, opts: SpeechOptions = {}): SpeechUnit[] {
  const units: SpeechUnit[] = []
  const t = title?.trim()
  if (t) units.push({ key: 'title', kind: 'title', label: t, text: asSentence(speakableLine(t) || t) })
  const sorted = [...blocks].sort((a, z) => a.sortOrder - z.sortOrder)
  sorted.forEach((b, i) => {
    if (opts.interactive && b.id && b.type === 'EXERCISE') {
      units.push(...exerciseSpeechUnits(b.id, b.title, b.content))
      return
    }
    if (opts.interactive && b.id && b.type === 'LESSON_QUIZ') {
      units.push(...quizSpeechUnits(b.id, b.content))
      return
    }
    if (b.type !== 'TEXT' || !b.content || typeof b.content !== 'object') return
    const c = b.content as { content?: unknown; format?: unknown }
    if (typeof c.content !== 'string') return
    const prefix = b.id ?? `block${i}`
    if (c.format === 'html') {
      htmlToSpeakable(c.content)
        .split(/\n{2,}/)
        .filter(Boolean)
        .forEach((text, j) => units.push({ key: `${prefix}:html${j}`, kind: 'text', text }))
    } else {
      units.push(...markdownSpeechUnits(c.content, prefix, opts))
    }
  })
  return opts.interactive ? shortenRepeatCues(units) : units
}

/** All TEXT blocks in sortOrder, as one speakable string (paragraphs separated by blank lines). */
export function buildLessonSpeech(blocks: AudioTextBlock[], title?: string): string {
  return buildSpeechUnits(blocks, title)
    .map((u) => u.text)
    .join('\n\n')
}

/** Split into chunks under maxChars, preferring paragraph, then sentence, then word boundaries. */
export function chunkSpeech(text: string, maxChars = MAX_CHUNK_CHARS): string[] {
  const pieces: string[] = []
  for (const para of text.split(/\n{2,}/)) {
    if (para.length < maxChars) {
      pieces.push(para)
      continue
    }
    const sentences = para.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) ?? [para]
    for (const sent of sentences) {
      if (sent.length < maxChars) {
        pieces.push(sent.trim())
        continue
      }
      let cur = ''
      for (const word of sent.split(/\s+/)) {
        if (cur && cur.length + 1 + word.length >= maxChars) {
          pieces.push(cur)
          cur = ''
        }
        cur = cur ? `${cur} ${word}` : word.slice(0, maxChars - 1)
      }
      if (cur) pieces.push(cur)
    }
  }
  const chunks: string[] = []
  let cur = ''
  for (const p of pieces.filter(Boolean)) {
    const joined = cur ? `${cur}\n\n${p}` : p
    if (joined.length < maxChars) cur = joined
    else {
      if (cur) chunks.push(cur)
      cur = p
    }
  }
  if (cur) chunks.push(cur)
  return chunks
}

/** Rough listening length: about 150 spoken words a minute. */
export function estimateDurationSec(text: string): number {
  const words = text.split(/\s+/).filter(Boolean).length
  return Math.max(1, Math.round((words / 150) * 60))
}

