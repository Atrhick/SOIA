/**
 * Choosing reading voices from the ones on the listener's device (Web Speech API). No AI, no keys:
 * the browser and operating system supply the voices. Pure functions over plain voice-like objects,
 * so they can be unit tested without a browser.
 */

export interface VoiceLike {
  voiceURI: string
  name: string
  lang: string
  /** false = an online voice: the text is sent to the browser maker to be spoken. */
  localService: boolean
  default: boolean
}

export type CastKind = 'young woman' | 'young man' | 'woman' | 'man'
export const CAST_KINDS: CastKind[] = ['young woman', 'young man', 'woman', 'man']

export interface CastMember {
  name: string
  kind: CastKind
}

/** How one person sounds: a voice (null = the narrator's) plus small pitch and speed changes. */
export interface VoiceProfile {
  voiceURI: string | null
  pitch: number
  rate: number
}

export type Gender = 'female' | 'male' | 'unknown'

// ---------------------------------------------------------------------------------------------
// Names and accents
// ---------------------------------------------------------------------------------------------

const ACCENTS: Record<string, string> = {
  US: 'American',
  GB: 'British',
  UK: 'British',
  AU: 'Australian',
  CA: 'Canadian',
  IE: 'Irish',
  IN: 'Indian',
  NZ: 'New Zealand',
  ZA: 'South African',
  SG: 'Singaporean',
  NG: 'Nigerian',
  KE: 'Kenyan',
  GH: 'Ghanaian',
  PH: 'Filipino',
  HK: 'Hong Kong',
  JM: 'Jamaican',
  TZ: 'Tanzanian',
}

export const isEnglish = (v: Pick<VoiceLike, 'lang'>) => /^en([-_]|$)/i.test(v.lang.trim())

/** "en-GB" -> "British"; Apple's Scottish voice ("en-GB-u-sd-gbsct", or named Fiona) -> "Scottish". */
export function accentOf(v: Pick<VoiceLike, 'lang' | 'name'>): string {
  const lang = v.lang.replace(/_/g, '-')
  if (/gbsct|scotland/i.test(lang) || /\bscottish\b/i.test(v.name)) return 'Scottish'
  const region = lang.split('-')[1]?.toUpperCase()
  if (region && ACCENTS[region]) return ACCENTS[region]
  // Some engines put the region only in the name: "Microsoft Libby Online (Natural) - English (United Kingdom)".
  const inName = v.name.match(/English \(([^)]+)\)/i)?.[1]?.toLowerCase()
  if (inName) {
    if (inName.includes('united states') || inName === 'us') return 'American'
    if (inName.includes('united kingdom') || inName === 'uk' || inName.includes('great britain')) return 'British'
    for (const [code, label] of Object.entries(ACCENTS)) if (inName.includes(label.toLowerCase())) return ACCENTS[code]
  }
  return 'Other English'
}

/** Order the accent groups are listed in. */
export const ACCENT_ORDER = [
  'American', 'British', 'Canadian', 'Australian', 'Irish', 'Scottish', 'New Zealand', 'South African', 'Nigerian',
  'Kenyan', 'Ghanaian', 'Jamaican', 'Indian', 'Singaporean', 'Filipino', 'Hong Kong', 'Tanzanian', 'Other English',
]

/** A short, plain name: "Microsoft Aria Online (Natural) - English (United States)" -> "Aria". */
export function plainVoiceName(v: Pick<VoiceLike, 'name'>): string {
  let n = v.name.trim()
  const google = n.match(/^Google\s+(.*)$/i)
  if (google) {
    const g = genderFromName(n)
    return g === 'female' ? 'Google, woman' : g === 'male' ? 'Google, man' : 'Google'
  }
  n = n
    .replace(/^(Microsoft|Apple|Android|Samsung)\s+/i, '')
    .replace(/\s*-\s*English.*$/i, '')
    .replace(/\s*\((?:English\b|en[-_])[^)]*\)\s*$/i, '')
    .replace(/\s+Online\b/i, '')
    .replace(/\s*\((Natural|Neural)\)/i, '')
    .replace(/\s+Desktop\b/i, '')
    .trim()
  const quality = n.match(/\((Enhanced|Premium)\)$/i)
  if (quality) n = `${n.replace(/\s*\((Enhanced|Premium)\)$/i, '')}, ${quality[1].toLowerCase()}`
  // Android engine names like "en-us-x-sfg-local" or "English United States": say something plain.
  if (/^[a-z]{2}-[a-z]{2}-x-/i.test(n) || /^english\b/i.test(n) || !n) return 'Device voice'
  return n
}

