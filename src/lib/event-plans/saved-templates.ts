/**
 * Event plans, Phase 3: "Save as template" (SPEC.md P3-9). Pure: no Prisma, no session.
 *
 * buildTemplateFromPlan turns a finished plan into SavedTemplateData. Nothing personal survives: every text is
 * put through stripContactText (emails, phones, links) and then scrubNames (every plan person's, guest's and
 * contact's name becomes "[name]"). No user ids, contacts, guests, channel ids, files, decisions, comments or
 * dates are copied (only offsets from the event day), and no amounts unless "Keep planned amounts" is ticked.
 *
 * The other half (templateToSetup, savedToPlanTemplate, planRowsFromSaved) turns a saved template back into
 * what the set-up picker shows and what createPlanRecords creates.
 */

import { z } from 'zod'
import { stripContactText } from './safeguarding'
import { dueFromOffset, offsetFromDue } from './dates'
import { builtInTexts, isPlainWord, isStopWord } from './saved-templates-words'
import type {
  DebriefGoalRow, DebriefLessonKindValue, PlanKindValue, SavedTemplateData, SavedTemplateOption, SavedTemplateReport, TemplateMilestone,
  TemplateTask, TemplateTeam,
} from './types'

export const NAME_MARK = '[name]'
export const TEMPLATE_NAME_MAX = 120

// Caps, so what buildTemplateFromPlan makes always passes SavedTemplateDataSchema.
const CAP = { name: 200, title: 300, text: 5000, note: 2000, place: 200, key: 40, audience: 40 } as const
const LIMIT = { teams: 20, tasks: 600, milestones: 100, ros: 500, whatIfs: 100, budget: 300, goals: 20, lessons: 100 } as const

// ---------------------------------------------------------------------------
// Scrubbing
// ---------------------------------------------------------------------------

/** A person whose name (and contact details) must not survive into a template. */
export type ScrubPerson = {
  name: string | null | undefined
  email?: string | null
  phone?: string | null
  /** Under 18: their first name is scrubbed even when it is an ordinary word ("Will"). See makeScrubber. */
  minor?: boolean
}

// Built with the constructor: the 'u' flag isn't allowed in regex literals at this TypeScript target.
const EDGE_PUNCT_RE = new RegExp('^[^\\p{L}\\p{N}]+|[^\\p{L}\\p{N}]+$', 'gu')
const NON_WORD_RE = new RegExp('[^\\p{L}\\p{N}]+', 'gu')

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Shortest single name part scrubbed on its own. */
const MIN_PART = 3

/**
 * The full names, then the single name parts, longest first, as regex sources.
 * A full name is always scrubbed (its words may be split by spaces or a dot: "Dr. Kwame Mensah").
 * A single part only when it is 3+ letters and not an ordinary word (isPlainWord), so "Parent of Harper"
 * scrubs "Harper" but never "parent" or "of", and "May Ellis" never touches "may".
 *
 * Under-18s (QA N6): the first name is ALWAYS scrubbed (2+ letters), and so is every other part of 3+ letters
 * that isn't a stop word, even when it is an ordinary word ("Will", "Hope", "Lock"). Those ordinary words come
 * back separately in `minorPlain`, because makeScrubber must keep them out of the built-in templates' exact texts.
 */
function nameSources(people: ScrubPerson[]): { names: string[]; minorPlain: string[] } {
  const full = new Set<string>()
  const parts = new Set<string>()
  const minorPlain = new Set<string>()
  for (const p of people) {
    const clean = (p.name ?? '').replace(/\s+/g, ' ').trim()
    if (!clean) continue
    const words = clean.split(' ').map((w) => w.replace(EDGE_PUNCT_RE, '')).filter((w) => w.length >= 2)
    if (words.length > 1) full.add(words.join(' ').toLowerCase())
    words.forEach((w, i) => {
      const long = Array.from(w).length >= MIN_PART
      if (long && !isPlainWord(w)) parts.add(w.toLowerCase())
      else if (p.minor && (i === 0 || (long && !isStopWord(w)))) minorPlain.add(w.toLowerCase())
    })
  }
  const toSource = (s: string) => s.split(' ').map(escapeRe).join('\\.?\\s+')
  const byLength = (a: string, b: string) => b.length - a.length
  return {
    names: [...Array.from(full), ...Array.from(parts)].sort(byLength).map(toSource),
    minorPlain: Array.from(minorPlain).filter((w) => !parts.has(w)).sort(byLength).map(escapeRe),
  }
}

