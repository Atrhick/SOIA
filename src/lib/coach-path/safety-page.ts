/**
 * "What a coach may never do, and who to tell" (Release 3, text drafted by QA 2026-12-27, not yet approved by Pervis).
 * Stored as an unpublished draft in FeatureConfig COACH_PATH settings.safetyPage; an admin edits it at
 * /admin/coach-path/safety and publishes it. It can't be published until the safety contact AND the backup each
 * have a name and phone number. Until it is published, ambassadors and parents see no link and /safety is a 404.
 *
 * The text is plain lines: "# " title, "## " section, "- " bullet, "1. " numbered, anything else a paragraph.
 * {safety contact}, {safety phone}, {backup contact}, {backup phone} are filled from the four fields.
 * Pure (no database), so it is used by the pages, the editor preview and the tests.
 */

export type SafetyPage = {
  text: string
  contactName: string
  contactPhone: string
  backupName: string
  backupPhone: string
  publishedAt: string | null
  publishedById: string | null
  updatedAt: string | null
}

export const SAFETY_TOKENS = {
  contactName: '{safety contact}',
  contactPhone: '{safety phone}',
  backupName: '{backup contact}',
  backupPhone: '{backup phone}',
} as const

export const DEFAULT_SAFETY_TEXT = `# What a coach may never do, and who to tell

Every coach agrees to the same rules. They're here so you know them too, whether you're an ambassador or a parent.
If a coach breaks one, it's not your fault, and you won't be in trouble for telling us.

## A coach may never
- **Be alone with you.** Another approved adult is always there, in the room or on the call. If you're under 18, the other adult on a call can be your parent.
- **Give you a ride alone.** If your ride falls through, they'll call home and wait with you and another adult.
- **Message you privately.** They write where other people are included. They don't use disappearing messages or personal social media.
- **Ask you to keep a secret.**
- **Date you, or say or do anything sexual.** This is true at any age, even if you're over 18.
- **Keep touching you when you don't want it.** You decide about hugs. You can always say no.
- **Give you special gifts, or lend you money.** A small treat for the whole group is fine.
- **Offer you alcohol, tobacco or drugs.**
- **Take or share your photo without a yes.** If you're under 18, a parent says yes too.
- **Hire you, sell to you or take your business idea.** A coach may offer their own program if our team has approved it and it's listed in the app. You never have to join. If you're under 18, your parent decides.
There's one exception. If you're in danger, a coach will do what it takes to help you, even if that means answering a private message.

## If something feels wrong
You don't need proof, and you don't have to be sure. Tell us, even if it seems small.
1. If you're in danger now, call 911.
2. Tell an adult you trust, like a parent, a teacher or a relative.
3. Tell our safety contact: {safety contact}, {safety phone}. If you can't reach them, or it's about them, call {backup contact}, {backup phone}.
Don't worry about finding the right words. You can say, "Something happened with a coach, and I want to tell someone."

## What happens when you tell us
- We'll listen, and we'll take it seriously.
- While we look into it, we pause the coach's meetings and messages with you in the app. If they contact you any other way, tell us.
- We'll only share your name with people who need it to keep you safe. We won't give it to the coach.
- We can't promise to keep it secret. If someone may have been hurt, we'll tell the people whose job is to protect you.

## If you'd rather talk to someone outside our program
- Call or text 988 if you're thinking about suicide or feel like you can't cope. It's free, and someone is there day and night.
- Call 800-422-4453, or text GO to the same number, to talk with a Childhelp counselor about abuse. They'll help you work out what to do. They don't make a report for you.

## For parents
You can ask to join any call or meeting. You can also ask your child's coach who the second adult is. If you think a child is being abused, call 911 if it's urgent, or your state's child abuse reporting line. You don't need to ask us first. Please tell us as well, so we can keep other young people safe.
`

export const SAFETY_TEXT_MAX = 12_000
export const SAFETY_NAME_MAX = 80
export const SAFETY_PHONE_MAX = 30

