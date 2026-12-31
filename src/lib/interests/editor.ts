/**
 * Interest assessments, stage 2: the word editor's rules (browser-safe, tested in editor.test.ts).
 * Every text in a version's content is a field (found by walking the content, so nothing can be missed), except
 * what `placeKind` says isn't (decided by place, not by key name alone): code values, the four age choices (fixed:
 * the under-18 rules depend on them) and question 1's text (it is the title, written from the title field). Fixed
 * in this release: ids, types, strengths, drawings, the number of questions and answers, limits. The only other change allowed is swapping an answer's low / medium / high setting inside one question.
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

/** Code values, never words, wherever they are (ids, types, links between parts, numbers). `points` changes only by swapping. */
const FIXED_KEYS = new Set(['schema', 'kind', 'id', 'type', 'strength', 'drawing', 'points', 'maxLength', 'optional'])
export const FIXED_WHY = 'Fixed, because the under-18 rules depend on it.'

/**
 * What the value at `path` is, by its place in the content:
 * field = editable words; fixed = words shown but not editable (the age choices); follows = written from another
 * field (question 1's text is the title); code = never shown as words (ids, types, the answer flag `own`...).
 */
export type PlaceKind = 'field' | 'fixed' | 'follows' | 'code'
export function placeKind(c: InterestContent, path: Path): PlaceKind {
  const key = path[path.length - 1]
  if (typeof key === 'string' && FIXED_KEYS.has(key)) return 'code'
  if (path[0] === 'questions') {
    const q = c.questions[path[1] as number]
    // The answer flag `own` (a want answer that asks for their own words). The top-level `own` block is words.
    if (path[2] === 'answers' && path.length === 5 && key === 'own') return 'code'
    if (q?.type === 'age' && path[2] === 'answers' && key === 'text') return 'fixed'
    if (q?.type === 'theme' && path.length === 3 && key === 'text') return 'follows'
  }
  // The typed last question's two buttons: hidden when the content has no typed question.
  if (path[0] === 'ui' && (key === 'seePage' || key === 'skip') && !c.questions.some((q) => q.type === 'text')) return 'code'
  return 'field'
}
const themeIndex = (c: InterestContent) => c.questions.findIndex((q) => q.type === 'theme')

/** Text that counts as empty: only spaces and invisible characters (zero-width space, joiners, soft hyphen...). */
export const isBlank = (v: string) => !v.replace(/[\s\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFEFF\uFFA0]/g, '')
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

/** What each {word} is replaced with, shown beside the fields that may use it. */
export const WORD_MEANING: Record<string, string> = {
  name: 'the first name of the coach or ambassador on the link',
  replier: 'who will reply: the coach’s first name, or “Someone on our team”',
  aReplier: 'who will reply, in the middle of a sentence: the coach’s first name, or “someone on our team”',
  teamEmail: 'the team’s email address',
  parent: 'the parent’s or guardian’s name they typed',
  first: 'the person’s first name',
  sender: 'the first name of whoever sends the message',
  ask: 'the line about what they’d like to talk about (from their answer to question 1)',
  contactKind: '“number” or “email address”, whichever they gave',
  link: 'the link to book a call',
  n: 'the number of the question they’re on',
  total: 'how many questions there are',
  quote: 'the doubt they picked, in their words',
}

const LEVELS = ['', 'Low', 'Medium', 'High']
export const levelName = (points: number | undefined) => LEVELS[points ?? 0] ?? ''

