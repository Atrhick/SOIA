import { beforeEach, describe, expect, it, vi } from 'vitest'
import previousYoung from './seeds/previous/young-1.json'
import previousCoach from './seeds/previous/coach-1.json'
import previousYoung2 from './seeds/previous/young-2.json'
import previousCoach2 from './seeds/previous/coach-2.json'

// New starting words reach a site where draft 1 already exists, but only if nobody touched it.
// An in-memory table with the versions lock: a second transaction waits until the first one ends.
type Audit = { action: string; details: string; entityId: string; entityType: string; at: number }
type Row = { id: string; kind: string; number: number; status: string; publishedAt: Date | null; revision: number; content: unknown; updatedById: string | null }
const db = vi.hoisted(() => ({ rows: [] as Row[], audits: [] as Audit[], locks: new Map<string, Promise<void>>(), afterRead: null as null | (() => void) }))
vi.mock('@/lib/prisma', () => {
  const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x))
  // jsonb gives keys back in its own order: hand out copies with every object's keys reversed.
  const jsonb = (o: unknown): unknown => Array.isArray(o) ? o.map(jsonb) : o && typeof o === 'object' ? Object.fromEntries(Object.keys(o).reverse().map((k) => [k, jsonb((o as Record<string, unknown>)[k])])) : o
  const match = (r: Row, w: Record<string, unknown>) => Object.entries(w).every(([k, v]) => (r as unknown as Record<string, unknown>)[k] === v)
  const iv = {
    count: vi.fn(async ({ where }: { where: Record<string, unknown> }) => db.rows.filter((r) => match(r, where)).length),
    findMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
      const out = db.rows.filter((r) => match(r, where)).map((r) => ({ ...clone(r), content: jsonb(r.content) }))
      const hook = db.afterRead; db.afterRead = null; hook?.()
      return out
    }),
    create: vi.fn(async ({ data }: { data: Row }) => { const r = { ...clone(data), publishedAt: null, revision: 0, id: `v${db.rows.length + 1}` } as Row; db.rows.push(r); return r }),
    updateMany: vi.fn(async ({ where, data }: { where: Record<string, unknown>; data: { content: unknown; revision: { increment: number }; updatedById: string } }) => {
      const hit = db.rows.filter((r) => match(r, where))
      for (const r of hit) { r.content = clone(data.content); r.revision += data.revision.increment; r.updatedById = data.updatedById }
      return { count: hit.length }
    }),
  }
  const tx = {
    interestVersion: iv,
    auditLog: {
      create: vi.fn(async ({ data }: { data: Omit<Audit, 'at'> }) => { db.audits.push({ ...data, at: db.audits.length }) }),
      // where { entityType, OR: [{ action, entityId }, { action: { in }, entityId }] }, newest first
      findFirst: vi.fn(async ({ where }: { where: { entityType: string; OR: { action: string | { in: string[] }; entityId: string }[] } }) => {
        const hit = db.audits.filter((a) => a.entityType === where.entityType && where.OR.some((o) => a.entityId === o.entityId && (typeof o.action === 'string' ? a.action === o.action : o.action.in.includes(a.action))))
        return hit.sort((x, y) => y.at - x.at)[0] ?? null
      }),
    },
  }
  const p = {
    ...tx,
    $transaction: vi.fn(async (fn: (t: unknown) => unknown) => {
      let release = () => {}
      const held: string[] = []
      const t = {
        ...tx,
        $executeRaw: vi.fn(async (_s: TemplateStringsArray, key: string) => {
          while (db.locks.has(key)) await db.locks.get(key)
          db.locks.set(key, new Promise<void>((res) => { release = res }))
          held.push(key)
        }),
      }
      try { return await fn(t) } finally { for (const k of held) db.locks.delete(k); release() }
    }),
  }
  return { default: p, prisma: p }
})
vi.mock('@/lib/interests-switch', () => ({ INTERESTS_STAGE_1: true, INTERESTS_STAGE_2: true, INTERESTS_STAGE_3: false, INTERESTS_STAGE_4: false }))
vi.mock('@/lib/coach-path/safety-page-server', () => ({ loadSafetyPage: vi.fn() }))
vi.mock('@/lib/get-involved/server', () => ({ userDisplayName: vi.fn(async () => ({ full: 'Alex Admin' })) }))
vi.mock('@/lib/get-involved/offer', () => ({ getInviteProfile: vi.fn() }))
// Until the new wording is in seeds/*.json, stand in a new seed like the real change: the typed last question and
// its two buttons gone (10 questions), one word changed.
vi.mock('./content', async (orig) => {
  const m = await orig<typeof import('./content')>()
  const olds = [await import('./seeds/previous/young-1.json'), await import('./seeds/previous/young-2.json')].map((x) => JSON.stringify(x.default))
  if (!olds.includes(JSON.stringify(m.SEEDS.young))) return m
  const change = <T,>(c: T): T => {
    const x = JSON.parse(JSON.stringify(c))
    x.questions = x.questions.filter((q: { type: string }) => q.type !== 'text')
    delete x.ui.seePage; delete x.ui.skip
    x.ui.back = 'Go back'
    return x
  }
  return { ...m, SEEDS: { young: change(m.SEEDS.young), coach: change(m.SEEDS.coach) } }
})