export function emptySafetyPage(): SafetyPage {
  return { text: DEFAULT_SAFETY_TEXT, contactName: '', contactPhone: '', backupName: '', backupPhone: '', publishedAt: null, publishedById: null, updatedAt: null }
}

/** Whatever is stored, read safely (anything missing or the wrong type takes the default). */
export function readSafetyPage(raw: unknown): SafetyPage {
  const d = emptySafetyPage()
  if (!raw || typeof raw !== 'object') return d
  const r = raw as Record<string, unknown>
  const s = (k: keyof SafetyPage, fallback: string) => (typeof r[k] === 'string' ? (r[k] as string) : fallback)
  const n = (k: keyof SafetyPage) => (typeof r[k] === 'string' && r[k] ? (r[k] as string) : null)
  return {
    text: s('text', d.text) || d.text,
    contactName: s('contactName', ''),
    contactPhone: s('contactPhone', ''),
    backupName: s('backupName', ''),
    backupPhone: s('backupPhone', ''),
    publishedAt: n('publishedAt'),
    publishedById: n('publishedById'),
    updatedAt: n('updatedAt'),
  }
}

const digits = (p: string) => p.replace(/\D/g, '')
export const phoneLooksReal = (p: string) => digits(p).length >= 7 && digits(p).length <= 15 && /^[\d\s()+.-]+$/.test(p.trim())

/** Why it can't be published yet (empty = it can). Also checked on every save of a published page. */
export function publishProblems(p: Pick<SafetyPage, 'text' | 'contactName' | 'contactPhone' | 'backupName' | 'backupPhone'>): string[] {
  const out: string[] = []
  if (!p.contactName.trim()) out.push("Add the safety contact's name.")
  if (!phoneLooksReal(p.contactPhone)) out.push("Add the safety contact's phone number.")
  if (!p.backupName.trim()) out.push("Add the backup contact's name.")
  if (!phoneLooksReal(p.backupPhone)) out.push("Add the backup contact's phone number.")
  if (p.contactPhone.trim() && digits(p.contactPhone) === digits(p.backupPhone)) out.push('The backup needs a different phone number from the safety contact.')
  if (!p.text.trim().startsWith('# ')) out.push('The text needs a title line starting with "# ".')
  // The text must still show both people (QA: removing the "Tell our safety contact" line left nobody to call).
  const named: [keyof typeof SAFETY_TOKENS, string][] = [['contactName', "safety contact's name"], ['contactPhone', "safety contact's phone"], ['backupName', "backup contact's name"], ['backupPhone', "backup contact's phone"]]
  for (const [k, what] of named) if (!p.text.includes(SAFETY_TOKENS[k])) out.push(`The text no longer shows the ${what}. Put ${SAFETY_TOKENS[k]} back.`)
  const left = p.text.match(/\[[^\]\n]{1,40}\]/)
  if (left) out.push(`The text still has ${left[0]} in it. Replace it with the real words.`)
  return out
}

/** The text with the four fields filled in. An empty field shows as [name] or [phone], so a preview never hides a gap. */
export function fillSafetyText(p: Pick<SafetyPage, 'text' | 'contactName' | 'contactPhone' | 'backupName' | 'backupPhone'>): string {
  return p.text
    .split(SAFETY_TOKENS.contactName).join(p.contactName.trim() || '[name]')
    .split(SAFETY_TOKENS.contactPhone).join(p.contactPhone.trim() || '[phone]')
    .split(SAFETY_TOKENS.backupName).join(p.backupName.trim() || '[backup name]')
    .split(SAFETY_TOKENS.backupPhone).join(p.backupPhone.trim() || '[phone]')
}

export type SafetyBlock =
  | { kind: 'title' | 'heading' | 'para'; text: string }
  | { kind: 'bullets' | 'numbered'; items: string[] }

