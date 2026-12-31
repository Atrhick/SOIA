/**
 * Interest assessments, server side (not 'use server': nothing here is a public endpoint).
 * - openingProblems(kind): rule 15, why it can't be opened to the public (empty = open). Checked on page load and
 *   on every public action; the Features page toggle alone never opens it.
 * - interestReplier(kind, inviterId): who may be shown on the page and who replies (rule 6).
 * - versions: seeds inserted once, the LIVE version, drafts, publish under a lock.
 * - tally: counts only.
 */
import { createHash } from 'crypto'
import { Prisma } from '@prisma/client'
import prisma from '@/lib/prisma'
import { INTERESTS_STAGE_1, INTERESTS_STAGE_2, INTERESTS_STAGE_3, INTERESTS_STAGE_4 } from '@/lib/interests-switch'
import { DEFAULT_PAGES } from '@/lib/site-pages-defaults'
import { loadSafetyPage } from '@/lib/coach-path/safety-page-server'
import { phoneLooksReal } from '@/lib/coach-path/safety-page'
import { userDisplayName } from '@/lib/get-involved/server'
import { getInviteProfile } from '@/lib/get-involved/offer'
import { KIND_DB, SEEDS, contentProblems, type InterestContent, type InterestKindKey } from './content'
import { editProblems, editRefusal } from './editor'

export const INTERESTS_FEATURE = 'INTERESTS'

// ---------- settings (FeatureConfig INTERESTS) ----------

export interface InterestSettings { youngOpen: boolean; coachOpen: boolean; teamEmail: string }

export function readInterestSettings(raw: unknown): InterestSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return { youngOpen: r.youngOpen === true, coachOpen: r.coachOpen === true, teamEmail: typeof r.teamEmail === 'string' ? r.teamEmail : '' }
}

async function featureRow() {
  return prisma.featureConfig.findUnique({ where: { feature: INTERESTS_FEATURE }, select: { isEnabled: true, settings: true } })
}

/** Changes the settings under a row lock (like updateCoachPathSettings). The row is created OFF if missing. */
export async function updateInterestSettings(change: (s: InterestSettings) => InterestSettings | string): Promise<InterestSettings | string> {
  return prisma.$transaction(async (tx) => {
    await tx.featureConfig.upsert({
      where: { feature: INTERESTS_FEATURE },
      create: { feature: INTERESTS_FEATURE, isEnabled: false, enabledForCoaches: false, enabledForAmbassadors: false, settings: {} },
      update: {},
    })
    const rows = await tx.$queryRaw<{ settings: Prisma.JsonValue }[]>`SELECT settings FROM feature_configs WHERE feature = ${INTERESTS_FEATURE} FOR UPDATE`
    const next = change(readInterestSettings(rows[0]?.settings))
    if (typeof next === 'string') return next
    const merged = { ...((rows[0]?.settings as Record<string, unknown> | null) ?? {}), ...next }
    await tx.featureConfig.update({ where: { feature: INTERESTS_FEATURE }, data: { settings: merged as Prisma.InputJsonValue } })
    return next
  })
}

// ---------- rule 15: can it be opened to the public? ----------

const PLACEHOLDER = /\[[^\]\n]{1,80}\]/
const PREPARING = /content is being prepared/i

/** A site page with real content: written, not the seeded default, no [placeholder] text. */
async function sitePageReady(slug: 'privacy' | 'terms'): Promise<boolean> {
  const p = await prisma.sitePage.findUnique({ where: { slug }, select: { content: true } })
  const text = (p?.content ?? '').trim()
  if (!text || PREPARING.test(text) || PLACEHOLDER.test(text)) return false
  return text !== (DEFAULT_PAGES[slug]?.content ?? '').trim()
}