// ---------------------------------------------------------------------------------------------
// Voices that would sound silly in a lesson (Apple's novelty voices), or robotic
// ---------------------------------------------------------------------------------------------

const NOVELTY = new Set(
  [
    'albert', 'bad news', 'bahh', 'bells', 'boing', 'bubbles', 'cellos', 'good news', 'jester', 'organ', 'superstar',
    'trinoids', 'whisper', 'wobble', 'zarvox', 'deranged', 'hysterical', 'pipe organ', 'princess', 'junior', 'ralph',
    'kathy', 'fred',
  ].map((s) => s.toLowerCase())
)
/** Apple's Eloquence voices: fine for a quick try, but flat; never given to a character. */
const ELOQUENCE = new Set(['eddy', 'flo', 'grandma', 'grandpa', 'reed', 'rocko', 'sandy', 'shelley'])

const firstWord = (v: Pick<VoiceLike, 'name'>) => plainVoiceName(v).split(/[\s,(]/)[0].toLowerCase()

export const isNovelty = (v: Pick<VoiceLike, 'name'>) => NOVELTY.has(plainVoiceName(v).toLowerCase()) || NOVELTY.has(firstWord(v))
export const isEloquence = (v: Pick<VoiceLike, 'name'>) => ELOQUENCE.has(firstWord(v))

// ---------------------------------------------------------------------------------------------
// Voice gender, guessed from well-known names (the Web Speech API doesn't say)
// ---------------------------------------------------------------------------------------------

const FEMALE = new Set(
  [
    'samantha', 'karen', 'moira', 'tessa', 'fiona', 'victoria', 'allison', 'ava', 'susan', 'zoe', 'serena', 'kate',
    'veena', 'catherine', 'nicky', 'zira', 'aria', 'jenny', 'hazel', 'libby', 'sonia', 'natasha', 'clara', 'emily',
    'michelle', 'ana', 'heera', 'neerja', 'leah', 'linda', 'heather', 'sara', 'maisie', 'mia', 'isla', 'emma', 'molly',
    'sally', 'shelley', 'sandy', 'flo', 'grandma', 'ashley', 'amber', 'cora', 'elizabeth', 'jane', 'nancy', 'monica',
    'ezinne', 'abeo', 'asilia', 'imani', 'luna', 'yan', 'rosa', 'emily', 'joanna', 'salli', 'kimberly', 'ivy', 'kendra',
    'aoife', 'jessa', 'ada', 'abbi', 'bella', 'hollie', 'maisie', 'olivia', 'amy', 'lily', 'nicole', 'raveena', 'aditi', 'kajal', 'female', 'woman',
  ]
)
const MALE = new Set(
  [
    'daniel', 'alex', 'fred', 'oliver', 'rishi', 'tom', 'aaron', 'arthur', 'gordon', 'lee', 'evan', 'nathan', 'david',
    'mark', 'george', 'ryan', 'guy', 'christopher', 'eric', 'roger', 'steffan', 'brian', 'andrew', 'william', 'liam',
    'thomas', 'connor', 'mitchell', 'prabhat', 'ravi', 'rocko', 'reed', 'eddy', 'grandpa', 'ralph', 'james', 'jacob',
    'tony', 'davis', 'jason', 'brandon', 'christian', 'kai', 'noah', 'elliot', 'alfie', 'ethan', 'oscar',
    'chilemba', 'wayne', 'luke', 'darren', 'duncan', 'neil', 'conor', 'kevin', 'justin', 'joey', 'matthew', 'russell',
    'male', 'man',
  ]
)

export function genderFromName(name: string): Gender {
  const words = name
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !['microsoft', 'google', 'apple', 'online', 'natural', 'english', 'united', 'states', 'kingdom', 'uk', 'us', 'enhanced', 'premium', 'desktop'].includes(w))
  for (const w of words) {
    if (FEMALE.has(w)) return 'female'
    if (MALE.has(w)) return 'male'
  }
  return 'unknown'
}