import { canRestartFromNewWording, contentHash, ensureInterestSeeds, PREVIOUS_SEED_HASHES, restartFromNewWording } from './server'
import { SEEDS, contentProblems } from './content'
import { editProblems, editRefusal } from './editor'

const PREV = { young: previousYoung, coach: previousCoach }
const draft1 = (kind: 'YOUNG' | 'COACH', content: unknown, more: Partial<Row> = {}): Row =>
  ({ id: kind === 'YOUNG' ? 'y1' : 'c1', kind, number: 1, status: 'DRAFT', publishedAt: null, revision: 0, content: JSON.parse(JSON.stringify(content)), updatedById: 'seeder', ...more })
const seededBefore = (entityId: 'young' | 'coach') => db.audits.push({ action: 'INTEREST_SEEDED', entityType: 'InterestVersion', entityId, details: JSON.stringify({ kind: entityId, number: 1 }), at: db.audits.length })
const edited = <T,>(c: T): T => { const x = JSON.parse(JSON.stringify(c)); x.title = x.title + ' (Pervis)'; return x }

beforeEach(() => { db.rows = []; db.audits = []; db.locks.clear(); db.afterRead = null })

describe('the earlier starting words', () => {
  it('the kept files match the hashes the server compares against', () => {
    expect(PREVIOUS_SEED_HASHES.young).toContain(contentHash(previousYoung))
    expect(PREVIOUS_SEED_HASHES.coach).toContain(contentHash(previousCoach))
  })
  it('compares by value: key order does not matter, one word does', () => {
    const flip = (o: unknown): unknown => Array.isArray(o) ? o.map(flip) : o && typeof o === 'object' ? Object.fromEntries(Object.keys(o).reverse().map((k) => [k, flip((o as Record<string, unknown>)[k])])) : o
    expect(contentHash(flip(previousYoung))).toBe(contentHash(previousYoung))
    expect(contentHash(edited(previousYoung))).not.toBe(contentHash(previousYoung))
  })
  it('the new starting words differ from the old ones', () => {
    expect(contentHash(SEEDS.young)).not.toBe(contentHash(previousYoung))
    expect(contentHash(SEEDS.coach)).not.toBe(contentHash(previousCoach))
  })
})

