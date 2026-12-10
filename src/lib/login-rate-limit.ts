/**
 * SEC-4: in-memory login limiter (per instance; switch to Redis for several instances). Pure, so it is tested
 * directly (login-rate-limit.test.ts); src/lib/auth.ts uses the shared instance below.
 *
 * 5 failed sign-ins for one email within 15 minutes lock that email for 15 minutes; a successful sign-in clears it.
 * The key is the typed email, trimmed, lowercased and cut to 254 characters (the longest valid address), and the
 * map is createRateLimiter's: at most MAX_KEYS keys, expired keys swept first, then the fewest-hit keys, never a
 * locked one first. Unknown emails fail cheaply (no password check), so without the cap and sweep a flood of
 * made-up addresses grew memory without bound.
 */

import { createRateLimiter } from './get-involved/rate-limit'

export const MAX_ATTEMPTS = 5
export const WINDOW_MS = 15 * 60 * 1000 // 15 minutes
export const LOCKOUT_MS = 15 * 60 * 1000 // 15 minutes after hitting the limit
export const MAX_KEY_LENGTH = 254
export const MAX_KEYS = 10_000

/** The limiter key for a typed email. */
export function loginKey(email: unknown): string {
  return String(email ?? '').trim().toLowerCase().slice(0, MAX_KEY_LENGTH)
}

export type LoginLimiter = {
  /** True while this email is locked out (check before touching the database). */
  isRateLimited: (email: unknown, now?: number) => boolean
  /** A failed sign-in (wrong password, unknown or inactive account). */
  recordFailedAttempt: (email: unknown, now?: number) => void
  /** A successful sign-in. */
  clearAttempts: (email: unknown) => void
  size: () => number
}

export function createLoginLimiter(maxKeys = MAX_KEYS): LoginLimiter {
  const rl = createRateLimiter(maxKeys)
  return {
    isRateLimited: (email, now = Date.now()) => rl.locked(loginKey(email), now),
    recordFailedAttempt: (email, now = Date.now()) => {
      rl.fail(loginKey(email), MAX_ATTEMPTS, WINDOW_MS, LOCKOUT_MS, now)
    },
    clearAttempts: (email) => rl.clear(loginKey(email)),
    size: () => rl.size(),
  }
}

/** The one instance the sign-in uses. */
export const loginLimiter = createLoginLimiter()