const WORD_BEFORE = '(?<![\\p{L}\\p{N}_])'
const WORD_AFTER = '(?![\\p{L}\\p{N}_])'

let builtInRe: RegExp | null = null

/** Every exact built-in template text (case-sensitive, whole words), longest first. */
function builtInTextRe(): RegExp {
  if (!builtInRe) {
    const texts = [...builtInTexts()].sort((a, b) => b.length - a.length).map(escapeRe)
    builtInRe = new RegExp(`${WORD_BEFORE}(?:${texts.join('|')})${WORD_AFTER}`, 'gu')
  }
  return builtInRe
}

/**
 * Replace an under-18's ordinary-word name parts everywhere EXCEPT inside an exact built-in template text, so a
 * child called "Lock" never turns "Lock the run of show" (a built-in title) into "[name] the run of show", while
 * "Lock brings the float" still loses the name. Chosen over "only when capitalised and not first": that rule
 * would miss "Will brings the float" (a name at the start of a sentence) and "ask will", and leaking a child's
 * name is worse than an over-scrubbed word in a user-written line.
 */
function scrubMinorWords(text: string, re: RegExp): string {
  const keep: [number, number][] = []
  const protect = builtInTextRe()
  protect.lastIndex = 0
  for (let m = protect.exec(text); m; m = protect.exec(text)) keep.push([m.index, m.index + m[0].length])
  return text.replace(re, (word: string, offset: number) =>
    keep.some(([a, b]) => offset >= a && offset + word.length <= b) ? word : NAME_MARK
  )
}

/** Literal emails and phones, as regex sources (stripContactText catches the usual shapes; this catches the rest). */
function contactSources(people: ScrubPerson[]): string[] {
  const out = new Set<string>()
  for (const p of people) {
    const email = (p.email ?? '').trim()
    if (email.length >= 3) out.add(escapeRe(email))
    const phone = (p.phone ?? '').trim()
    if (phone.replace(/\D/g, '').length >= 5) out.add(escapeRe(phone))
  }
  return Array.from(out).sort((a, b) => b.length - a.length)
}

/** Web links (stripContactText only takes mailto/tel/WhatsApp links); a shared doc or booking link often names someone. */
const WEB_LINK_RE = /\b(?:https?:\/\/|www\.)[^\s)\]>"']+/gi

export type Scrubber = (text: string | null | undefined) => string

/**
 * One scrubber for a set of people (built once, used on every text). Order:
 * 1. their literal emails and phones, then stripContactText (emails, phones, contact links) and web links, so an address like
 *    ben.carson@example.com goes as a whole, not as "[name].[name]@example.com";
 * 2. every full name, then every name part (whole word, case-insensitive) becomes "[name]"; an under-18's
 *    ordinary-word name parts too, except inside an exact built-in template text (scrubMinorWords);
 * 3. "[name] [name]" (first and last matched apart) collapses to one "[name]".
 */
export function makeScrubber(people: ScrubPerson[]): Scrubber {
  const contacts = contactSources(people)
  const { names, minorPlain } = nameSources(people)
  const contactRe = contacts.length ? new RegExp(contacts.join('|'), 'gi') : null
  const nameRe = names.length ? new RegExp(`${WORD_BEFORE}(?:${names.join('|')})${WORD_AFTER}`, 'giu') : null
  const minorRe = minorPlain.length ? new RegExp(`${WORD_BEFORE}(?:${minorPlain.join('|')})${WORD_AFTER}`, 'giu') : null
  const twice = new RegExp(`${escapeRe(NAME_MARK)}(?:\\s+${escapeRe(NAME_MARK)})+`, 'g')
  return (text) => {
    if (!text) return ''
    let out = contactRe ? text.replace(contactRe, '(contact removed)') : text
    out = stripContactText(out).replace(WEB_LINK_RE, '(link removed)')
    if (nameRe) out = out.replace(nameRe, NAME_MARK)
    if (minorRe) out = scrubMinorWords(out, minorRe)
    return out.replace(twice, NAME_MARK)
  }
}