export function parseSafetyText(text: string): SafetyBlock[] {
  const out: SafetyBlock[] = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const last = out[out.length - 1]
    if (line.startsWith('## ')) out.push({ kind: 'heading', text: line.slice(3).trim() })
    else if (line.startsWith('# ')) out.push({ kind: 'title', text: line.slice(2).trim() })
    else if (/^[-*] /.test(line)) {
      if (last?.kind === 'bullets') last.items.push(line.slice(2).trim())
      else out.push({ kind: 'bullets', items: [line.slice(2).trim()] })
    } else if (/^\d+[.)] /.test(line)) {
      const item = line.replace(/^\d+[.)] /, '').trim()
      if (last?.kind === 'numbered') last.items.push(item)
      else out.push({ kind: 'numbered', items: [item] })
    } else out.push({ kind: 'para', text: line })
  }
  return out
}

/** A piece of a line: plain text, or a phone number (tap to call; sms when it also takes texts); bold from **...**. */
export type SafetySegment = { text: string; tel?: string; sms?: string; bold?: boolean }

/** **bold** (rendered as text, never HTML) then phone numbers, in one pass over a line. Unpaired ** stays as typed. */
export function inlineSegments(line: string, extraPhones: string[] = []): SafetySegment[] {
  const out: SafetySegment[] = []
  line.split(/(\*\*[^*\n]+?\*\*)/).forEach((part) => {
    if (!part) return
    const isBold = /^\*\*[^*\n]+?\*\*$/.test(part)
    for (const seg of phoneSegments(isBold ? part.slice(2, -2) : part, extraPhones)) out.push(isBold ? { ...seg, bold: true } : seg)
  })
  return out
}

/** Text labels for the numbers that take texts (button after the line). */
export const TEXT_LABELS: Record<string, string> = { 'sms:988': 'Text 988', 'sms:8004224453': 'Text GO to Childhelp' }

/** The "Need to tell someone now?" card under the title, built from the four fields only (never the editable text). */
export function quickCallButtons(p: Pick<SafetyPage, 'contactName' | 'contactPhone' | 'backupName' | 'backupPhone'>): { label: string; number: string; tel: string | null }[] {
  const tel = (n: string) => (phoneLooksReal(n) ? `tel:${n.trim().startsWith('+') ? '+' : ''}${digits(n)}` : null)
  return [
    { label: 'In danger? Call 911', number: '911', tel: 'tel:911' },
    { label: `Call ${p.contactName.trim() || '[name]'}, our safety contact`, number: p.contactPhone.trim() || '[phone]', tel: tel(p.contactPhone) },
    { label: `Call ${p.backupName.trim() || '[backup name]'}, our backup`, number: p.backupPhone.trim() || '[phone]', tel: tel(p.backupPhone) },
  ]
}

/** Numbers that also take texts: 988 (Suicide and Crisis Lifeline) and Childhelp (text GO). */
const TEXT_LINES: Record<string, string> = { '988': 'sms:988', '8004224453': 'sms:8004224453' }

/**
 * Splits a line into text and phone links: 911, 988, 800-422-4453 and the two contact numbers as entered.
 * Never links part of a longer number (988 inside 19880 stays text).
 */
export function phoneSegments(line: string, extraPhones: string[] = []): SafetySegment[] {
  const known = ['800-422-4453', '911', '988', ...extraPhones.map((p) => p.trim()).filter(phoneLooksReal)]
  const sorted = Array.from(new Set(known)).sort((a, b) => b.length - a.length)
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`(?<![\\d-])(${sorted.map(esc).join('|')})(?![\\d-])`, 'g')
  const out: SafetySegment[] = []
  let at = 0
  for (const m of Array.from(line.matchAll(re))) {
    const i = m.index ?? 0
    if (i > at) out.push({ text: line.slice(at, i) })
    const d = digits(m[0])
    out.push({ text: m[0], tel: `tel:${m[0].trim().startsWith('+') ? '+' : ''}${d}`, ...(TEXT_LINES[d] ? { sms: TEXT_LINES[d] } : {}) })
    at = i + m[0].length
  }
  if (at < line.length) out.push({ text: line.slice(at) })
  return out
}