/** What stands between this assessment and the public, in plain words. Empty = open. */
export async function openingProblems(kind: InterestKindKey): Promise<string[]> {
  const out: string[] = []
  if (!(INTERESTS_STAGE_1 && INTERESTS_STAGE_2 && INTERESTS_STAGE_3 && INTERESTS_STAGE_4)) out.push('Not every part is built and switched on yet (stages 1 to 4).')
  try {
    const [row, privacy, terms, safety, live] = await Promise.all([
      featureRow(),
      sitePageReady('privacy'),
      sitePageReady('terms'),
      loadSafetyPage(),
      prisma.interestVersion.count({ where: { kind: KIND_DB[kind], status: 'LIVE' } }),
    ])
    const s = readInterestSettings(row?.settings)
    if (!row?.isEnabled) out.push('The Interests feature is switched off.')
    if (!(kind === 'young' ? s.youngOpen : s.coachOpen)) out.push(CLOSED_REASON)
    if (!privacy) out.push('The Privacy Policy needs real content.')
    if (!terms) out.push('The Terms need real content.')
    if (!safety.contactName.trim() || !phoneLooksReal(safety.contactPhone) || !safety.backupName.trim() || !phoneLooksReal(safety.backupPhone)) out.push('The safety contact and backup (name and phone) need filling in.')
    if (!live) out.push('No version has been published yet.')
  } catch {
    out.push('The settings could not be read.')
  }
  return out
}

export async function interestOpen(kind: InterestKindKey): Promise<boolean> {
  return (await openingProblems(kind)).length === 0
}

// ---------- rule 6: who is shown, who replies ----------

export interface InterestPerson {
  first: string
  role: 'COACH' | 'AMBASSADOR'
  photoUrl: string | null
  initials: string
  why: string | null
}
export interface InterestReplier {
  /** The person to show, or null for the team version. A paused or NOT_CLEAR coach is never shown. */
  person: InterestPerson | null
  /** Who gets the contact details (stage 3). Ambassadors never do. */
  replyBy: 'COACH' | 'TEAM'
  inviterId: string | null
}

const TEAM: InterestReplier = { person: null, replyBy: 'TEAM', inviterId: null }

/**
 * One function for who may be shown and who replies, used when showing the person and (stage 3) when sending and
 * every time a card is opened. inviterBySlug and /api/invite-photo don't check pause or the background check, so
 * this never relies on them alone.
 */
export async function interestReplier(kind: InterestKindKey, inviterId: string | null): Promise<InterestReplier> {
  if (!inviterId) return TEAM
  const u = await prisma.user.findUnique({
    where: { id: inviterId },
    select: {
      id: true, status: true, role: true, extraRoles: true, invitePageOffAt: true,
      coachProfile: { select: { id: true, coachPath: { select: { readyAt: true, bgStatus: true, pausedAt: true } } } },
      ambassadorProfile: { select: { id: true } },
    },
  })
  if (!u || u.status !== 'ACTIVE' || u.invitePageOffAt) return TEAM
  const roles = [u.role, ...(u.extraRoles ?? [])]
  const isCoach = roles.includes('COACH') && !!u.coachProfile
  const isAmbassador = roles.includes('AMBASSADOR') && !!u.ambassadorProfile
  const path = u.coachProfile?.coachPath
  // A paused or NOT_CLEAR coach is never shown at all, also not as an ambassador: their link opens the team version.
  if (roles.includes('COACH') && (path?.pausedAt || path?.bgStatus === 'NOT_CLEAR')) return TEAM
  if (!isCoach && !isAmbassador) return TEAM

  const [name, profile] = await Promise.all([userDisplayName(u.id), getInviteProfile(u.id)])
  const first = (name?.first ?? '').trim()
  if (!first) return TEAM
  const person: InterestPerson = {
    first,
    role: isCoach ? 'COACH' : 'AMBASSADOR',
    photoUrl: profile?.photoUrl ?? null,
    initials: (first[0] || '?').toUpperCase(),
    why: profile?.why?.trim() || null,
  }
  const ready = !!path?.readyAt && path?.bgStatus === 'CLEAR' && !path?.pausedAt
  const replyBy = isCoach && (kind === 'coach' || ready) ? 'COACH' : 'TEAM'
  return { person, replyBy, inviterId: u.id }
}