/** scrubNames(text, people): the one-off form of makeScrubber (SPEC P3-9). */
export function scrubNames(text: string | null | undefined, people: ScrubPerson[]): string {
  return makeScrubber(people)(text)
}

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

const kindSchema = z.enum(['CONFERENCE', 'MEETING', 'BLANK'])
const keySchema = z.string().min(1).max(CAP.key)
const offsetSchema = z.number().int().min(-1000).max(1000)

export const SavedTemplateDataSchema = z.object({
  v: z.literal(1),
  kind: kindSchema,
  teams: z
    .array(
      z.object({
        key: keySchema,
        name: z.string().min(1).max(CAP.name),
        owns: z.string().max(CAP.text).nullable(),
        doesntOwn: z.string().max(CAP.text).nullable(),
        adultsOnly: z.boolean(),
        handlesGuests: z.boolean(),
        tasks: z
          .array(
            z.object({
              title: z.string().min(1).max(CAP.title),
              offset: offsetSchema,
              description: z.string().max(CAP.text).nullable(),
              note: z.string().max(CAP.note).nullable(),
            })
          )
          .max(LIMIT.tasks),
      })
    )
    .max(LIMIT.teams),
  milestones: z
    .array(z.object({ name: z.string().min(1).max(CAP.title), offset: offsetSchema, teamKey: keySchema.nullable(), fixedKind: z.string().max(40).optional() }))
    .max(LIMIT.milestones),
  runOfShow: z
    .array(
      z.object({
        dayOffset: offsetSchema,
        startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
        minutes: z.number().int().min(0).max(1440),
        title: z.string().min(1).max(CAP.title),
        place: z.string().max(CAP.place).nullable(),
        notes: z.string().max(CAP.text).nullable(),
        audiences: z.array(z.string().min(1).max(CAP.audience)).max(10),
        ownerTeamKey: keySchema.nullable(),
      })
    )
    .max(LIMIT.ros),
  whatIfs: z
    .array(
      z.object({
        situation: z.string().min(1).max(CAP.title),
        response: z.string().max(CAP.text),
        deciderTeamKey: keySchema.nullable(),
        decider: z.enum(['TEAM_LEAD', 'EVENT_LEAD', 'SAFEGUARDING_LEAD']),
      })
    )
    .max(LIMIT.whatIfs),
  budgetLines: z
    .array(
      z.object({
        kind: z.enum(['COST', 'INCOME']),
        name: z.string().min(1).max(CAP.name),
        teamKey: keySchema.nullable(),
        isContingency: z.boolean(),
        plannedCents: z.number().int().min(0).max(100_000_000_000).nullable(),
      })
    )
    .max(LIMIT.budget),
}) satisfies z.ZodType<SavedTemplateData>

export const DebriefGoalRowSchema = z.object({
  id: z.string().max(64),
  measure: z.string().max(CAP.title),
  goal: z.string().max(CAP.title),
  result: z.string().max(CAP.title),
  note: z.string().max(CAP.note).nullable(),
  auto: z.enum(['REGISTERED', 'ATTENDED', 'MINORS', 'BUDGET']).nullable(),
}) satisfies z.ZodType<DebriefGoalRow>

export const SavedTemplateReportSchema = z.object({
  goals: z.array(DebriefGoalRowSchema).max(LIMIT.goals),
  lessons: z.array(z.string().max(CAP.note)).max(LIMIT.lessons),
}) satisfies z.ZodType<SavedTemplateReport>