describe('ensureInterestSeeds', () => {
  it('an empty site gets the new words as draft 1', async () => {
    await ensureInterestSeeds('u1')
    expect(db.rows.map((r) => [r.kind, r.number, r.status])).toEqual([['YOUNG', 1, 'DRAFT'], ['COACH', 1, 'DRAFT']])
    expect(contentHash(db.rows[0].content)).toBe(contentHash(SEEDS.young))
    expect(db.audits.map((a) => a.action)).toEqual(['INTEREST_SEEDED', 'INTEREST_SEEDED'])
  })
  it('an untouched old draft 1 gets the new words once: revision up, audited, then left alone', async () => {
    db.rows = [draft1('YOUNG', PREV.young), draft1('COACH', PREV.coach)]
    await ensureInterestSeeds('u1')
    expect(contentHash(db.rows[0].content)).toBe(contentHash(SEEDS.young))
    expect(contentHash(db.rows[1].content)).toBe(contentHash(SEEDS.coach))
    expect(db.rows.map((r) => r.revision)).toEqual([1, 1])
    expect(db.rows[0].updatedById).toBe('u1')
    expect(db.audits.map((a) => a.action)).toEqual(['INTEREST_SEED_UPDATED', 'INTEREST_SEED_UPDATED'])
    await ensureInterestSeeds('u2')
    expect(db.rows.map((r) => r.revision)).toEqual([1, 1])
    expect(db.audits).toHaveLength(2)
    expect(db.rows).toHaveLength(2)
  })
  it('an edited draft 1 (even one word) is left alone, and offers the button', async () => {
    db.rows = [draft1('YOUNG', edited(PREV.young), { revision: 4 })]
    seededBefore('young')
    await ensureInterestSeeds('u1')
    expect(db.rows[0]).toMatchObject({ revision: 4, updatedById: 'seeder' })
    expect(contentHash(db.rows[0].content)).toBe(contentHash(edited(PREV.young)))
    expect(db.audits.filter((a) => a.action === 'INTEREST_SEED_UPDATED')).toEqual([])
    expect(await canRestartFromNewWording('young')).toBe(true)
  })
  it('a published kind is left alone: live, retired + draft, or a draft 1 with publishedAt', async () => {
    const cases: Row[][] = [
      [draft1('YOUNG', PREV.young, { status: 'LIVE', publishedAt: new Date() })],
      [draft1('YOUNG', PREV.young, { status: 'RETIRED', publishedAt: new Date() }), { ...draft1('YOUNG', PREV.young), id: 'y2', number: 2 }],
      [draft1('YOUNG', PREV.young, { publishedAt: new Date() })],
    ]
    for (const rows of cases) {
      db.rows = rows; db.audits = []
      const before = JSON.stringify(db.rows)
      await ensureInterestSeeds('u1')
      expect(JSON.stringify(db.rows.filter((r) => r.kind === 'YOUNG'))).toBe(before)
      expect(db.audits.filter((a) => a.action === 'INTEREST_SEED_UPDATED')).toEqual([])
      expect(await canRestartFromNewWording('young')).toBe(false)
    }
  })
  it('two admins opening the page at the same moment: one update, one audit row, revision up by one', async () => {
    db.rows = [draft1('YOUNG', PREV.young), draft1('COACH', PREV.coach)]
    await Promise.all([ensureInterestSeeds('a1'), ensureInterestSeeds('a2')])
    expect(db.rows.map((r) => r.revision)).toEqual([1, 1])
    expect(db.audits.map((a) => a.action)).toEqual(['INTEREST_SEED_UPDATED', 'INTEREST_SEED_UPDATED'])
    expect(db.rows).toHaveLength(2)
  })
  it('a save that lands between the read and the write wins (saves take no lock)', async () => {
    db.rows = [draft1('YOUNG', PREV.young)]
    db.afterRead = () => { db.rows[0].content = edited(PREV.young); db.rows[0].revision = 1 }
    await ensureInterestSeeds('u1')
    expect(contentHash(db.rows[0].content)).toBe(contentHash(edited(PREV.young)))
    expect(db.audits.filter((a) => a.action === 'INTEREST_SEED_UPDATED')).toEqual([])
  })
})