/** The inviter behind a /start link: any user with that slug (interestReplier decides what is shown). */
export async function inviterIdBySlug(slug: string | null | undefined): Promise<string | null> {
  const s = (slug ?? '').trim()
  if (!s || s.length > 120) return null
  const u = await prisma.user.findUnique({ where: { inviteSlug: s }, select: { id: true } })
  return u?.id ?? null
}

// ---------- versions ----------

/** Thrown inside a transaction to roll it back and answer with this message. */
class Refused extends Error {}
const DRAFT_MOVED = 'The draft has changed since you opened it. Please reload.'
async function refusable<T>(run: () => Promise<T>): Promise<T | string> {
  try { return await run() } catch (e) { if (e instanceof Refused) return e.message; throw e }
}


export interface VersionRow { id: string; number: number; status: string; content: InterestContent; revision: number; publishedAt: Date | null; updatedAt: Date }

const asRow = (v: { id: string; number: number; status: string; content: Prisma.JsonValue; revision: number; publishedAt: Date | null; updatedAt: Date }): VersionRow => ({ ...v, content: v.content as unknown as InterestContent })

/** Same content by value: object keys sorted (jsonb doesn't keep key order), then sha256. */
export function contentHash(c: unknown): string {
  const sort = (o: unknown): unknown =>
    Array.isArray(o) ? o.map(sort) : o && typeof o === 'object' ? Object.fromEntries(Object.keys(o as object).sort().map((k) => [k, sort((o as Record<string, unknown>)[k])])) : o
  return createHash('sha256').update(JSON.stringify(sort(c))).digest('hex')
}

/**
 * Earlier starting words, by hash only (the files are kept in seeds/previous/ for the tests). A draft 1 that still
 * holds one of these exactly was never touched by anyone, so it can take the new starting words.
 */
export const PREVIOUS_SEED_HASHES: Record<InterestKindKey, readonly string[]> = {
  young: [
    'c4ae3d7a92c64ec4a957b787718bae75aed19403c437effb0a08b4eed3fdf46c', // seeds/previous/young-1.json (Dec 30, 2026, 11 questions)
    'c7d33f20f9e41c59b075bf73e9d4cdf47b2fed30e733995143bf6ab006ea8605', // seeds/previous/young-2.json (Dec 31, 2026, 44c7b8e, 11 questions)
  ],
  coach: [
    'ff659e4268f1267c38605c16132d8a01d2e79726c963f8d9d8483aa036733ef6', // seeds/previous/coach-1.json (Dec 30, 2026, 11 questions)
    '2d7596b9314937fe5e26339d556a9b0fa409313078107ca6ef64172d5cb22a18', // seeds/previous/coach-2.json (Dec 31, 2026, 44c7b8e, 11 questions)
  ],
}

type Tx = Prisma.TransactionClient
type VersionLite = { id: string; number: number; status: string; publishedAt: Date | null; revision: number; content: Prisma.JsonValue }

/** The kind has exactly one version: number 1, still a draft, never published. Anything else is left alone. */
async function onlyFirstDraft(tx: Tx, kind: InterestKindKey): Promise<VersionLite | null> {
  const all = await tx.interestVersion.findMany({ where: { kind: KIND_DB[kind] }, select: { id: true, number: true, status: true, publishedAt: true, revision: true, content: true }, take: 2 })
  const v = all.length === 1 ? all[0] : null
  return v && v.number === 1 && v.status === 'DRAFT' && !v.publishedAt ? v : null
}

/**
 * The starting content, per kind, under the versions lock:
 * - no version at all: inserted as version 1 DRAFT;
 * - only draft 1, never published, still exactly an earlier starting text (nobody changed a word): it takes the new
 *   starting text, the revision goes up and it's audited. Saves don't take the lock, so it's written only if the
 *   revision is still the one checked. Edited, live or retired: left alone (see restartFromNewWording).
 */
