import { beforeEach, describe, expect, it, vi } from 'vitest'

const st = vi.hoisted(() => ({ session: null as null | { user: Record<string, unknown> }, settings: {} as Record<string, unknown> }))
const db = vi.hoisted(() => ({ auditLog: { create: vi.fn() } }))
vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => st.session) }))
vi.mock('@/lib/prisma', () => ({ prisma: db, default: db }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/coach-path/safety-page-server', () => ({
  updateCoachPathSettings: vi.fn(async (fn: (s: Record<string, unknown>) => Record<string, unknown> | string) => {
    const r = fn({ ...st.settings })
    if (typeof r !== 'string') st.settings = r
    return r
  }),
}))

import { publishSafetyPage, saveSafetyPage, unpublishSafetyPage } from './safety-page'
import { DEFAULT_SAFETY_TEXT } from '@/lib/coach-path/safety-page'

const as = (role: string, extra: Record<string, unknown> = {}) => { st.session = { user: { id: 'u1', role, ...extra } } }
const FIELDS = { text: DEFAULT_SAFETY_TEXT, contactName: 'Sam Safe', contactPhone: '555-201-3344', backupName: 'Bea Backup', backupPhone: '555-201-9988' }
const page = () => st.settings.safetyPage as Record<string, unknown>

beforeEach(() => { vi.clearAllMocks(); st.settings = { courseId: 'course-1' } })

describe('safety page actions', () => {
  it('only an admin on their own login', async () => {
    as('SUB_ADMIN'); expect((await saveSafetyPage(FIELDS)).ok).toBe(false)
    as('COACH'); expect((await publishSafetyPage(true)).ok).toBe(false)
    as('ADMIN', { isImpersonating: true }); expect((await saveSafetyPage(FIELDS)).ok).toBe(false)
    expect(st.settings.safetyPage).toBeUndefined()
  })
  it("saves a draft and keeps the course choice; can't publish without contacts or the approval tick", async () => {
    as('ADMIN')
    expect(await saveSafetyPage({ ...FIELDS, contactName: '', contactPhone: '' })).toMatchObject({ ok: true })
    expect(st.settings.courseId).toBe('course-1')
    const r = await publishSafetyPage(true)
    expect(r).toMatchObject({ ok: false, problems: ["Add the safety contact's name.", "Add the safety contact's phone number."] })
    await saveSafetyPage(FIELDS)
    expect((await publishSafetyPage(false)).ok).toBe(false)
    expect(page().publishedAt).toBeNull()
    expect(await publishSafetyPage(true)).toMatchObject({ ok: true })
    expect(page().publishedAt).toBeTruthy()
    expect(db.auditLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: 'SAFETY_PAGE_PUBLISHED' }) })
  })
  it('a published page must stay complete; unpublish keeps the text', async () => {
    as('ADMIN')
    await saveSafetyPage(FIELDS); await publishSafetyPage(true)
    expect(await saveSafetyPage({ ...FIELDS, backupPhone: '' })).toMatchObject({ ok: false })
    expect(page().backupPhone).toBe('555-201-9988')
    expect(await unpublishSafetyPage()).toMatchObject({ ok: true })
    expect(page().publishedAt).toBeNull()
    expect(page().contactName).toBe('Sam Safe')
  })
})