const NOT_YET = ' (not in use yet)'
/** Plain labels for every place outside the questions and strengths: where it shows, and when. */
const LABELS: Record<string, [section: string, label: string]> = {
  title: ['First screen', 'Title: the first question, the big heading on the first screen'],
  intro: ['First screen', 'Intro under the title'],
  fine: ['First screen', 'Small print under the intro'],
  'ui.heroAlt': ['First screen', 'Picture description for people who can’t see it (first screen)'],
  'own.label': ['In their own words', 'Question asking for their own words (after they choose “Something else, in my own words”)'],
  'own.hint': ['In their own words', 'Hint under that question'],
  'own.eyebrow': ['In their own words', 'Small line above their own words on the results page'],
  'own.close': ['In their own words', 'Closing line under the scene on the results page, when they wrote their own words'],
  'results.eyebrow': ['Results page', 'Small line above the big headline'],
  'results.when': ['Results page', 'Line above the scene (the day a year from now)'],
  'results.startedHeading': ['Results page', 'Heading over what they’ve already done'],
  'results.nothingYet': ['Results page', 'Shown under that heading when none of their answers gives a line'],
  'results.levelsHeading': ['Results page', 'Heading over the strengths and their levels'],
  'results.pickedNote': ['Results page', 'Note beside the strength they picked'],
  'results.suggestedNote': ['Results page', 'Note beside the strength we suggest, when they wrote their own words'],
  'results.nextHeading': ['Results page', 'Heading over the advice on what to work on next'],
  'results.ownNextHeading': ['Results page', 'That same heading, when they wrote their own words'],
  'results.stepHeading': ['Results page', 'Heading over the one thing to try this week'],
  'results.footer': ['Results page', 'Line at the bottom of the results page'],
  'results.help': ['Results page', 'Help line at the bottom of every screen (988)'],
  'ui.sceneAlt': ['Results page', 'Picture description for people who can’t see it (the scene on the results page)'],
  'invite.heading': ['Invitation', 'Heading'],
  'invite.text': ['Invitation', 'Text under the heading'],
  'invite.question': ['Invitation', 'Question above the choices'],
  'invite.options.book': ['Invitation', 'Choice: pick a time for a call now'],
  'invite.options.write': ['Invitation', 'Choice: have the coach or ambassador on the link write to them'],
  'invite.options.writeTeam': ['Invitation', 'Choice: have someone write to them (link without a person)'],
  'invite.options.week': ['Invitation', 'Choice: see what a week looks like'],
  'invite.options.no': ['Invitation', 'Choice: not right now'],
  'invite.notNow': ['Invitation', 'Shown after they choose “not right now”'],
  'invite.under16.heading': ['Invitation', 'Under 16: heading (shown instead of the invitation)'],
  'invite.under16.text': ['Invitation', 'Under 16: text'],
  'invite.over24.heading': ['Invitation', 'Over 24: heading (shown instead of the invitation)'],
  'invite.over24.text': ['Invitation', 'Over 24: text'],
  'invite.over24.button': ['Invitation', 'Over 24: button to the assessment for coaches'],
  'invite.price': ['Invitation', 'Line about the fee'],
  'invite.takes.button': ['Invitation', 'Button that shows what it takes'],
  'invite.ownProgram': ['Invitation', 'Line about offering a paid program of their own'],
  'contact.teamReplier': ['Asking to talk' + NOT_YET, 'Who replies on a link without a person, at the start of a sentence'],
  'contact.teamReplierInside': ['Asking to talk' + NOT_YET, 'Who replies on a link without a person, in the middle of a sentence'],
  'contact.notThisPerson': ['Asking to talk' + NOT_YET, 'Note when someone on our team replies instead of the person on the link'],
  'contact.nameLabel': ['Asking to talk' + NOT_YET, 'Label over the box for their first name'],
  'contact.howLabel': ['Asking to talk' + NOT_YET, 'Question: how to reach them'],
  'contact.phoneLabel': ['Asking to talk' + NOT_YET, 'Label over the phone number box'],
  'contact.emailLabel': ['Asking to talk' + NOT_YET, 'Label over the email box'],
  'contact.channels.TEXT': ['Asking to talk' + NOT_YET, 'Choice: text message'],
  'contact.channels.CALL': ['Asking to talk' + NOT_YET, 'Choice: phone call'],
  'contact.channels.EMAIL': ['Asking to talk' + NOT_YET, 'Choice: email'],
  'contact.consent': ['Asking to talk' + NOT_YET, 'What they agree to, above the Send button'],
  'contact.consentText': ['Asking to talk' + NOT_YET, 'Extra line when they choose text messages'],
  'contact.button': ['Asking to talk' + NOT_YET, 'Send button'],
  'contact.sentHeadingWrite': ['Asking to talk' + NOT_YET, 'After sending: heading when someone will write'],
  'contact.sentHeadingCall': ['Asking to talk' + NOT_YET, 'After sending: heading when someone will call'],
  'contact.sent': ['Asking to talk' + NOT_YET, 'After sending: text under the heading'],
  'contact.noReply': ['Asking to talk' + NOT_YET, 'After sending: what to do if nobody replies'],
  'contact.keep': ['Asking to talk' + NOT_YET, 'After sending: how long we keep their details'],
  'contact.deleteButton': ['Asking to talk' + NOT_YET, 'Button to delete their details'],
  'contact.deleted': ['Asking to talk' + NOT_YET, 'Shown after they delete their details'],
  'contact.bookHost': ['Asking to talk' + NOT_YET, 'Booking a call: who the call is with'],
  'contact.bookHostNamed': ['Asking to talk' + NOT_YET, 'Booking a call: who the call is with, when the link names a person'],
  'contact.bookEmails': ['Asking to talk' + NOT_YET, 'Booking a call: the emails they’ll get'],
  'contact.failed': ['Asking to talk' + NOT_YET, 'Shown when sending doesn’t work'],
  'contact.adultTick': ['Asking to talk' + NOT_YET, 'Tick box: they’re 18 or older'],
  'contact.underAge': ['Asking to talk' + NOT_YET, 'Line for anyone under 18, pointing to the assessment for ages 16 to 24'],
  'contact.teen.button': ['Asking to talk' + NOT_YET, '16 or 17: button to talk with us together with a parent'],
  'contact.teen.intro': ['Asking to talk' + NOT_YET, '16 or 17: intro'],
  'contact.teen.parentNameLabel': ['Asking to talk' + NOT_YET, '16 or 17: label over the box for the parent’s name'],
  'contact.teen.howLabel': ['Asking to talk' + NOT_YET, '16 or 17: question, how to reach the parent'],
  'contact.teen.consent': ['Asking to talk' + NOT_YET, '16 or 17: what they agree to'],
  'contact.teen.sentHeading': ['Asking to talk' + NOT_YET, '16 or 17: heading after sending'],
  'contact.teen.sent': ['Asking to talk' + NOT_YET, '16 or 17: text after sending'],
  'contact.teen.keep': ['Asking to talk' + NOT_YET, '16 or 17: how long we keep the details'],
  'messages.firstFromCoach': ['Messages people send' + NOT_YET, 'First message, when a coach writes'],
  'messages.firstFromTeam': ['Messages people send' + NOT_YET, 'First message, when someone on our team writes'],
  'messages.toParent': ['Messages people send' + NOT_YET, 'First message to a parent (16 or 17)'],
  'messages.bookingLink': ['Messages people send' + NOT_YET, 'Message with the link to book a call'],
  'messages.checkIn': ['Messages people send' + NOT_YET, 'Check-in message about their step'],
  'ui.back': ['Buttons and small words', 'Back button'],
  'ui.progress': ['Buttons and small words', 'Progress line above each question (“3 of 10”: the question they’re on, and how many there are)'],
  'ui.seePage': ['Buttons and small words', 'Button on the typed last question that opens their results page'],
  'ui.skip': ['Buttons and small words', 'Button to skip the typed last question'],
  'ui.ownContinue': ['Buttons and small words', 'Button after they write their own words'],
  'ui.copy': ['Buttons and small words', 'Button to copy this week’s step'],
  'ui.copied': ['Buttons and small words', 'Shown after copying'],
  'ui.copyFailed': ['Buttons and small words', 'Shown when copying doesn’t work'],
  'ui.startOver': ['Buttons and small words', 'Start over button'],
  'ui.doubtHeading': ['Buttons and small words', 'Heading over the doubt they picked (results page)'],
  'ui.coachLabel': ['Buttons and small words', 'Under a coach’s name on their link'],
  'ui.ambassadorLabel': ['Buttons and small words', 'Under an ambassador’s name on their link'],
  'ui.notConnected': ['Buttons and small words', 'Shown for parts that aren’t switched on yet'],
  'ui.photoAlt': ['Buttons and small words', 'Description of the photo of the person on the link, for people who can’t see it'],
}