export async function ensureInterestSeeds(userId: string): Promise<void> {
  for (const kind of ['young', 'coach'] as const) {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'interest-versions-' + kind}))`
      const n = await tx.interestVersion.count({ where: { kind: KIND_DB[kind] } })
      if (!n) {
        await tx.interestVersion.create({ data: { kind: KIND_DB[kind], number: 1, status: 'DRAFT', content: SEEDS[kind] as unknown as Prisma.InputJsonValue, createdById: userId, updatedById: userId } })
        await tx.auditLog.create({ data: { userId, action: 'INTEREST_SEEDED', entityType: 'InterestVersion', entityId: kind, details: JSON.stringify({ kind, number: 1, seed: contentHash(SEEDS[kind]) }) } })
        return
      }
      const v = await onlyFirstDraft(tx, kind)
      if (!v) return
      const was = contentHash(v.content)
      if (!PREVIOUS_SEED_HASHES[kind].includes(was) || was === contentHash(SEEDS[kind])) return
      const r = await tx.interestVersion.updateMany({
        where: { id: v.id, status: 'DRAFT', revision: v.revision },
        data: { content: SEEDS[kind] as unknown as Prisma.InputJsonValue, revision: { increment: 1 }, updatedById: userId },
      })
      if (r.count !== 1) return
      await tx.auditLog.create({ data: { userId, action: 'INTEREST_SEED_UPDATED', entityType: 'InterestVersion', entityId: v.id, details: JSON.stringify({ kind, number: 1, from: was.slice(0, 12), seed: contentHash(SEEDS[kind]) }) } })
    })
  }
}

const ORIGIN_ACTIONS = ['INTEREST_SEED_UPDATED', 'INTEREST_DRAFT_RESTARTED', 'INTEREST_DRAFT_MADE']

/**
 * Which starting words draft 1 began from, by its newest audit row: INTEREST_SEEDED (entityId = kind), or
 * INTEREST_SEED_UPDATED / INTEREST_DRAFT_RESTARTED / INTEREST_DRAFT_MADE (entityId = the version). Their `seed` is the
 * hash; an INTEREST_SEEDED row without one is from before hashes were written (the Dec 30, 2026 seed). Unknown = null.
 */
async function seedOrigin(tx: Tx, kind: InterestKindKey, versionId: string): Promise<string | null> {
  const a = await tx.auditLog.findFirst({
    where: { entityType: 'InterestVersion', OR: [{ action: 'INTEREST_SEEDED', entityId: kind }, { action: { in: ORIGIN_ACTIONS }, entityId: versionId }] },
    orderBy: { createdAt: 'desc' },
    select: { action: true, details: true },
  })
  if (!a) return null
  let seed: unknown
  try { seed = (JSON.parse(a.details ?? '{}') as { seed?: unknown }).seed } catch { return null }
  if (typeof seed === 'string') return seed
  return a.action === 'INTEREST_SEEDED' ? PREVIOUS_SEED_HASHES[kind][0] : null
}

/** Draft 1 began from EARLIER starting words and was edited since, so it couldn't take the new ones by itself. */
async function restartable(tx: Tx, kind: InterestKindKey, v: VersionLite): Promise<boolean> {
  const now = contentHash(SEEDS[kind])
  if (contentHash(v.content) === now) return false
  const origin = await seedOrigin(tx, kind, v.id)
  return !!origin && origin !== now && PREVIOUS_SEED_HASHES[kind].includes(origin)
}

/** For the Assessments list: show "Start again from the new wording". */
export async function canRestartFromNewWording(kind: InterestKindKey): Promise<boolean> {
  const v = await onlyFirstDraft(prisma, kind)
  return !!v && (await restartable(prisma, kind, v))
}

/**
 * "Start again from the new wording": draft 1 (only version, never published) gets the new starting text. Refused if
 * it changed since the page loaded (revision). The words it had are kept in the audit row.
 */
export async function restartFromNewWording(kind: InterestKindKey, id: string, revision: number, userId: string): Promise<true | string> {
  return refusable(() => prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'interest-versions-' + kind}))`
    const v = await onlyFirstDraft(tx, kind)
    if (!v || v.id !== id) return 'This only works while draft 1 is the only version and was never published. Please reload.'
    if (v.revision !== revision) return DRAFT_MOVED
    if (!(await restartable(tx, kind, v))) return 'This draft already started from the new wording, so there is nothing to start again from.'
    const r = await tx.interestVersion.updateMany({
      where: { id, status: 'DRAFT', revision },
      data: { content: SEEDS[kind] as unknown as Prisma.InputJsonValue, revision: { increment: 1 }, updatedById: userId },
    })
    if (r.count !== 1) throw new Refused(DRAFT_MOVED)
    await tx.auditLog.create({ data: { userId, action: 'INTEREST_DRAFT_RESTARTED', entityType: 'InterestVersion', entityId: id, details: JSON.stringify({ kind, number: 1, seed: contentHash(SEEDS[kind]), replaced: v.content }) } })
    return true as const
  }))
}