/** The stored JSON as SavedTemplateData, or null when it doesn't pass the check. */
export function parseSavedTemplateData(json: unknown): SavedTemplateData | null {
  const r = SavedTemplateDataSchema.safeParse(json)
  return r.success ? (r.data as SavedTemplateData) : null
}

export function parseSavedTemplateReport(json: unknown): SavedTemplateReport | null {
  if (json === null || json === undefined) return null
  const r = SavedTemplateReportSchema.safeParse(json)
  return r.success ? r.data : null
}

/** Debrief goal rows as stored in PlanDebrief.goals; bad rows are dropped. */
export function parseGoalRows(json: unknown): DebriefGoalRow[] {
  if (!Array.isArray(json)) return []
  const out: DebriefGoalRow[] = []
  for (const row of json) {
    const r = DebriefGoalRowSchema.safeParse(row)
    if (r.success) out.push(r.data)
  }
  return out
}

export const templateNameSchema = z
  .string()
  .trim()
  .min(1, 'Give the template a name')
  .max(TEMPLATE_NAME_MAX, `Keep the name under ${TEMPLATE_NAME_MAX} characters`)

/** "{Event name} plan", cut to fit. */
export function defaultTemplateName(eventName: string): string {
  const base = eventName.replace(/\s+/g, ' ').trim() || 'Event'
  return `${base.slice(0, TEMPLATE_NAME_MAX - 5).trimEnd()} plan`
}

/** Admins only, once the event day has passed (today after the event day in the plan's zone) or the plan is archived. */
export function canSaveTemplate(input: { isAdmin: boolean; isImpersonating?: boolean; today: string; eventDay: string; archived: boolean }): boolean {
  if (!input.isAdmin || input.isImpersonating) return false
  return input.archived || input.today > input.eventDay
}

/**
 * Is a row (task, run-of-show row, budget line) left out as archived? (QA N2, 2026-12-10)
 * archivePlan stamps the plan and every task still open with the SAME timestamp in one transaction (restorePlan
 * brings them back by that exact match), so a row whose archivedAt equals the plan's archivedAt was archived
 * together with the plan and still counts. A row archived at any other time (before the plan, "closed as not
 * needed") stays out. The exact match is the reliable signal: both values come from one Date object.
 */
export function leftOutAsArchived(rowArchivedAt: Date | null | undefined, planArchivedAt: Date | null | undefined): boolean {
  if (!rowArchivedAt) return false
  return !(planArchivedAt && rowArchivedAt.getTime() === planArchivedAt.getTime())
}

/** Names compared case- and space-insensitively (the same rule as unique template names). */
export function sameName(a: string, b: string): boolean {
  return a.replace(/\s+/g, ' ').trim().toLowerCase() === b.replace(/\s+/g, ' ').trim().toLowerCase()
}

// ---------------------------------------------------------------------------
// Building a template from a plan
// ---------------------------------------------------------------------------

/** Everything buildTemplateFromPlan reads. The server loader (saved-templates-server.ts) fills it. */
export type TemplateSourcePlan = {
  kind: PlanKindValue
  eventDay: string // yyyy-mm-dd
  eventLeadId: string
  safeguardingLeadId: string | null
  teams: { id: string; name: string; owns: string | null; doesntOwn: string | null; adultsOnly: boolean; handlesGuests: boolean; leadId: string; sortOrder: number }[]
  tasks: { id: string; title: string; description: string | null; teamId: string | null; dueOffsetDays: number | null; dueDay: string | null; archived: boolean }[]
  milestones: { name: string; dueOffsetDays: number | null; dueDay: string | null; teamId: string | null; fixedKind: string | null }[]
  runOfShow: { day: string; startTime: string; minutes: number; title: string; place: string | null; notes: string | null; audiences: string[]; ownerId: string | null; sortOrder: number; archived: boolean }[]
  whatIfs: { situation: string; response: string; deciderId: string; sortOrder: number }[]
  budgetLines: { kind: 'COST' | 'INCOME'; name: string; teamId: string | null; isContingency: boolean; plannedCents: number; contactId: string | null; sortOrder: number; archived: boolean }[]
  lessons: { text: string; kind: DebriefLessonKindValue; teamId: string | null; taskTitle: string | null; offsetDays: number | null; includeInTemplate: boolean; taskId: string | null; sortOrder: number }[]
  goals: DebriefGoalRow[]
  /** Every plan person, guest, parent, pickup adult, contact (and organization) and first aid name. */
  people: ScrubPerson[]
}

