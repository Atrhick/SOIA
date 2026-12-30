import { describe, expect, it, vi } from 'vitest'

// Package A (Pervis 2026-12-30): the approved role text as built-in defaults. Three live cases: no row, a saved field
// still in [placeholder] text, and text an admin really typed (kept). Terms stay append-only.
const { rows, fakeDb } = vi.hoisted(() => {
  const rows = [] as { id: string; role: string; version: number; body: string; createdById?: string | null; createdAt: Date }[]
  const fakeDb = {
    getInvolvedRoleTerms: {
      findFirst: async ({ where }: { where: { role: string } }) => rows.filter((r) => r.role === where.role).sort((a, b) => b.version - a.version)[0] ?? null,
      create: async ({ data }: { data: { role: string; version: number; body: string; createdById?: string | null } }) => {
        if (rows.some((r) => r.role === data.role && r.version === data.version)) throw new Error('unique')
        const row = { id: `t-${data.role}-${data.version}`, createdAt: new Date(), ...data }
        rows.push(row)
        return row
      },
    },
  }
  return { rows, fakeDb }
})
vi.mock('@/lib/prisma', () => ({ prisma: fakeDb, default: fakeDb }))

import { APPROVED_ROLE_TEXT } from './approved-role-text'
import { COACH_CALL_QUESTIONS, DEFAULT_ROLE_CONFIGS, GET_INVOLVED_ROLES, defaultTermsBody, roleConfigFromRow, roleDefaultsWritten, termsStillMatch } from './core'
import { ensureLiveTerms, getLiveTerms, saveTermsVersion } from './roles'
import { termsNotReady } from './terms-check'
import { parseTermsText } from './terms-format'

const APPROVED = ['COACH', 'AMBASSADOR', 'YOUTH_AMBASSADOR', 'VOLUNTEER'] as const
const UNWRITTEN = ['SERVICE_PROVIDER', 'COACH_SERVICE_PROVIDER', 'BUSINESS_AFFILIATE', 'RESOURCE_CENTER_OWNER', 'SPONSOR'] as const
const PH = /\[[^\]\n]{2,}\]/
const tx = fakeDb as never

describe('built-in defaults', () => {
  it('the four approved roles use the approved text, with no [placeholder] left', () => {
    for (const role of APPROVED) {
      const d = DEFAULT_ROLE_CONFIGS[role]
      expect(d.whoFor).toBe(APPROVED_ROLE_TEXT[role]!.whoFor)
      expect(d.orientationPoints).toEqual(APPROVED_ROLE_TEXT[role]!.orientationPoints)
      expect(defaultTermsBody(role)).toBe(APPROVED_ROLE_TEXT[role]!.terms)
      expect(termsNotReady(defaultTermsBody(role))).toBe(false)
      expect(roleDefaultsWritten(role)).toBe(true)
      expect([d.whoFor, ...d.orientationPoints, ...d.questions.map((q) => q.text), ...d.questions.flatMap((q) => q.choices)].some((t) => PH.test(t))).toBe(false)
    }
  })
  it('Coach keeps the three approved call questions', () => {
    expect(DEFAULT_ROLE_CONFIGS.COACH.questions.map((q) => q.text)).toEqual(COACH_CALL_QUESTIONS.map((q) => q.text))
  })
  it('Ambassador, Youth ambassador and Volunteer get the approved questions, the first a choice', () => {
    for (const role of ['AMBASSADOR', 'YOUTH_AMBASSADOR', 'VOLUNTEER'] as const) {
      const qs = DEFAULT_ROLE_CONFIGS[role].questions
      expect(qs).toEqual(APPROVED_ROLE_TEXT[role]!.questions)
      expect(qs.map((q) => q.type)).toEqual(['CHOICE', 'SHORT_TEXT', 'SHORT_TEXT'])
      expect(qs[0].choices).toHaveLength(4)
    }
    expect(DEFAULT_ROLE_CONFIGS.AMBASSADOR.questions[0].text).toBe('Where are you with a business idea?')
  })
  it('Volunteer is 18 and over by default; other ages and prices are unchanged', () => {
    expect(DEFAULT_ROLE_CONFIGS.VOLUNTEER.ageRanges).toEqual(['AGE_18_24', 'AGE_25_55', 'AGE_56_PLUS'])
    expect(DEFAULT_ROLE_CONFIGS.AMBASSADOR.ageRanges).toEqual(['AGE_18_24'])
    expect(DEFAULT_ROLE_CONFIGS.YOUTH_AMBASSADOR.ageRanges).toEqual(['UNDER_18'])
    expect([DEFAULT_ROLE_CONFIGS.COACH.priceCents, DEFAULT_ROLE_CONFIGS.COACH.billing]).toEqual([9900, 'ONE_TIME'])
    expect(DEFAULT_ROLE_CONFIGS.VOLUNTEER.billing).toBe('FREE')
  })
  it('the five unwritten roles stay Not ready (their terms and text are still placeholders)', () => {
    for (const role of UNWRITTEN) {
      expect(termsNotReady(defaultTermsBody(role))).toBe(true)
      expect(roleDefaultsWritten(role)).toBe(false)
    }
    expect(GET_INVOLVED_ROLES.length).toBe(APPROVED.length + UNWRITTEN.length)
  })
})