export async function liveVersion(kind: InterestKindKey): Promise<VersionRow | null> {
  const v = await prisma.interestVersion.findFirst({ where: { kind: KIND_DB[kind], status: 'LIVE' }, orderBy: { number: 'desc' } })
  return v ? asRow(v) : null
}

/** The open toggle's own reason; everything else must be in place before an admin can open it. */
export const CLOSED_REASON = 'This assessment is closed.'

/** For the admin preview: the LIVE version, else the newest draft. */
export async function previewDefault(kind: InterestKindKey): Promise<VersionRow | null> {
  return (await liveVersion(kind)) ?? (await prisma.interestVersion.findFirst({ where: { kind: KIND_DB[kind], status: 'DRAFT' }, orderBy: { number: 'desc' } }).then((v) => (v ? asRow(v) : null)))
}

/** Admin preview picker: everyone with an invite link, by name (admins only see this). */
export async function invitePeople(): Promise<{ slug: string; label: string }[]> {
  const users = await prisma.user.findMany({
    where: { inviteSlug: { not: null }, status: 'ACTIVE', OR: [{ coachProfile: { isNot: null } }, { ambassadorProfile: { isNot: null } }] },
    select: { inviteSlug: true, email: true, coachProfile: { select: { firstName: true, lastName: true } }, ambassadorProfile: { select: { firstName: true, lastName: true } } },
    take: 3000,
  })
  return users
    .map((u) => {
      const n = u.coachProfile ?? u.ambassadorProfile
      const name = [n?.firstName, n?.lastName].filter(Boolean).join(' ').trim() || u.email
      return { slug: u.inviteSlug!, label: `${name} · ${u.coachProfile ? 'coach' : 'ambassador'}` }
    })
    .sort((a, b) => a.label.localeCompare(b.label))
}

/** For the admin preview: any version of that kind. */
export async function versionById(kind: InterestKindKey, id: string): Promise<VersionRow | null> {
  const v = await prisma.interestVersion.findFirst({ where: { id, kind: KIND_DB[kind] } })
  return v ? asRow(v) : null
}

export async function versionList(kind: InterestKindKey) {
  return prisma.interestVersion.findMany({
    where: { kind: KIND_DB[kind] },
    orderBy: { number: 'desc' },
    select: { id: true, number: true, status: true, revision: true, publishedAt: true, updatedAt: true, createdAt: true },
  })
}