export type TemplateCounts = { teams: number; tasks: number; milestones: number; rosRows: number; whatIfs: number; budgetLines: number }

export type BuiltTemplate = {
  data: SavedTemplateData
  report: SavedTemplateReport | null
  counts: TemplateCounts
  /** Ticked lessons that made it into the template (as task notes or new tasks). */
  lessonsUsed: number
}

function cut(s: string, max: number): string {
  const t = s.trim()
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`
}

function orNull(s: string, max: number): string | null {
  const t = cut(s, max)
  return t ? t : null
}

function normTitle(s: string | null | undefined): string {
  return (s ?? '').toLowerCase().replace(/&/g, 'and').replace(NON_WORD_RE, ' ').trim()
}

/** A team key: a slug of the (scrubbed) name, unique within the template, at most 40 characters. */
export function teamKeyFor(name: string, taken: Set<string>): string {
  const base =
    name
      .toLowerCase()
      .replace(/&/g, 'and')
      .replace(/\[name\]/g, 'team')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 34)
      .replace(/-+$/g, '') || 'team'
  let key = base
  for (let i = 2; taken.has(key); i++) key = `${base}-${i}`
  taken.add(key)
  return key
}

export function countsOf(data: SavedTemplateData): TemplateCounts {
  return {
    teams: data.teams.length,
    tasks: data.teams.reduce((n, t) => n + t.tasks.length, 0),
    milestones: data.milestones.length,
    rosRows: data.runOfShow.length,
    whatIfs: data.whatIfs.length,
    budgetLines: data.budgetLines.length,
  }
}

/**
 * The saved template for a finished plan (SPEC P3-9). See the file header for what is and isn't copied.
 * `keepAmounts`: keep each budget line's planned amount (else null). `attachReport`: add the goals and lessons.
 */
export function buildTemplateFromPlan(plan: TemplateSourcePlan, opts: { keepAmounts: boolean; attachReport: boolean }): BuiltTemplate {
  const scrub = makeScrubber(plan.people)
  // Texts are cut before scrubbing too (to twice the cap), so a huge description can't make it slow.
  const pre = (text: string | null | undefined, max: number) => (text ? text.slice(0, max * 2) : text)
  const s = (text: string | null | undefined, max: number) => cut(scrub(pre(text, max)), max)
  const sn = (text: string | null | undefined, max: number) => orNull(scrub(pre(text, max)), max)

  // Teams, in plan order, each with a key.
  const teamsSorted = [...plan.teams].sort((a, b) => a.sortOrder - b.sortOrder).slice(0, LIMIT.teams)
  const taken = new Set<string>()
  const keyOf = new Map<string, string>()
  const teams: SavedTemplateData['teams'] = teamsSorted.map((t) => {
    const name = s(t.name, CAP.name) || 'Team'
    const key = teamKeyFor(name, taken)
    keyOf.set(t.id, key)
    return { key, name, owns: sn(t.owns, CAP.text), doesntOwn: sn(t.doesntOwn, CAP.text), adultsOnly: t.adultsOnly, handlesGuests: t.handlesGuests, tasks: [] }
  })
  const teamByKey = new Map(teams.map((t) => [t.key, t]))
  const teamKeyOrNull = (teamId: string | null) => (teamId ? keyOf.get(teamId) ?? null : null)
  /** The first team (in plan order) this person leads. */
  const ledTeamKey = (userId: string | null) => {
    if (!userId) return null
    const t = teamsSorted.find((x) => x.leadId === userId)
    return t ? keyOf.get(t.id) ?? null : null
  }

  const offsetOf = (o: number | null, day: string | null) => (o ?? (day ? offsetFromDue(plan.eventDay, day) : 0))

  // Tasks: open and done ones on a copied team; archived ones (and "closed as not needed") are left out.
  const kept = plan.tasks.filter((t) => !t.archived && t.teamId && keyOf.has(t.teamId))
  const ticked = plan.lessons.filter((l) => l.includeInTemplate).sort((a, b) => a.sortOrder - b.sortOrder)
  const notes = new Map<string, string[]>() // task id -> lesson texts
  let lessonsUsed = 0
  for (const l of ticked.filter((x) => x.kind === 'TASK_NOTE')) {
    const want = normTitle(l.taskTitle)
    if (!want) continue
    const match =
      kept.find((t) => normTitle(t.title) === want && (!l.teamId || t.teamId === l.teamId)) ?? kept.find((t) => normTitle(t.title) === want)
    if (!match) continue
    const text = scrub(l.text).trim()
    if (!text) continue
    notes.set(match.id, [...(notes.get(match.id) ?? []), text])
    lessonsUsed++
  }
  for (const t of kept) {
    const team = teamByKey.get(keyOf.get(t.teamId!)!)!
    const title = s(t.title, CAP.title)
    if (!title) continue
    const note = notes.get(t.id)
    team.tasks.push({
      title,
      offset: offsetOf(t.dueOffsetDays, t.dueDay),
      description: sn(t.description, CAP.text),
      note: note ? orNull(note.join(' · '), CAP.note) : null,
    })
  }
  // NEW_TASK lessons become tasks on their team (or the first team), unless already made into a kept task.
  const keptIds = new Set(kept.map((t) => t.id))
  for (const l of ticked.filter((x) => x.kind === 'NEW_TASK')) {
    if (l.taskId && keptIds.has(l.taskId)) continue
    const key = teamKeyOrNull(l.teamId) ?? teams[0]?.key ?? null
    const team = key ? teamByKey.get(key) : undefined
    if (!team) continue
    const title = s(l.text, CAP.title)
    if (!title || team.tasks.some((x) => normTitle(x.title) === normTitle(title))) continue
    team.tasks.push({ title, offset: l.offsetDays ?? 0, description: null, note: null })
    lessonsUsed++
  }
  let taskTotal = 0
  for (const t of teams) {
    t.tasks.sort((a, b) => a.offset - b.offset)
    t.tasks = t.tasks.slice(0, Math.max(0, LIMIT.tasks - taskTotal))
    taskTotal += t.tasks.length
  }

  const milestones: TemplateMilestone[] = plan.milestones
    .map((m) => {
      const name = s(m.name, CAP.title)
      const row: TemplateMilestone = { name, offset: offsetOf(m.dueOffsetDays, m.dueDay), teamKey: teamKeyOrNull(m.teamId) }
      if (m.fixedKind) row.fixedKind = m.fixedKind
      return row
    })
    .filter((m) => m.name)
    .sort((a, b) => a.offset - b.offset)
    .slice(0, LIMIT.milestones)

  // Run of show: the outline only. Never `support` (mostly names) and never the owner, only the team on point.
  const runOfShow: SavedTemplateData['runOfShow'] = plan.runOfShow
    .filter((r) => !r.archived)
    .sort((a, b) => (a.day !== b.day ? (a.day < b.day ? -1 : 1) : a.startTime !== b.startTime ? (a.startTime < b.startTime ? -1 : 1) : a.sortOrder - b.sortOrder))
    .map((r) => ({
      dayOffset: offsetFromDue(plan.eventDay, r.day),
      startTime: r.startTime,
      minutes: Math.max(0, Math.min(1440, Math.round(r.minutes))),
      title: s(r.title, CAP.title),
      place: sn(r.place, CAP.place),
      notes: sn(r.notes, CAP.text),
      audiences: Array.from(new Set(r.audiences.filter((a) => a && a.length <= CAP.audience))).slice(0, 10),
      ownerTeamKey: ledTeamKey(r.ownerId),
    }))
    .filter((r) => r.title && /^([01]\d|2[0-3]):[0-5]\d$/.test(r.startTime))
    .slice(0, LIMIT.ros)

  // What-ifs: the decider becomes a part to play, never a person.
  const whatIfs: SavedTemplateData['whatIfs'] = [...plan.whatIfs]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((w) => {
      let decider: SavedTemplateData['whatIfs'][number]['decider'] = 'EVENT_LEAD'
      let deciderTeamKey: string | null = null
      if (plan.safeguardingLeadId && w.deciderId === plan.safeguardingLeadId) decider = 'SAFEGUARDING_LEAD'
      else if (w.deciderId !== plan.eventLeadId) {
        const key = ledTeamKey(w.deciderId)
        if (key) {
          decider = 'TEAM_LEAD'
          deciderTeamKey = key
        }
      }
      return { situation: s(w.situation, CAP.title), response: s(w.response, CAP.text), deciderTeamKey, decider }
    })
    .filter((w) => w.situation)
    .slice(0, LIMIT.whatIfs)

  // Budget: names only (amounts only when ticked). Lines linked to a contact (sponsors, vendors) are left out.
  const budgetLines: SavedTemplateData['budgetLines'] = plan.budgetLines
    .filter((l) => !l.archived && !l.contactId)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((l) => ({
      kind: l.kind,
      name: s(l.name, CAP.name),
      teamKey: teamKeyOrNull(l.teamId),
      isContingency: l.kind === 'COST' && l.isContingency,
      plannedCents: opts.keepAmounts ? Math.max(0, Math.round(l.plannedCents)) : null,
    }))
    .filter((l) => l.name)
    .slice(0, LIMIT.budget)

  const data: SavedTemplateData = { v: 1, kind: plan.kind, teams, milestones, runOfShow, whatIfs, budgetLines }

  const report: SavedTemplateReport | null = opts.attachReport
    ? {
        goals: plan.goals.slice(0, LIMIT.goals).map((g) => ({
          id: cut(g.id, 64),
          measure: s(g.measure, CAP.title),
          goal: s(g.goal, CAP.title),
          result: s(g.result, CAP.title),
          note: sn(g.note, CAP.note),
          auto: g.auto,
        })),
        lessons: [...plan.lessons]
          .sort((a, b) => a.sortOrder - b.sortOrder)
          .map((l) => s(l.text, CAP.note))
          .filter(Boolean)
          .slice(0, LIMIT.lessons),
      }
    : null

  return { data, report, counts: countsOf(data), lessonsUsed }
}

// ---------------------------------------------------------------------------
// Using a saved template
// ---------------------------------------------------------------------------

/** What the set-up picker gets for a saved template: SavedTemplateOption plus each team's task offsets (the early-event warning). */
export type SavedSetupOption = Omit<SavedTemplateOption, 'teams'> & {
  teams: (SavedTemplateOption['teams'][number] & { offsets: number[] })[]
  /** What else a plan made from it gets. */
  extras: { rosRows: number; whatIfs: number; budgetLines: number; amountsKept: boolean }
}

export function templateToSetup(row: {
  id: string
  name: string
  fromEventName: string
  fromEventDay: string
  savedOn: string
  data: SavedTemplateData
}): SavedSetupOption {
  const c = countsOf(row.data)
  return {
    id: row.id,
    name: row.name,
    kind: row.data.kind,
    fromEventName: row.fromEventName,
    fromEventDay: row.fromEventDay,
    savedOn: row.savedOn,
    teams: row.data.teams.map((t) => ({
      key: t.key,
      name: t.name,
      owns: t.owns ?? '',
      doesntOwn: t.doesntOwn ?? '',
      tasks: t.tasks.length,
      adultsOnly: t.adultsOnly,
      offsets: t.tasks.map((x) => x.offset),
    })),
    teamCount: c.teams,
    taskCount: c.tasks,
    milestoneCount: c.milestones,
    extras: {
      rosRows: c.rosRows,
      whatIfs: c.whatIfs,
      budgetLines: c.budgetLines,
      amountsKept: row.data.budgetLines.some((l) => l.plannedCents !== null),
    },
  }
}

/** A task description with last time's note on the end: "...\n\nLast time: ...". */
export function withLastTime(description: string | null | undefined, note: string | null | undefined): string | null {
  const d = (description ?? '').trim()
  const n = (note ?? '').trim()
  if (!n) return d || null
  return d ? `${d}\n\nLast time: ${n}` : `Last time: ${n}`
}

/** The template shape createPlanRecords builds teams, tasks and milestones from (built-ins fit it too). */
export type PlanTemplateSource = {
  teams: (Omit<TemplateTeam, 'tasks'> & { tasks: (TemplateTask & { description?: string | null })[] })[]
  milestones: TemplateMilestone[]
}

export function savedToPlanTemplate(data: SavedTemplateData): PlanTemplateSource {
  return {
    teams: data.teams.map((t) => ({
      key: t.key,
      name: t.name,
      owns: t.owns ?? '',
      doesntOwn: t.doesntOwn ?? '',
      adultsOnly: t.adultsOnly,
      handlesGuests: t.handlesGuests,
      tasks: t.tasks.map((x) => ({ title: x.title, offset: x.offset, description: withLastTime(x.description, x.note) })),
    })),
    milestones: data.milestones,
  }
}

/**
 * The run-of-show rows, what-ifs and budget lines a new plan gets from a saved template.
 * `leadByKey`: the lead of each team that was included (left-out teams are missing).
 * - Run of show: day = event day + dayOffset; on point = the lead of ownerTeamKey, else null (allowed in a draft).
 * - What-ifs: the lead of deciderTeamKey, else the event lead; SAFEGUARDING_LEAD = the safeguarding lead if set.
 * - Budget lines: planned = plannedCents ?? 0; a left-out team's line keeps no team.
 */
export function planRowsFromSaved(
  data: SavedTemplateData,
  ctx: { eventDay: string; leadByKey: Map<string, string>; eventLeadId: string; safeguardingLeadId: string | null }
): {
  runOfShow: { day: string; startTime: string; minutes: number; title: string; place: string | null; notes: string | null; audiences: string[]; ownerId: string | null; sortOrder: number }[]
  whatIfs: { situation: string; response: string; deciderId: string; sortOrder: number }[]
  budgetLines: { kind: 'COST' | 'INCOME'; name: string; teamKey: string | null; isContingency: boolean; plannedCents: number; sortOrder: number }[]
} {
  const lead = (key: string | null) => (key ? ctx.leadByKey.get(key) ?? null : null)
  return {
    runOfShow: data.runOfShow.map((r, i) => ({
      day: dueFromOffset(ctx.eventDay, r.dayOffset),
      startTime: r.startTime,
      minutes: r.minutes,
      title: r.title,
      place: r.place,
      notes: r.notes,
      audiences: r.audiences,
      ownerId: lead(r.ownerTeamKey),
      sortOrder: i + 1,
    })),
    whatIfs: data.whatIfs.map((w, i) => ({
      situation: w.situation,
      response: w.response,
      deciderId:
        w.decider === 'SAFEGUARDING_LEAD' && ctx.safeguardingLeadId
          ? ctx.safeguardingLeadId
          : (w.decider === 'TEAM_LEAD' ? lead(w.deciderTeamKey) : null) ?? ctx.eventLeadId,
      sortOrder: i + 1,
    })),
    budgetLines: data.budgetLines.map((l, i) => ({
      kind: l.kind,
      name: l.name,
      teamKey: l.teamKey && ctx.leadByKey.has(l.teamKey) ? l.teamKey : null,
      isContingency: l.isContingency,
      plannedCents: l.plannedCents ?? 0,
      sortOrder: i + 1,
    })),
  }
}