describe('saved Role Settings rows', () => {
  const placeholderRow = {
    label: 'Ambassador', whoFor: '[Who the ambassador role is for]', ageRanges: ['AGE_18_24', 'AGE_25_55'], active: true, priceCents: 0, billing: 'FREE',
    questions: [1, 2, 3].map((n) => ({ text: `[Ambassador question ${n}: being rewritten]`, type: 'SHORT_TEXT', choices: [] })),
    orientationPoints: ['[Key point 1 about the role]', '[Key point 2 about the role]'], orientationUrl: 'https://example.com/video',
  }
  it('no row: the approved defaults', () => {
    const c = roleConfigFromRow('AMBASSADOR', null)
    expect(c.whoFor).toBe(APPROVED_ROLE_TEXT.AMBASSADOR!.whoFor)
    expect(c.saved).toBe(false)
  })
  it('a saved field still in [placeholder] text takes the approved default, field by field; the rest of the row is kept', () => {
    const c = roleConfigFromRow('AMBASSADOR', placeholderRow)
    expect(c.whoFor).toBe(APPROVED_ROLE_TEXT.AMBASSADOR!.whoFor)
    expect(c.questions).toEqual(APPROVED_ROLE_TEXT.AMBASSADOR!.questions)
    expect(c.orientationPoints).toEqual(APPROVED_ROLE_TEXT.AMBASSADOR!.orientationPoints)
    expect(c.ageRanges).toEqual(['AGE_18_24', 'AGE_25_55'])
    expect(c.orientationUrl).toBe('https://example.com/video')
  })
  it('anything an admin really typed is kept, untouched', () => {
    const typed = { ...placeholderRow, whoFor: 'Our own words.', questions: [{ text: 'Our question?', type: 'SHORT_TEXT', choices: [] }, ...placeholderRow.questions.slice(1)], orientationPoints: ['Point we wrote'] }
    const c = roleConfigFromRow('AMBASSADOR', typed)
    expect(c.whoFor).toBe('Our own words.')
    expect(c.questions[0].text).toBe('Our question?')
    expect(c.questions[1].text).toBe(APPROVED_ROLE_TEXT.AMBASSADOR!.questions![1].text)
    expect(c.orientationPoints).toEqual(['Point we wrote'])
  })
  it('an open link: a prospect whose snapshot was taken with placeholder text sees the approved text', () => {
    const c = roleConfigFromRow('YOUTH_AMBASSADOR', { ...placeholderRow, label: 'Youth ambassador', whoFor: '[Who the youth ambassador role is for]' })
    expect(c.whoFor).toBe(APPROVED_ROLE_TEXT.YOUTH_AMBASSADOR!.whoFor)
  })
  it('a role without approved text keeps its placeholders (still Not ready)', () => {
    expect(roleConfigFromRow('SPONSOR', { whoFor: '[Who the sponsor / donor role is for]' }).whoFor).toBe('[Who the sponsor / donor role is for]')
  })
})

