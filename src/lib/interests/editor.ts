/**
 * Interest assessments, stage 2: the word editor's rules (browser-safe, tested in editor.test.ts).
 * Every text in a version's content is a field (found by walking the content, so nothing can be missed). Fixed in
 * this release: ids, types, strengths, drawings, the number of questions and answers (the four age choices too),
 * limits. The only other change allowed is swapping an answer's low / medium / high setting inside one question.
 * Publishing is blocked by: an empty required text, a scored question without one low, one medium and one high
 * answer, a low or medium answer without a next line and step, text over its limit, an unknown {word}.
 */
import { SEEDS, contentProblems, type InterestContent } from './content'

export type Path = (string | number)[]
export interface TextField {
  path: Path
  /** DOM id and link target. */
  id: string
  section: string
  label: string
  value: string
  max: number
  required: boolean
  /** The {words} this text may use. */
  words: string[]
}

/** Never edited in this release (ids, structure, numbers). `points` changes only by swapping. */
const FIXED = new Set(['schema', 'kind', 'id', 'type', 'strength', 'drawing', 'own', 'points', 'maxLength', 'optional'])
/** Empty is allowed: an empty proof, "still" or "started" line simply isn't shown. */
const OPTIONAL = new Set(['proof', 'line', 'started'])
/** The longest any text may be, whatever its own limit. */
export const HARD_MAX = 2000

const pattern = (path: Path) => path.map((p) => (typeof p === 'number' ? '#' : p)).join('.')

/** Limits by field (pattern), about twice the longest starting text, so phones still read well. */
const LIMITS: Record<string, number> = {
  title: 90, intro: 300, fine: 300, 'levels.#': 30,
  'strengths.#.name': 30, 'strengths.#.headline': 80, 'strengths.#.close': 200, 'strengths.#.high.next': 220, 'strengths.#.high.step': 200,
  'questions.#.text': 160, 'questions.#.hint': 120, 'questions.#.label': 60,
  'questions.#.answers.#.text': 80, 'questions.#.answers.#.scene': 320, 'questions.#.answers.#.label': 60, 'questions.#.answers.#.ask': 200,
  'questions.#.answers.#.proof': 160, 'questions.#.answers.#.next': 200, 'questions.#.answers.#.step': 200, 'questions.#.answers.#.line': 160,
  'questions.#.answers.#.started': 140, 'questions.#.answers.#.doubt.quote': 60, 'questions.#.answers.#.doubt.reply': 280,
  'own.label': 60, 'own.hint': 120, 'own.eyebrow': 60, 'own.close': 160,
  'invite.heading': 80, 'invite.text': 400, 'invite.question': 60, 'invite.week.#': 100, 'invite.notNow': 240,
  'invite.under16.heading': 60, 'invite.under16.text': 160, 'invite.over24.heading': 90, 'invite.over24.text': 160, 'invite.over24.button': 40,
  'invite.price': 200, 'invite.takes.button': 30, 'invite.takes.items.#': 140, 'invite.ownProgram': 200,
  'contact.consent': 300, 'contact.consentText': 200, 'contact.teen.intro': 220,
  'ui.heroAlt': 140, 'ui.sceneAlt': 140,
}
function limitFor(pat: string): number {
  if (LIMITS[pat]) return LIMITS[pat]
  if (pat.startsWith('invite.options.')) return 40
  if (pat.startsWith('results.')) return 140
  if (pat.startsWith('messages.')) return 500
  if (pat.startsWith('ui.')) return 60
  return 200
}

/** {words} allowed per field: the ones the starting content uses at the same place (both assessments). */
const WORDS: Record<string, Set<string>> = (() => {
  const out: Record<string, Set<string>> = {}
  const walk = (v: unknown, path: Path) => {
    if (typeof v === 'string') {
      const set = (out[pattern(path)] ??= new Set())
      Array.from(v.matchAll(/\{(\w+)\}/g)).forEach((m) => set.add(m[1]))
    } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, [...path, i]))
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, [...path, k])
  }
  walk(SEEDS.young, [])
  walk(SEEDS.coach, [])
  return out
})()

const KEY_LABEL: Record<string, string> = {
  title: 'Title (the first question)', intro: 'Intro', fine: 'Small print', text: 'Text', hint: 'Hint under the question', label: 'Label',
  scene: 'Scene on the results page', ask: 'What they’d like to talk about', proof: 'Proof line (“You’ve already started”)',
  next: 'What’s next', step: 'One thing to try this week', line: '“Still” line', started: 'Opening line (“You’ve already started”)',
  quote: 'What they said', reply: 'Our answer', name: 'Name', headline: 'Headline', close: 'Closing line', heading: 'Heading', button: 'Button',
  question: 'Question', notNow: 'Not right now', price: 'Price line', ownProgram: 'Own program line', eyebrow: 'Small line above',
}
const human = (k: string) => KEY_LABEL[k] ?? k.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (x) => x.toUpperCase())
const LEVELS = ['', 'Low', 'Medium', 'High']
export const levelName = (points: number | undefined) => LEVELS[points ?? 0] ?? ''