/** Labels for an answer's texts, by question type. `who` is "Answer 2 (low)". */
function answerLabel(type: string, key: string, sub: string | null, who: string): string | null {
  if (key === 'text') return who
  if (type === 'theme') return ({
    scene: `${who}: the scene on the results page when they pick it`,
    label: `${who}: short form used in the team’s card and messages${NOT_YET}`,
    ask: `${who}: what the first message asks about (fills {ask})${NOT_YET}`,
  } as Record<string, string>)[key] ?? null
  if (type === 'scored') return ({
    proof: `${who}: line in the list of what they already have going for them, when they pick it (can be empty)`,
    next: `${who}: the advice on what to work on next, when it’s their lowest answer for this strength`,
    step: `${who}: “One thing to try this week”, when it’s their lowest answer for this strength`,
  } as Record<string, string>)[key] ?? null
  if (type === 'block') {
    if (key === 'line') return `${who}: added to the closing line on the results page when they pick it (can be empty)`
    if (key === 'doubt' && sub === 'quote') return `${who}: the doubt in their own words (fills {quote} in the heading over our reply on the results page)`
    if (key === 'doubt' && sub === 'reply') return `${who}: our reply to that doubt, on the results page under it (needed whenever there is a doubt)`
  }
  if (type === 'about' && key === 'started') return `${who}: first line in the list of what they already have going for them, when they pick it (can be empty)`
  return null
}