describe('live terms (append-only)', () => {
  const reset = () => { rows.length = 0 }
  it('no row: the approved text as version 0; the first acceptance saves it as version 1', async () => {
    reset()
    const live = await getLiveTerms('COACH')
    expect(live).toMatchObject({ id: null, version: 0, body: APPROVED_ROLE_TEXT.COACH!.terms })
    const bound = await ensureLiveTerms(tx, 'COACH')
    expect(bound).toMatchObject({ version: 1, body: APPROVED_ROLE_TEXT.COACH!.terms })
    expect(termsStillMatch(0, bound, defaultTermsBody('COACH'), true)).toBe(true)
  })
  it('a version 1 made from the old placeholder: the approved text shows, and acceptance saves version 2; version 1 is untouched', async () => {
    reset()
    rows.push({ id: 'old', role: 'AMBASSADOR', version: 1, body: '[Ambassador terms: expectations, code of conduct, refund policy. To be written.]', createdAt: new Date() })
    const live = await getLiveTerms('AMBASSADOR')
    expect(live).toMatchObject({ id: null, version: 1, body: APPROVED_ROLE_TEXT.AMBASSADOR!.terms })
    expect(termsNotReady(live.body)).toBe(false)
    const bound = await ensureLiveTerms(tx, 'AMBASSADOR')
    expect(bound).toMatchObject({ version: 2, body: APPROVED_ROLE_TEXT.AMBASSADOR!.terms })
    expect(rows.find((r) => r.id === 'old')!.body).toMatch(/To be written/)
    // The form sent version 1 (what was live); the bound row is version 2 with the text they read.
    expect(termsStillMatch(1, bound, defaultTermsBody('AMBASSADOR'), true)).toBe(true)
    // Once it is a real row, it is just the live version.
    expect(await getLiveTerms('AMBASSADOR')).toMatchObject({ id: bound.id, version: 2 })
  })
  it('terms an admin really wrote are kept and stay live', async () => {
    reset()
    rows.push({ id: 'typed', role: 'VOLUNTEER', version: 3, body: '## 1. Our terms\nWritten by us.', createdAt: new Date() })
    expect(await getLiveTerms('VOLUNTEER')).toMatchObject({ id: 'typed', version: 3, body: '## 1. Our terms\nWritten by us.' })
    expect(await ensureLiveTerms(tx, 'VOLUNTEER')).toMatchObject({ id: 'typed' })
  })
  it('never binds someone to text they did not read', () => {
    const approved = defaultTermsBody('AMBASSADOR')
    // They read real version 4; an admin then saved the built-in text as 5: refused.
    expect(termsStillMatch(4, { version: 5, body: approved }, approved, false)).toBe(false)
    // They read the built-in text as pending version 1; an admin saved different text as 2 meanwhile: refused.
    expect(termsStillMatch(1, { version: 2, body: 'Something else' }, approved, true)).toBe(false)
    // Old rule kept: version 0 submitted, the built-in text saved as 1.
    expect(termsStillMatch(0, { version: 1, body: approved }, approved)).toBe(true)
  })
  it('Role Settings save after a placeholder version: the new text becomes the next version; saving the built-in text unchanged adds nothing', async () => {
    reset()
    rows.push({ id: 'old', role: 'YOUTH_AMBASSADOR', version: 1, body: '[Youth ambassador terms: to be written]', createdAt: new Date() })
    expect(await saveTermsVersion(tx, 'YOUTH_AMBASSADOR', defaultTermsBody('YOUTH_AMBASSADOR'), 'admin')).toMatchObject({ id: null, version: 1 })
    expect(rows).toHaveLength(1)
    expect(await saveTermsVersion(tx, 'YOUTH_AMBASSADOR', '## 1. Edited\nOur words.', 'admin')).toMatchObject({ version: 2, body: '## 1. Edited\nOur words.' })
  })
  it('a role without approved text and a placeholder row stays Not ready', async () => {
    reset()
    rows.push({ id: 'ph', role: 'SPONSOR', version: 1, body: '[Sponsor / donor terms: to be written]', createdAt: new Date() })
    const live = await getLiveTerms('SPONSOR')
    expect(live.id).toBe('ph')
    expect(termsNotReady(live.body)).toBe(true)
  })
})

describe('how the approved terms display', () => {
  it('numbered headings in order, bullets and bold, and no ** left anywhere', () => {
    for (const role of APPROVED) {
      const blocks = parseTermsText(defaultTermsBody(role))
      const headings = blocks.filter((b) => b.kind === 'heading').map((b) => (b.kind === 'heading' ? b.spans.map((s) => s.text).join('') : ''))
      expect(headings.length).toBeGreaterThanOrEqual(8)
      headings.forEach((h, i) => expect(h.startsWith(`${i + 1}. `)).toBe(true))
      expect(blocks.some((b) => b.kind === 'bullets')).toBe(true)
      expect(JSON.stringify(blocks)).not.toContain('**')
      expect(JSON.stringify(blocks)).not.toMatch(/"text":"(## |- )/)
    }
    const coach = parseTermsText(defaultTermsBody('COACH'))
    const bolds = coach.flatMap((b) => (b.kind === 'bullets' ? b.items.flat() : [])).filter((s) => s.bold).map((s) => s.text)
    expect(bolds).toContain('Two adults, always.')
  })
  it('older plain-text terms keep their lines; a stray ** never shows', () => {
    expect(parseTermsText('1. Be kind.\n2. Stay safe.')).toEqual([{ kind: 'para', lines: [[{ text: '1. Be kind.' }], [{ text: '2. Stay safe.' }]] }])
    expect(JSON.stringify(parseTermsText('A **loose star'))).not.toContain('**')
  })
})
