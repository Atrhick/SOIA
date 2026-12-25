/**
 * Follow-along highlighting for the device-voice player, browser only.
 * The paragraph being read gets data-audio-active (styled by AUDIO_PARAGRAPH in lesson-text.tsx).
 * Inside it, the sentence and (where the browser reports word boundaries) the word are marked with
 * the CSS Custom Highlight API, which changes no DOM, so React and screen readers are undisturbed.
 * Browsers without it (older Firefox / Safari) still get the paragraph highlight.
 */

// Built with new RegExp: the project's TypeScript target rejects the `u` flag in a literal.
const WORD = new RegExp("[\\p{L}\\p{N}]+(?:['’][\\p{L}\\p{N}]+)*", 'gu')

interface DomWord {
  node: Text
  start: number
  end: number
  norm: string
}

const norm = (w: string) => w.toLowerCase().replace(/’/g, "'")

function domWords(el: Element): DomWord[] {
  const out: DomWord[] = []
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  let n: Node | null
  while ((n = walker.nextNode())) {
    const node = n as Text
    // Skip the speaker name shown over a dialogue line (it isn't read).
    if ((node.parentElement?.closest('[data-audio-skip]') ?? null) !== null) continue
    const text = node.data
    WORD.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = WORD.exec(text))) out.push({ node, start: m.index, end: m.index + m[0].length, norm: norm(m[0]) })
  }
  return out
}

function spokenWords(s: string): { start: number; norm: string }[] {
  const out: { start: number; norm: string }[] = []
  WORD.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = WORD.exec(s))) out.push({ start: m.index, norm: norm(m[0]) })
  return out
}

const supported = () => typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined'

export class FollowAlong {
  private el: Element | null = null
  private words: DomWord[] = []
  /** Index in `words` where the current sentence starts, and how many words it has. */
  private sentStart = -1
  private sentLen = 0
  private sentWords: { start: number; norm: string }[] = []
  /** Where the next sentence search starts (sentences are read in order). */
  private cursor = 0

  /** A new paragraph: forget the old one. */
  paragraph(el: Element | null) {
    if (el === this.el) return
    this.clear()
    this.el = el
    this.words = el ? domWords(el) : []
    this.cursor = 0
  }

  /** Marks `sentence` (as spoken) inside the current paragraph. `index` = its place among the paragraph's sentences. */
  sentence(sentence: string, index: number) {
    if (index === 0) this.cursor = 0
    this.sentWords = spokenWords(sentence)
    this.sentStart = -1
    this.sentLen = this.sentWords.length
    if (!this.el || !this.sentWords.length || !this.words.length) return this.paint()
    const probe = Math.min(3, this.sentWords.length)
    const matches = (at: number) => {
      for (let k = 0; k < probe; k++) if (this.words[at + k]?.norm !== this.sentWords[k].norm) return false
      return true
    }
    let found = -1
    for (let i = this.cursor; i <= this.words.length - probe && found < 0; i++) if (matches(i)) found = i
    if (found < 0) for (let i = 0; i < this.cursor && found < 0; i++) if (matches(i)) found = i
    this.sentStart = found
    if (found >= 0) this.cursor = found + this.sentLen
    this.paint()
  }

  /** The browser said it reached `charIndex` in the current sentence. */
  word(charIndex: number) {
    if (this.sentStart < 0 || !supported()) return
    let k = -1
    for (let i = 0; i < this.sentWords.length; i++) if (this.sentWords[i].start <= charIndex) k = i
    const w = k >= 0 ? this.words[this.sentStart + k] : undefined
    if (!w) return
    try {
      const r = new Range()
      r.setStart(w.node, w.start)
      r.setEnd(w.node, w.end)
      CSS.highlights.set('lesson-word', new Highlight(r))
    } catch {
      // The page changed under us; the paragraph highlight is enough.
    }
  }

  private paint() {
    if (!supported()) return
    CSS.highlights.delete('lesson-word')
    if (this.sentStart < 0) {
      CSS.highlights.delete('lesson-sentence')
      return
    }
    const first = this.words[this.sentStart]
    const last = this.words[Math.min(this.words.length - 1, this.sentStart + this.sentLen - 1)]
    if (!first || !last) return
    try {
      const r = new Range()
      r.setStart(first.node, first.start)
      r.setEnd(last.node, last.end)
      CSS.highlights.set('lesson-sentence', new Highlight(r))
    } catch {
      CSS.highlights.delete('lesson-sentence')
    }
  }

  clear() {
    this.el = null
    this.words = []
    this.sentStart = -1
    if (supported()) {
      CSS.highlights.delete('lesson-sentence')
      CSS.highlights.delete('lesson-word')
    }
  }
}