export const kindGender = (k: CastKind): Gender => (k === 'young woman' || k === 'woman' ? 'female' : 'male')

// ---------------------------------------------------------------------------------------------
// Ranking and the default narrator
// ---------------------------------------------------------------------------------------------

/** Higher is better: on-device first, then natural/enhanced quality, the listener's own accent, the device default. */
export function voiceScore(v: VoiceLike, userLang = 'en-US'): number {
  let s = 0
  if (v.localService) s += 100
  if (/natural|neural|enhanced|premium/i.test(v.name)) s += 20
  const region = (l: string) => l.replace(/_/g, '-').split('-')[1]?.toUpperCase()
  if (region(v.lang) && region(v.lang) === region(userLang)) s += 12
  else if (/^en-(US|GB)/i.test(v.lang.replace(/_/g, '-'))) s += 6
  if (v.default) s += 4
  if (isEloquence(v)) s -= 30
  if (genderFromName(v.name) !== 'unknown') s += 2
  return s
}

/** English voices worth offering, best first. Novelty voices are left out. */
export function usableVoices(all: VoiceLike[], userLang = 'en-US'): VoiceLike[] {
  const seen = new Set<string>()
  return all
    .filter((v) => isEnglish(v) && !isNovelty(v))
    .filter((v) => (seen.has(v.voiceURI) ? false : (seen.add(v.voiceURI), true)))
    .sort((a, b) => voiceScore(b, userLang) - voiceScore(a, userLang) || a.name.localeCompare(b.name))
}

/**
 * The narrator: the listener's saved choice if this device still has it, otherwise the best on-device
 * English voice. Online voices are never chosen for them (null = ask the listener to pick one).
 */
export function pickNarrator(all: VoiceLike[], savedURI: string | null | undefined, userLang = 'en-US'): VoiceLike | null {
  const voices = usableVoices(all, userLang)
  if (savedURI) {
    const saved = voices.find((v) => v.voiceURI === savedURI)
    if (saved) return saved
  }
  return voices.find((v) => v.localService) ?? null
}

export interface VoiceGroup {
  accent: string
  voices: VoiceLike[]
}

/** Voices grouped by accent, for the picker. */
export function groupByAccent(all: VoiceLike[], userLang = 'en-US'): VoiceGroup[] {
  const groups = new Map<string, VoiceLike[]>()
  for (const v of usableVoices(all, userLang)) {
    const a = accentOf(v)
    groups.set(a, [...(groups.get(a) ?? []), v])
  }
  const mine = accentOf({ lang: userLang, name: '' })
  return Array.from(groups, ([accent, voices]) => ({ accent, voices })).sort((a, b) => {
    if (a.accent === mine) return -1
    if (b.accent === mine) return 1
    return ACCENT_ORDER.indexOf(a.accent) - ACCENT_ORDER.indexOf(b.accent)
  })
}

// ---------------------------------------------------------------------------------------------
// People in the stories
// ---------------------------------------------------------------------------------------------

/**
 * Small changes used when people must share a voice. Kept close to 1 on purpose: a big pitch shift
 * on the wrong voice sounds like a cartoon.
 */
const VARIANTS: { pitch: number; rate: number }[] = [
  { pitch: 1.1, rate: 1.03 },
  { pitch: 0.9, rate: 0.97 },
  { pitch: 1.15, rate: 1.0 },
  { pitch: 0.88, rate: 1.04 },
  { pitch: 1.05, rate: 0.95 },
  { pitch: 0.94, rate: 1.06 },
  { pitch: 1.12, rate: 0.96 },
  { pitch: 0.92, rate: 1.0 },
]

/** A touch younger-sounding for the young cast, a touch lower for adults, when the voice is their own. */
const ownVoiceTone = (k: CastKind) => (k.startsWith('young') ? { pitch: 1.04, rate: 1.02 } : { pitch: 0.97, rate: 0.98 })

/**
 * Gives each person in the cast a voice. Same input = same answer, so a person sounds the same in
 * every lesson. Everyone sounds different from the narrator and from each other: their own voice
 * where the device has enough (matching woman/man where the name tells us), otherwise a shared voice
 * with a small pitch and speed change.
 */