/** A new DRAFT copied from the LIVE version (or the newest). Refused while a draft exists. */
export async function makeDraft(kind: InterestKindKey, userId: string): Promise<{ id: string } | string> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'interest-versions-' + kind}))`
    if (await tx.interestVersion.count({ where: { kind: KIND_DB[kind], status: 'DRAFT' } })) return 'There is already a draft.'
    const from = (await tx.interestVersion.findFirst({ where: { kind: KIND_DB[kind], status: 'LIVE' } })) ?? (await tx.interestVersion.findFirst({ where: { kind: KIND_DB[kind] }, orderBy: { number: 'desc' } }))
    const top = await tx.interestVersion.aggregate({ where: { kind: KIND_DB[kind] }, _max: { number: true } })
    const content = (from?.content ?? SEEDS[kind]) as Prisma.InputJsonValue
    const v = await tx.interestVersion.create({ data: { kind: KIND_DB[kind], number: (top._max.number ?? 0) + 1, status: 'DRAFT', content, createdById: userId, updatedById: userId } })
    await tx.auditLog.create({ data: { userId, action: 'INTEREST_DRAFT_MADE', entityType: 'InterestVersion', entityId: v.id, details: JSON.stringify({ kind, number: v.number, from: from?.number ?? null, ...(from ? {} : { seed: contentHash(SEEDS[kind]) }) }) } })
    return { id: v.id }
  })
}

/**
 * Publishes the draft: it becomes LIVE, the old LIVE one RETIRED. One transaction under a lock. Saves don't take the
 * lock, so the draft is moved to LIVE only if it is still the checked revision (else nothing changes).
 */
export async function publishDraft(kind: InterestKindKey, draftId: string, revision: number, userId: string): Promise<{ number: number } | string> {
  return refusable(() => prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'interest-versions-' + kind}))`
    const d = await tx.interestVersion.findFirst({ where: { id: draftId, kind: KIND_DB[kind], status: 'DRAFT' } })
    if (!d) return 'That draft is no longer there. Please reload.'
    if (d.revision !== revision) return DRAFT_MOVED
    const problems = editProblems(d.content as unknown as InterestContent)
    if (problems.length) return `It can't be published yet (${problems.length} to fix): ${problems.slice(0, 3).map((p) => p.text).join(' ')}`
    const old = await tx.interestVersion.findMany({ where: { kind: KIND_DB[kind], status: 'LIVE' }, select: { number: true } })
    await tx.interestVersion.updateMany({ where: { kind: KIND_DB[kind], status: 'LIVE' }, data: { status: 'RETIRED' } })
    // Only the words that were checked: same id, still a draft, same revision. Otherwise roll everything back.
    const moved = await tx.interestVersion.updateMany({ where: { id: d.id, status: 'DRAFT', revision }, data: { status: 'LIVE', publishedAt: new Date(), publishedById: userId, updatedById: userId } })
    if (moved.count !== 1) throw new Refused(DRAFT_MOVED)
    await tx.auditLog.create({ data: { userId, action: 'INTEREST_PUBLISHED', entityType: 'InterestVersion', entityId: d.id, details: JSON.stringify({ kind, number: d.number, replaced: old.map((o) => o.number) }) } })
    return { number: d.number }
  }))
}

// ---------- stage 2: the word editor ----------

const whenCentral = (d: Date) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago' }).format(d) + ' CT'
async function whoChanged(userId: string | null, at: Date): Promise<string> {
  const n = userId ? await userDisplayName(userId).catch(() => null) : null
  return `Changed by ${n?.full || n?.email || 'another admin'} at ${whenCentral(at)}. Yours weren't saved. Copy anything you want to keep first, then reload to see their changes.`
}

/**
 * Save the draft's words. Only text changes and low/medium/high swaps are accepted (editRefusal). Saved only if
 * nobody saved since `revision`; otherwise "Changed by {name} at {time}". A draft may be saved with problems left;
 * publishing is what's blocked.
 */
export async function saveDraft(kind: InterestKindKey, id: string, revision: number, content: unknown, userId: string): Promise<{ revision: number } | string> {
  const d = await prisma.interestVersion.findFirst({ where: { id, kind: KIND_DB[kind] } })
  if (!d || d.status !== 'DRAFT') return 'That draft was published or thrown away. Please reload.'
  if (d.revision !== revision) return whoChanged(d.updatedById, d.updatedAt)
  const refusal = editRefusal(d.content as unknown as InterestContent, content)
  if (refusal) return refusal
  const r = await prisma.interestVersion.updateMany({
    where: { id, status: 'DRAFT', revision },
    data: { content: content as Prisma.InputJsonValue, revision: { increment: 1 }, updatedById: userId },
  })
  if (r.count === 0) {
    const now = await prisma.interestVersion.findUnique({ where: { id }, select: { status: true, updatedById: true, updatedAt: true } })
    if (!now || now.status !== 'DRAFT') return 'That draft was published or thrown away. Please reload.'
    return whoChanged(now.updatedById, now.updatedAt)
  }
  return { revision: revision + 1 }
}