describe('Start again from the new wording', () => {
  it('replaces the edited draft 1, keeps the old words in the audit row', async () => {
    db.rows = [draft1('YOUNG', edited(PREV.young), { revision: 4 })]
    seededBefore('young')
    expect(await restartFromNewWording('young', 'y1', 4, 'u1')).toBe(true)
    expect(contentHash(db.rows[0].content)).toBe(contentHash(SEEDS.young))
    expect(db.rows[0].revision).toBe(5)
    const a = db.audits.find((x) => x.action === 'INTEREST_DRAFT_RESTARTED')!
    expect(contentHash(JSON.parse(a.details).replaced)).toBe(contentHash(edited(PREV.young)))
    expect(await canRestartFromNewWording('young')).toBe(false)
  })
  it('refuses if the draft changed since the page loaded', async () => {
    db.rows = [draft1('YOUNG', edited(PREV.young), { revision: 5 })]
    seededBefore('young')
    expect(await restartFromNewWording('young', 'y1', 4, 'u1')).toMatch(/changed since you opened it/)
    expect(db.rows[0].revision).toBe(5)
    expect(db.audits.map((a) => a.action)).toEqual(['INTEREST_SEEDED'])
  })
  it('refuses a save that lands in between (rolled back, not audited)', async () => {
    db.rows = [draft1('YOUNG', edited(PREV.young), { revision: 4 })]
    seededBefore('young')
    db.afterRead = () => { db.rows[0].revision = 5 }
    expect(await restartFromNewWording('young', 'y1', 4, 'u1')).toMatch(/changed since you opened it/)
    expect(db.audits.map((a) => a.action)).toEqual(['INTEREST_SEEDED'])
  })
  it('refuses once anything was published, or for another id', async () => {
    db.rows = [draft1('YOUNG', edited(PREV.young), { status: 'RETIRED', publishedAt: new Date() }), { ...draft1('YOUNG', edited(PREV.young)), id: 'y2', number: 2 }]
    expect(await restartFromNewWording('young', 'y2', 0, 'u1')).toMatch(/only works while draft 1/)
    db.rows = [draft1('YOUNG', edited(PREV.young))]
    expect(await restartFromNewWording('young', 'nope', 0, 'u1')).toMatch(/only works while draft 1/)
    expect(db.audits).toEqual([])
  })
})

describe('the button only for a draft that began from EARLIER words', () => {
  // A save in the editor, as saveDraft does it (no audit row).
  const save = (c: unknown) => { db.rows[0].content = JSON.parse(JSON.stringify(c)); db.rows[0].revision++ }
  const refused = async () => {
    const before = JSON.stringify(db.rows[0]); const n = db.audits.length
    expect(await restartFromNewWording('young', db.rows[0].id, db.rows[0].revision, 'u1')).toMatch(/already started from the new wording/)
    expect(JSON.stringify(db.rows[0])).toBe(before)
    expect(db.audits).toHaveLength(n)
  }
  it('empty site, then an edit: nothing shown, the action refuses', async () => {
    await ensureInterestSeeds('u1')
    db.rows = db.rows.filter((r) => r.kind === 'YOUNG')
    save(edited(SEEDS.young))
    expect(await canRestartFromNewWording('young')).toBe(false)
    await refused()
  })
  it('untouched old draft takes the new words, then an edit: nothing shown, refuses', async () => {
    db.rows = [draft1('YOUNG', PREV.young)]
    seededBefore('young')
    await ensureInterestSeeds('u1')
    save(edited(SEEDS.young))
    expect(await canRestartFromNewWording('young')).toBe(false)
    await refused()
  })
  it('edited old draft, started again, then edited: nothing shown, refuses', async () => {
    db.rows = [draft1('YOUNG', edited(PREV.young))]
    seededBefore('young')
    expect(await canRestartFromNewWording('young')).toBe(true)
    expect(await restartFromNewWording('young', 'y1', 0, 'u1')).toBe(true)
    save(edited(SEEDS.young))
    expect(await canRestartFromNewWording('young')).toBe(false)
    await refused()
  })
  it('edited old draft: shown (a SEEDED row from before hashes counts as the Dec 30 seed)', async () => {
    db.rows = [draft1('YOUNG', edited(PREV.young))]
    seededBefore('young')
    expect(await canRestartFromNewWording('young')).toBe(true)
  })
  it('no audit row to tell where it began: nothing shown', async () => {
    db.rows = [draft1('YOUNG', edited(PREV.young))]
    expect(await canRestartFromNewWording('young')).toBe(false)
    await refused()
  })
  it('a SEEDED row of an earlier, thrown-away draft 1 is outranked by the newest one', async () => {
    seededBefore('young')
    await ensureInterestSeeds('u1') // empty site again: seeded with the new hash
    db.rows = db.rows.filter((r) => r.kind === 'YOUNG')
    save(edited(SEEDS.young))
    expect(await canRestartFromNewWording('young')).toBe(false)
  })
})

