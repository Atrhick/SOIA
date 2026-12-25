import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import { makeSchemaChecker, runSchemaProbes, SCHEMA_PROBES } from './schema-check'

const ok = () => Promise.resolve(null)
const fail = () => Promise.reject(new Error('column "sayAs" of relation "lms_courses" does not exist'))

describe('schema health check', () => {
  it('ok when every probe answers', async () => expect(await runSchemaProbes([ok, ok, ok])).toBe('ok'))
  it('behind when any probe fails', async () => expect(await runSchemaProbes([ok, fail, ok])).toBe('behind'))
  it('behind when a probe throws synchronously', async () => expect(await runSchemaProbes([() => { throw new Error('x') }])).toBe('behind'))
  it('behind when the database is too slow', async () => expect(await runSchemaProbes([() => new Promise((r) => setTimeout(r, 200))], 20)).toBe('behind'))
  it('only "ok" or "behind": no error text, table names or data', async () => {
    const r = await runSchemaProbes([() => Promise.resolve({ id: 'secret-row' }), fail])
    expect(r).toBe('behind')
    expect(JSON.stringify(r)).not.toMatch(/lms_courses|sayAs|secret|does not exist/)
  })
  it('cached for a minute, and callers arriving together share one run', async () => {
    let t = 0
    const probe = vi.fn(ok)
    const check = makeSchemaChecker([probe], { now: () => t })
    expect(await Promise.all([check(), check(), check()])).toEqual(['ok', 'ok', 'ok'])
    expect(probe).toHaveBeenCalledTimes(1)
    t = 30_000; await check(); expect(probe).toHaveBeenCalledTimes(1)
    t = 61_000; await check(); expect(probe).toHaveBeenCalledTimes(2)
  })
  it('a "behind" is cached too, then checked again', async () => {
    let t = 0, broken = true
    const check = makeSchemaChecker([() => (broken ? fail() : ok())], { now: () => t })
    expect(await check()).toBe('behind')
    broken = false
    expect(await check()).toBe('behind')
    t = 61_000
    expect(await check()).toBe('ok')
  })
  it('checks what ae63c06, the parent consent release, Release A and Release B added', () => expect(SCHEMA_PROBES.length).toBeGreaterThanOrEqual(10))
})