function placeOf(c: InterestContent, path: Path): { section: string; label: string; auto: boolean } {
  const [top, a, b, cc] = path
  const pat = pattern(path)
  const auto = { section: 'Other', label: path.join(' · '), auto: true }
  if (LABELS[pat]) return { section: LABELS[pat][0], label: LABELS[pat][1], auto: false }
  if (top === 'questions') {
    const q = c.questions[a as number]
    const section = `Question ${(a as number) + 1}: ${q.text.slice(0, 60)}${q.text.length > 60 ? '…' : ''}`
    if (b === 'text') return { section, label: 'Question', auto: false }
    if (b === 'hint') return { section, label: 'Hint under the question', auto: false }
    if (b === 'label') return { section, label: 'Heading over their answer on the results page', auto: false }
    if (b !== 'answers') return { ...auto, section }
    const ans = q.answers![cc as number]
    const who = `Answer ${(cc as number) + 1}${q.type === 'scored' ? ` (${levelName(ans.points).toLowerCase()})` : ''}`
    const l = answerLabel(q.type, String(path[4]), path.length > 5 ? String(path[5]) : null, who)
    return l ? { section, label: l, auto: false } : { ...auto, section }
  }
  if (top === 'levels') return { section: 'Strengths and levels', label: `Level ${(a as number) + 1} name (beside each strength on the results page)`, auto: false }
  if (top === 'strengths') {
    const st = c.strengths[a as number]
    const n = st.name || st.id
    const l = ({
      name: `${n}: name (results page, under “Where you are today”)`,
      headline: `${n}: big headline on the results page when it’s their strength`,
      close: `${n}: closing line under the scene when it’s their strength`,
      'high.next': `${n}: the advice on what to work on next, for someone already strong here`,
      'high.step': `${n}: “One thing to try this week”, for someone already strong here`,
    } as Record<string, string>)[path.slice(2).join('.')]
    return l ? { section: 'Strengths and levels', label: l, auto: false } : auto
  }
  if (top === 'invite' && a === 'week') return { section: 'Invitation', label: `What a week looks like, line ${(b as number) + 1}`, auto: false }
  if (top === 'invite' && a === 'takes' && b === 'items') return { section: 'Invitation', label: `What it takes, line ${(cc as number) + 1}`, auto: false }
  return auto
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
    if (typeof v === 'string') {
      if (placeKind(c, path) !== 'field') return
      const pat = pattern(path)
      let required = !(typeof key === 'string' && OPTIONAL.has(key))
      // next / step: needed on low and medium answers only (a high answer uses the strength's own lines).
      if (path[0] === 'questions' && path[2] === 'answers' && (key === 'next' || key === 'step')) {
        const ans = c.questions[path[1] as number].answers![path[3] as number]
        required = (ans.points ?? 3) < 3
      }
      const { section, label } = placeOf(c, path)
      out.push({ path, id: `f-${path.join('-')}`, section, label, value: v, max: limitFor(pat), required, words: Array.from(WORDS[pat] ?? []) })
    } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, [...path, i]))
    else if (v && typeof v === 'object') for (const [k, x] of ordered(c, v, path)) walk(x, [...path, k])
  }
  walk(c, [])
  return out
}