/** "Use this again": an earlier (RETIRED) version goes live again, the live one retires. Same number, audited. */
export async function reuseVersion(kind: InterestKindKey, id: string, userId: string): Promise<{ number: number } | string> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'interest-versions-' + kind}))`
    const v = await tx.interestVersion.findFirst({ where: { id, kind: KIND_DB[kind] } })
    if (!v || v.status !== 'RETIRED') return 'Only an earlier version can be used again. Please reload.'
    const problems = editProblems(v.content as unknown as InterestContent)
    if (problems.length) return `It can't be used again: ${problems.slice(0, 3).map((p) => p.text).join(' ')}`
    const old = await tx.interestVersion.findMany({ where: { kind: KIND_DB[kind], status: 'LIVE' }, select: { number: true } })
    await tx.interestVersion.updateMany({ where: { kind: KIND_DB[kind], status: 'LIVE' }, data: { status: 'RETIRED' } })
    await tx.interestVersion.update({ where: { id }, data: { status: 'LIVE', publishedAt: new Date(), publishedById: userId } })
    await tx.auditLog.create({ data: { userId, action: 'INTEREST_USED_AGAIN', entityType: 'InterestVersion', entityId: id, details: JSON.stringify({ kind, number: v.number, replaced: old.map((o) => o.number) }) } })
    return { number: v.number }
  })
}

/** Throw away the draft (never counted, never seen by visitors). Refused if someone saved it since. Audited. */
export async function discardDraft(kind: InterestKindKey, id: string, revision: number, userId: string): Promise<true | string> {
  return refusable(() => prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'interest-versions-' + kind}))`
    const d = await tx.interestVersion.findFirst({ where: { id, kind: KIND_DB[kind] } })
    if (!d || d.status !== 'DRAFT') return 'That draft was published or thrown away. Please reload.'
    if (d.revision !== revision) return whoChanged(d.updatedById, d.updatedAt)
    // Only the draft as it was checked: a save that landed meanwhile keeps it.
    const gone = await tx.interestVersion.deleteMany({ where: { id, status: 'DRAFT', revision } })
    if (gone.count !== 1) throw new Refused(DRAFT_MOVED)
    await tx.auditLog.create({ data: { userId, action: 'INTEREST_DRAFT_DISCARDED', entityType: 'InterestVersion', entityId: id, details: JSON.stringify({ kind, number: d.number }) } })
    return true as const
  }))
}

// ---------- counts ----------

export const TALLY_EVENTS = ['STARTED', 'FINISHED', 'OWN_WORDS'] as const
/** "Q:<question id>" when a question is reached, else one of TALLY_EVENTS. Checked against that version's questions. */
export function tallyEventOk(content: InterestContent, event: string): boolean {
  if ((TALLY_EVENTS as readonly string[]).includes(event)) return true
  const m = /^Q:([\w-]{1,40})$/.exec(event)
  return !!m && content.questions.some((q) => q.id === m[1])
}

/** The calendar day in Central time, as a date-only value. */
export function centralDay(now = new Date()): Date {
  const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
  return new Date(`${ymd}T00:00:00Z`)
}

export async function addTally(kind: InterestKindKey, versionNumber: number, inviterKey: string, event: string): Promise<void> {
  const day = centralDay()
  await prisma.$executeRaw`
    INSERT INTO interest_tallies (id, day, kind, "versionNumber", "inviterKey", event, count)
    VALUES (${'it_' + crypto.randomUUID()}, ${day}::date, ${KIND_DB[kind]}::"InterestKind", ${versionNumber}, ${inviterKey}, ${event}, 1)
    ON CONFLICT (day, kind, "versionNumber", "inviterKey", event) DO UPDATE SET count = interest_tallies.count + 1`
}