describe('the words live since 44c7b8e (second seed, 11 questions)', () => {
  const PREV2 = { young: previousYoung2, coach: previousCoach2 }
  it('are listed as an earlier seed', () => {
    expect(PREVIOUS_SEED_HASHES.young).toContain(contentHash(previousYoung2))
    expect(PREVIOUS_SEED_HASHES.coach).toContain(contentHash(previousCoach2))
  })
  it('an untouched draft 1 with them takes the new words once', async () => {
    db.rows = [draft1('YOUNG', PREV2.young), draft1('COACH', PREV2.coach)]
    await ensureInterestSeeds('u1')
    expect(db.rows.map((r) => contentHash(r.content))).toEqual([contentHash(SEEDS.young), contentHash(SEEDS.coach)])
    await ensureInterestSeeds('u1')
    expect(db.audits.filter((a) => a.action === 'INTEREST_SEED_UPDATED')).toHaveLength(2)
  })
  it('an edited draft 1 that began from them (seeded by 44c7b8e, with its hash) keeps its words and gets the button', async () => {
    db.rows = [draft1('YOUNG', edited(PREV2.young), { revision: 2 })]
    db.audits.push({ action: 'INTEREST_SEED_UPDATED', entityType: 'InterestVersion', entityId: 'y1', details: JSON.stringify({ kind: 'young', number: 1, seed: contentHash(previousYoung2) }), at: 0 })
    await ensureInterestSeeds('u1')
    expect(contentHash(db.rows[0].content)).toBe(contentHash(edited(PREV2.young)))
    expect(await canRestartFromNewWording('young')).toBe(true)
    expect(await restartFromNewWording('young', 'y1', 2, 'u1')).toBe(true)
    expect(contentHash(db.rows[0].content)).toBe(contentHash(SEEDS.young))
  })
})

describe('11 and 10 questions side by side', () => {
  it('the new seeds have no typed question, 10 questions, and no seePage / skip', () => {
    for (const k of ['young', 'coach'] as const) {
      expect(SEEDS[k].questions).toHaveLength(10)
      expect(SEEDS[k].questions.some((q) => q.type === 'text')).toBe(false)
      expect(SEEDS[k].ui.seePage).toBeUndefined()
      expect(SEEDS[k].ui.skip).toBeUndefined()
    }
  })
  it('an edited 11-question draft stays valid and publishable; the 10-question one too', () => {
    for (const k of ['young', 'coach'] as const) {
      for (const c of [PREV[k], previousYoung2, edited(PREV[k]), SEEDS[k]]) {
        if ((c as { kind: string }).kind !== k) continue
        expect(contentProblems(c)).toEqual([])
        expect(editProblems(c as never)).toEqual([])
      }
    }
  })
  it('the editor accepts word changes on either, and never turns one into the other', () => {
    const intro = <T,>(c: T): T => ({ ...c, intro: (c as { intro: string }).intro + ' More.' })
    expect(editRefusal(PREV.young as never, intro(PREV.young))).toBeNull()
    expect(editRefusal(SEEDS.young, intro(SEEDS.young))).toBeNull()
    expect(editRefusal(PREV.young as never, SEEDS.young)).not.toBeNull()
    expect(editRefusal(SEEDS.young, PREV.young)).not.toBeNull()
  })
})