/** Fields that have no plain label yet (the code path is shown instead). Must stay empty: see editor.test.ts. */
export function unlabelledFields(c: InterestContent): string[] {
  return textFields(c).filter((f) => placeOf(c, f.path).auto).map((f) => f.id)
}

/** Words that are shown but can't be edited, with why: the age choices. */
export function fixedTexts(c: InterestContent): { questionIndex: number; label: string; value: string; why: string }[] {
  const out: { questionIndex: number; label: string; value: string; why: string }[] = []
  c.questions.forEach((q, qi) => q.answers?.forEach((a, ai) => { if (placeKind(c, ['questions', qi, 'answers', ai, 'text']) === 'fixed') out.push({ questionIndex: qi, label: `Answer ${ai + 1}`, value: a.text, why: FIXED_WHY }) }))
  return out
}

/** What's wrong with one field, or null. */
export function fieldProblem(f: TextField): string | null {
  if (f.required && isBlank(f.value)) return 'This can’t be empty.'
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
    .filter((t) => !/is empty|has no text|has an empty text|needs a scene and a label|needs a next line and a step|needs both the doubt and our reply/.test(t))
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
  if (placeKind(c, path) !== 'field') return c
  const copy = structuredClone(c) as unknown as Record<string | number, unknown>
  let at: Record<string | number, unknown> = copy
  for (const p of path.slice(0, -1)) {
    const next = at[p]
    if (!next || typeof next !== 'object') return c
    at = next as Record<string | number, unknown>
  }
  if (typeof at[key] !== 'string') return c
  at[key] = value
  // Question 1 is the title: one box writes both.
  const out = copy as unknown as InterestContent
  const ti = themeIndex(out)
  if (path.length === 1 && key === 'title' && ti >= 0) out.questions[ti].text = value
  return out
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
  const nextTitle = next && typeof next === 'object' ? (next as { title?: unknown }).title : undefined
  const walk = (a: unknown, b: unknown, path: Path): string | null => {
    const key = path[path.length - 1]
    if (typeof a === 'string') {
      if (typeof b !== 'string') return bad
      if (a !== b) {
        const kind = placeKind(base, path)
        if (kind === 'fixed') return 'The age choices can’t change: the under-18 rules depend on them. Please reload.'
        if (kind === 'follows' && b !== nextTitle) return bad
        if (kind === 'code') return bad
      }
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
  // Question 1 must stay the same as the title (when it was before).
  const ti = themeIndex(base)
  if (ti >= 0 && base.questions[ti].text === base.title && (next as InterestContent).questions[ti].text !== (next as InterestContent).title) return bad
  for (const q of (next as InterestContent).questions) {
    if (q.type === 'scored' && q.answers!.map((a) => a.points).sort().join() !== '1,2,3') return 'Each scored question needs one low, one medium and one high answer.'
    if (q.type !== 'scored' && q.answers?.some((a, i) => a.points !== base.questions.find((x) => x.id === q.id)!.answers![i].points)) return bad
  }
  return null
}