function placeOf(c: InterestContent, path: Path): { section: string; label: string } {
  const [top, a, b, cc, ...rest] = path
  const last = String(path[path.length - 1])
  if (top === 'title' || top === 'intro' || top === 'fine') return { section: 'First screen', label: human(String(top)) }
  if (top === 'questions') {
    const q = c.questions[a as number]
    const section = `Question ${(a as number) + 1}: ${q.text.slice(0, 60)}${q.text.length > 60 ? '…' : ''}`
    if (b !== 'answers') return { section, label: b === 'text' ? 'Question' : human(String(b)) }
    const ans = q.answers![cc as number]
    const lvl = q.type === 'scored' ? ` (${levelName(ans.points).toLowerCase()})` : ''
    const what = rest.length > 1 ? `${rest[0] === 'doubt' ? 'Doubt' : human(String(rest[0]))}: ${human(last)}` : rest[0] === 'text' ? 'Answer' : human(last)
    return { section, label: `Answer ${(cc as number) + 1}${lvl} · ${what}` }
  }
  if (top === 'levels') return { section: 'Strengths and levels', label: `Level ${(a as number) + 1} name` }
  if (top === 'strengths') {
    const s = c.strengths[a as number]
    return { section: 'Strengths and levels', label: `${s.name || s.id} · ${b === 'high' ? (cc === 'next' ? 'What’s next (high)' : 'One thing to try (high)') : human(String(b))}` }
  }
  if (top === 'own') return { section: 'In their own words', label: human(last) }
  if (top === 'results') return { section: 'Results page', label: human(last) }
  if (top === 'invite') {
    const lbl = a === 'options' ? `Choice: ${human(String(b))}` : a === 'week' ? `What a week looks like, line ${(b as number) + 1}` : a === 'takes' && b === 'items' ? `What it takes, line ${(cc as number) + 1}` : path.length > 2 ? `${human(String(a))}: ${human(last)}` : human(last)
    return { section: 'Invitation', label: lbl }
  }
  if (top === 'contact') return { section: 'Asking to talk (stage 3)', label: path.length > 2 ? `${human(String(a))}: ${human(last)}` : human(last) }
  if (top === 'messages') return { section: 'Messages people send (stage 3)', label: human(last) }
  if (top === 'ui') return { section: 'Buttons and small words', label: human(last) }
  return { section: 'Other', label: path.join(' · ') }
}

/** Every editable text in this content, in page order. */
/**
 * Key order per object (pattern), as written in the seeds. Content read back from the database (jsonb) has its keys
 * in Postgres's own order, so fields are always listed in this order instead, whatever order the keys arrive in.
 */
function keyOrder(seed: unknown): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  const walk = (v: unknown, path: Path) => {
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, [...path, i]))
    else if (v && typeof v === 'object') {
      const list = (out[pattern(path)] ??= [])
      for (const [k, x] of Object.entries(v)) { if (!list.includes(k)) list.push(k); walk(x, [...path, k]) }
    }
  }
  walk(seed, [])
  return out
}
/** Per kind (the content's own `kind`), from that kind's seed. */
const KEY_ORDER = { young: keyOrder(SEEDS.young), coach: keyOrder(SEEDS.coach) } as Record<string, Record<string, string[]>>
const ordered = (c: InterestContent, v: object, path: Path): [string, unknown][] => {
  const order = (KEY_ORDER[(c as { kind?: string }).kind ?? ''] ?? KEY_ORDER.young)[pattern(path)] ?? []
  const rank = (k: string) => { const i = order.indexOf(k); return i < 0 ? order.length : i }
  return Object.entries(v).sort((x, y) => rank(x[0]) - rank(y[0]))
}

export function textFields(c: InterestContent): TextField[] {
  const out: TextField[] = []
  const walk = (v: unknown, path: Path) => {
    const key = path[path.length - 1]
    if (typeof key === 'string' && FIXED.has(key)) return
    if (typeof v === 'string') {
      const pat = pattern(path)
      let required = !(typeof key === 'string' && OPTIONAL.has(key))
      // next / step: needed on low and medium answers only (a high answer uses the strength's own lines).
      if (path[0] === 'questions' && path[2] === 'answers' && (key === 'next' || key === 'step')) {
        const ans = c.questions[path[1] as number].answers![path[3] as number]
        required = (ans.points ?? 3) < 3
      }
      out.push({ path, id: `f-${path.join('-')}`, ...placeOf(c, path), value: v, max: limitFor(pat), required, words: Array.from(WORDS[pat] ?? []) })
    } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, [...path, i]))
    else if (v && typeof v === 'object') for (const [k, x] of ordered(c, v, path)) walk(x, [...path, k])
  }
  walk(c, [])
  return out
}

