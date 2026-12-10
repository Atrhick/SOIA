import { describe, expect, it } from 'vitest'
import { LOCKOUT_MS, MAX_ATTEMPTS, MAX_KEY_LENGTH, WINDOW_MS, createLoginLimiter, loginKey } from './login-rate-limit'

const MIN = 60_000

describe('loginKey', () => {
  it('trims, lowercases and caps at 254 characters', () => {
    expect(loginKey('  Coach@Example.COM ')).toBe('coach@example.com')
    expect(loginKey('a'.repeat(10_000)).length).toBe(MAX_KEY_LENGTH)
    expect(loginKey(undefined)).toBe('')
  })
})

describe('login limiter', () => {
  it('keeps the rule: 5 failures in 15 minutes, then a 15-minute lockout', () => {
    expect([MAX_ATTEMPTS, WINDOW_MS, LOCKOUT_MS]).toEqual([5, 15 * MIN, 15 * MIN])
    const l = createLoginLimiter(100)
    for (let i = 0; i < 4; i++) l.recordFailedAttempt('a@x.com', i * MIN)
    expect(l.isRateLimited('a@x.com', 4 * MIN)).toBe(false) // 4 failures: still allowed
    l.recordFailedAttempt('a@x.com', 4 * MIN) // the 5th locks
    expect(l.isRateLimited('a@x.com', 4 * MIN)).toBe(true)
    expect(l.isRateLimited('a@x.com', 4 * MIN + LOCKOUT_MS - 1)).toBe(true)
    expect(l.isRateLimited('a@x.com', 4 * MIN + LOCKOUT_MS)).toBe(false)
    // After the lockout the count starts again: one more failure does not lock.
    l.recordFailedAttempt('a@x.com', 4 * MIN + LOCKOUT_MS)
    expect(l.isRateLimited('a@x.com', 4 * MIN + LOCKOUT_MS)).toBe(false)
  })

  it('failures spread over more than 15 minutes do not lock', () => {
    const l = createLoginLimiter(100)
    for (let i = 0; i < 10; i++) l.recordFailedAttempt('a@x.com', i * 4 * MIN) // one every 4 minutes
    expect(l.isRateLimited('a@x.com', 40 * MIN)).toBe(false)
  })

  it('the same address in another case or with spaces shares one count', () => {
    const l = createLoginLimiter(100)
    const forms = ['A@x.com', ' a@x.com', 'a@X.COM ', 'a@x.com', '\ta@x.com']
    forms.forEach((f, i) => l.recordFailedAttempt(f, i))
    expect(l.isRateLimited('a@x.com', 10)).toBe(true)
    expect(l.size()).toBe(1)
  })

  it('a successful sign-in clears the count', () => {
    const l = createLoginLimiter(100)
    for (let i = 0; i < 4; i++) l.recordFailedAttempt('a@x.com', i)
    l.clearAttempts('A@x.com')
    l.recordFailedAttempt('a@x.com', 10)
    expect(l.isRateLimited('a@x.com', 10)).toBe(false)
  })

  it('a flood of made-up emails stays under the cap and never frees a locked account', () => {
    const cap = 1000
    const l = createLoginLimiter(cap)
    for (let i = 0; i < 5; i++) l.recordFailedAttempt('victim@x.com', i)
    for (let i = 0; i < cap * 20; i++) l.recordFailedAttempt(`junk-${i}-${'z'.repeat(300)}@x.com`, 10)
    expect(l.size()).toBeLessThanOrEqual(cap)
    expect(l.isRateLimited('victim@x.com', 20)).toBe(true)
  })

  it('expired keys are swept', () => {
    const l = createLoginLimiter(10)
    for (let i = 0; i < 10; i++) l.recordFailedAttempt(`old-${i}@x.com`, 0)
    l.recordFailedAttempt('new@x.com', WINDOW_MS + 1)
    expect(l.size()).toBe(1)
  })
})
