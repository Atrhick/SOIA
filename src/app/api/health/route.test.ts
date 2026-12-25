import { describe, expect, it, vi } from 'vitest'

const { check } = vi.hoisted(() => ({ check: vi.fn() }))
vi.mock('@/lib/health/schema-check', () => ({ checkSchema: check }))

import { GET } from './route'

describe('/api/health', () => {
  it('ok', async () => {
    check.mockResolvedValueOnce('ok')
    const r = await GET()
    expect(await r.json()).toEqual({ version: expect.any(String), schema: 'ok' })
    expect(r.headers.get('cache-control')).toBe('no-store')
  })
  it('a crashing check still answers, as "behind", with nothing else', async () => {
    check.mockRejectedValueOnce(new Error('relation "lms_quiz_progress" does not exist'))
    const r = await GET()
    expect(r.status).toBe(200)
    const body = await r.json()
    expect(body).toEqual({ version: expect.any(String), schema: 'behind' })
    expect(JSON.stringify(body)).not.toMatch(/lms_quiz_progress|exist/)
  })
})