/** What's wrong with one field, or null. */
export function fieldProblem(f: TextField): string | null {
  if (f.required && !f.value.trim()) return 'This can’t be empty.'
  if (Array.from(f.value).length > f.max) return `Too long: ${Array.from(f.value).length} of ${f.max} characters.`
  const unknown = Array.from(new Set(Array.from(f.value.matchAll(/\{(\w*)\}/g)).map((m) => m[1]))).filter((w) => !f.words.includes(w))
  if (unknown.length) return `Unknown ${unknown.map((w) => `{${w}}`).join(', ')}. ${f.words.length ? `You can use ${f.words.map((w) => `{${w}}`).join(', ')}.` : 'This text can’t use any {words}.'}`
  return null
}

export interface EditProblem { id: string | null; section: string; text: string }
/** Everything that blocks publishing, field by field where it belongs to one. */
export function editProblems(c: InterestContent): EditProblem[] {
  const shape = contentProblems(c)
  // Empty texts and the next/step rule are said at the field itself (below), with a link to it.
  const out: EditProblem[] = shape
    .filter((t) => !/is empty|has no text|has an empty text|needs a scene and a label|needs a next line and a step/.test(t))
    .map((text) => ({ id: null, section: 'Structure', text }))
  if (out.length) return out
  for (const f of textFields(c)) {
    const p = fieldProblem(f)
    if (p) out.push({ id: f.id, section: f.section, text: `${f.label}: ${p}` })
  }
  return out
}

/** Change one text. Returns a new content object; anything not a text field is refused (returns the same object). */
export function setText(c: InterestContent, path: Path, value: string): InterestContent {
  const key = path[path.length - 1]
  if (typeof key === 'string' && FIXED.has(key)) return c
  const copy = structuredClone(c) as unknown as Record<string | number, unknown>
  let at: Record<string | number, unknown> = copy
  for (const p of path.slice(0, -1)) {
    const next = at[p]
    if (!next || typeof next !== 'object') return c
    at = next as Record<string | number, unknown>
  }
  if (typeof at[key] !== 'string') return c
  at[key] = value
  return copy as unknown as InterestContent
}

/** Give answer `answerIndex` of a scored question the level `points`; the answer that had it takes the old level. */
export function setLevel(c: InterestContent, questionIndex: number, answerIndex: number, points: number): InterestContent {
  const q = c.questions[questionIndex]
  if (!q || q.type !== 'scored' || !q.answers?.[answerIndex] || ![1, 2, 3].includes(points)) return c
  const copy = structuredClone(c)
  const answers = copy.questions[questionIndex].answers!
  const old = answers[answerIndex].points
  const other = answers.findIndex((a, i) => i !== answerIndex && a.points === points)
  answers[answerIndex].points = points
  if (other >= 0) answers[other].points = old
  return copy
}

/**
 * The browser sends the whole edited content; only text changes and level swaps are accepted. Returns why not, or
 * null. (Nothing is trusted: same keys, same array lengths, same ids and fixed values; each scored question keeps
 * one low, one medium and one high.)
 */
export function editRefusal(base: InterestContent, next: unknown): string | null {
  const bad = 'Only the words and the low / medium / high settings can change. Please reload.'
  const walk = (a: unknown, b: unknown, path: Path): string | null => {
    const key = path[path.length - 1]
    if (typeof a === 'string') {
      if (typeof b !== 'string') return bad
      if (typeof key === 'string' && FIXED.has(key) && a !== b) return bad
      if (b.length > HARD_MAX) return 'A text is far too long.'
      return null
    }
    if (typeof a === 'number' || typeof a === 'boolean' || a === null) {
      if (key === 'points' && typeof b === 'number' && [1, 2, 3].includes(b)) return null
      return a === b ? null : bad
    }
    if (Array.isArray(a)) {
      if (!Array.isArray(b) || a.length !== b.length) return bad
      for (let i = 0; i < a.length; i++) { const r = walk(a[i], b[i], [...path, i]); if (r) return r }
      return null
    }
    if (a && typeof a === 'object') {
      if (!b || typeof b !== 'object' || Array.isArray(b)) return bad
      const ka = Object.keys(a).sort(), kb = Object.keys(b as object).sort()
      if (ka.join() !== kb.join()) return bad
      for (const k of ka) { const r = walk((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], [...path, k]); if (r) return r }
      return null
    }
    return a === b ? null : bad
  }
  const r = walk(base, next, [])
  if (r) return r
  for (const q of (next as InterestContent).questions) {
    if (q.type === 'scored' && q.answers!.map((a) => a.points).sort().join() !== '1,2,3') return 'Each scored question needs one low, one medium and one high answer.'
    if (q.type !== 'scored' && q.answers?.some((a, i) => a.points !== base.questions.find((x) => x.id === q.id)!.answers![i].points)) return bad
  }
  return null
}
