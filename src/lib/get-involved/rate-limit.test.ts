import { describe, expect, it } from 'vitest'
import { createRateLimiter } from './rate-limit'

const MIN = 60_000

describe('createRateLimiter', () => {
  it('counts hits within the window and blocks over max', () => {
    const rl = createRateLimiter(100)
    expect(rl.hit('a', 2, MIN, 0)).toBe(false)
    expect(rl.hit('a', 2, MIN, 1)).toBe(false)
    expect(rl.hit('a', 2, MIN, 2)).toBe(true)
    expect(rl.hit('a', 2, MIN, MIN + 3)).toBe(false) // first two hits expired
  })

  it("a flood of junk keys past the cap does not reset a victim's count", () => {
    const cap = 5000
    const rl = createRateLimiter(cap)
    for (let i = 0; i < 3; i++) rl.hit('victim', 3, MIN, i)
    for (let i = 0; i < cap + 1; i++) rl.hit(`junk-${i}`, 3, MIN, 10)
    expect(rl.count('victim', 20)).toBe(3)
    expect(rl.hit('victim', 3, MIN, 20)).toBe(true) // still capped
    expect(rl.size()).toBeLessThanOrEqual(cap)
  })

  it('keeps memory bounded under many floods', () => {
    const cap = 1000
    const rl = createRateLimiter(cap)
    rl.hit('victim', 1, MIN, 0)
    rl.hit('victim', 1, MIN, 1)
    for (let i = 0; i < cap * 10; i++) rl.hit(`junk-${i}`, 1, MIN, 5)
    expect(rl.size()).toBeLessThanOrEqual(cap)
    expect(rl.hit('victim', 1, MIN, 6)).toBe(true)
  })

  it('evicts expired keys before live ones', () => {
    const rl = createRateLimiter(10)
    for (let i = 0; i < 10; i++) rl.hit(`old-${i}`, 5, 1000, 0)
    rl.hit('fresh', 5, MIN, 5000)
    expect(rl.size()).toBe(1)
    expect(rl.count('fresh', 5000)).toBe(1)
  })

  it('stores at most max + 1 timestamps per key', () => {
    const rl = createRateLimiter(10)
    for (let i = 0; i < 1000; i++) rl.hit('k', 2, MIN, i)
    expect(rl.count('k', 1000)).toBe(3)
  })
})

describe('createRateLimiter lockout', () => {
  it('locks at max failures for lockoutMs, then counts again from zero', () => {
    const rl = createRateLimiter(100)
    expect(rl.fail('k', 3, MIN, 10 * MIN, 0)).toBe(false)
    expect(rl.fail('k', 3, MIN, 10 * MIN, 1)).toBe(false)
    expect(rl.locked('k', 2)).toBe(false)
    expect(rl.fail('k', 3, MIN, 10 * MIN, 2)).toBe(true)
    expect(rl.locked('k', 2)).toBe(true)
    expect(rl.fail('k', 3, MIN, 10 * MIN, 3)).toBe(true) // still locked; does not extend it
    expect(rl.locked('k', 2 + 10 * MIN - 1)).toBe(true)
    expect(rl.locked('k', 2 + 10 * MIN)).toBe(false)
    expect(rl.fail('k', 3, MIN, 10 * MIN, 2 + 10 * MIN)).toBe(false)
  })

  it('keeps a locked key past its window, then sweeps it once the lock ends', () => {
    const rl = createRateLimiter(2)
    rl.fail('locked', 1, MIN, 10 * MIN, 0)
    rl.hit('a', 5, MIN, 0)
    rl.hit('b', 5, MIN, 2 * MIN) // window of 'a' passed: 'a' is swept, 'locked' is kept
    expect(rl.locked('locked', 2 * MIN)).toBe(true)
    expect(rl.count('a', 2 * MIN)).toBe(0)
    rl.hit('c', 5, MIN, 11 * MIN)
    rl.hit('d', 5, MIN, 11 * MIN)
    expect(rl.locked('locked', 11 * MIN)).toBe(false)
    expect(rl.size()).toBeLessThanOrEqual(2)
  })

  it('clear forgets a key', () => {
    const rl = createRateLimiter(10)
    rl.fail('k', 1, MIN, MIN, 0)
    rl.clear('k')
    expect(rl.locked('k', 1)).toBe(false)
    expect(rl.size()).toBe(0)
  })
})