export function assignCastVoices(all: VoiceLike[], narrator: VoiceLike | null, cast: CastMember[], userLang = 'en-US'): Record<string, VoiceProfile> {
  const out: Record<string, VoiceProfile> = {}
  // Characters only get on-device voices: online ones may lag between lines, and never by surprise.
  const pool = usableVoices(all, userLang).filter((v) => v.localService && !isEloquence(v) && v.voiceURI !== narrator?.voiceURI)
  const used = new Set<string>()
  const taken = new Set<string>(narrator ? [`${narrator.voiceURI}|1|1`] : ['null|1|1'])
  let variant = 0

  for (const person of cast) {
    const want = kindGender(person.kind)
    const fresh =
      pool.find((v) => !used.has(v.voiceURI) && genderFromName(v.name) === want) ??
      pool.find((v) => !used.has(v.voiceURI) && genderFromName(v.name) === 'unknown')
    if (fresh) {
      used.add(fresh.voiceURI)
      const tone = ownVoiceTone(person.kind)
      out[person.name] = { voiceURI: fresh.voiceURI, ...tone }
      taken.add(`${fresh.voiceURI}|${tone.pitch}|${tone.rate}`)
      continue
    }
    // Share a voice: prefer one of the right gender (already used, or the narrator's), then any.
    const sameGender = pool.filter((v) => genderFromName(v.name) === want)
    const narratorFits = narrator && genderFromName(narrator.name) !== (want === 'female' ? 'male' : 'female')
    const bases: (string | null)[] = [
      ...sameGender.map((v) => v.voiceURI),
      ...(narratorFits ? [narrator!.voiceURI] : []),
      ...pool.map((v) => v.voiceURI),
      narrator?.voiceURI ?? null,
    ]
    let chosen: VoiceProfile | null = null
    for (let tries = 0; tries < VARIANTS.length * Math.max(1, bases.length) && !chosen; tries++) {
      const base = bases[tries % bases.length] ?? null
      const v = VARIANTS[(variant + Math.floor(tries / bases.length)) % VARIANTS.length]
      // Women's lines a little higher and men's a little lower than the shared voice.
      const pitch = want === 'female' ? Math.max(v.pitch, 1.05) : Math.min(v.pitch, 0.95)
      const id = `${base}|${pitch}|${v.rate}`
      if (!taken.has(id)) {
        taken.add(id)
        chosen = { voiceURI: base === narrator?.voiceURI ? null : base, pitch, rate: v.rate }
      }
    }
    variant++
    out[person.name] = chosen ?? { voiceURI: null, pitch: want === 'female' ? 1.1 : 0.9, rate: 1 }
  }
  return out
}

/** Read "## Voices" lines: "- Owen: young man". Unknown kinds are reported, not guessed. */
export function parseCastLines(lines: string[]): { cast: CastMember[]; problems: string[] } {
  const cast: CastMember[] = []
  const problems: string[] = []
  for (const raw of lines) {
    const line = raw.replace(/^\s*[-*+]\s+/, '').trim()
    if (!line) continue
    const m = line.match(/^([^:]{1,40}):\s*(.+)$/)
    if (!m) {
      problems.push(`"${line.slice(0, 60)}" should look like "- Owen: young man".`)
      continue
    }
    const name = m[1].trim()
    const kind = m[2].trim().toLowerCase().replace(/\.$/, '') as CastKind
    if (!CAST_KINDS.includes(kind)) {
      problems.push(`${name}: "${m[2].trim()}" is not one of: ${CAST_KINDS.join(', ')}.`)
      continue
    }
    if (cast.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
      problems.push(`${name} is listed twice under Voices.`)
      continue
    }
    cast.push({ name, kind })
  }
  return { cast, problems }
}

/** Reads a stored cast list safely (bad data gives []). */
export function readCast(raw: unknown): CastMember[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((c) => {
    if (!c || typeof c !== 'object') return []
    const { name, kind } = c as { name?: unknown; kind?: unknown }
    return typeof name === 'string' && name.trim() && typeof kind === 'string' && CAST_KINDS.includes(kind as CastKind)
      ? [{ name: name.trim(), kind: kind as CastKind }]
      : []
  })
}

/** What "Hear it" says. */
export const SAMPLE_TEXT = "Hi. I'll read your lessons to you in this voice."
