/**
 * In-memory rate limiter (per instance, same approach as login). Pure: no database, no Next imports,
 * so it can be tested directly. server.ts re-exports `rateLimited` from the shared instance.
 *
 * Memory stays bounded: at most `maxKeys` keys, and each key keeps at most `max + 1` timestamps
 * (enough to answer "over the limit?"). When a new key pushes the map past `maxKeys` we never wipe
 * everything (that let 5001 junk keys reset a victim's caps). Instead:
 *   1. drop keys whose window has passed (they no longer count anyway);
 *   2. if still over, drop the keys with the FEWEST hits first, oldest first among equals, down to
 *      90% of the cap (the slack keeps this from running on every request).
 * So a flood of one-hit junk keys evicts other one-hit keys, never a key that is close to or over
 * its limit; to push out a key with n hits an attacker needs thousands of keys with at least n hits.
 *
 * Lockout (used by the login limiter, src/lib/login-rate-limit.ts): `fail` records a hit and, once a key has
 * `max` hits inside `windowMs`, locks it for `lockoutMs` (`locked` says so). A locked key is kept until its lock
 * ends, even after its window has passed, and is evicted last.
 */

type Entry = { times: number[]; windowMs: number; lockedUntil?: number }

export type RateLimiter = {
  /** Records a hit for `key`; true when it is over `max` hits within `windowMs`. */
  hit: (key: string, max: number, windowMs: number, now?: number) => boolean
  /** Hits still counted for `key` (for tests and diagnostics). */
  count: (key: string, now?: number) => number
  /**
   * Records a failure for `key`. When that makes `max` failures within `windowMs`, the key is locked for
   * `lockoutMs` from now (its count starts again after the lock). True when the key is now locked.
   */
  fail: (key: string, max: number, windowMs: number, lockoutMs: number, now?: number) => boolean
  /** True while `key` is locked by `fail`. */
  locked: (key: string, now?: number) => boolean
  /** Forgets `key` (e.g. after a successful sign-in). */
  clear: (key: string) => void
  size: () => number
}

export function createRateLimiter(maxKeys = 5000): RateLimiter {
  const entries = new Map<string, Entry>()
  const target = Math.max(1, Math.floor(maxKeys * 0.9))

  const live = (e: Entry, now: number) => e.times.filter((t) => now - t < e.windowMs)
  const isLocked = (e: Entry, now: number) => e.lockedUntil !== undefined && now < e.lockedUntil

  function evict(now: number) {
    // 1. Expired keys.
    for (const [k, e] of Array.from(entries)) {
      const last = e.times[e.times.length - 1]
      if ((last === undefined || now - last >= e.windowMs) && !isLocked(e, now)) entries.delete(k)
    }
    if (entries.size <= maxKeys) return
    // 2. Fewest live hits first; Map order is insertion order, and the sort is stable, so oldest first among equals.
    // Locked keys rank above everything, so a flood can't free a locked account.
    const ranked = Array.from(entries).map(([k, e], i) => ({ k, n: isLocked(e, now) ? Infinity : live(e, now).length, i }))
    ranked.sort((a, b) => a.n - b.n || a.i - b.i)
    for (const r of ranked) {
      if (entries.size <= target) break
      entries.delete(r.k)
    }
  }

  return {
    hit(key, max, windowMs, now = Date.now()) {
      const prev = entries.get(key)
      const times = prev ? prev.times.filter((t) => now - t < windowMs) : []
      times.push(now)
      // Only the newest max + 1 hits matter for the answer.
      if (times.length > max + 1) times.splice(0, times.length - (max + 1))
      if (prev) {
        prev.times = times
        prev.windowMs = windowMs
      } else {
        entries.set(key, { times, windowMs })
        if (entries.size > maxKeys) evict(now)
      }
      return times.length > max
    },
    count(key, now = Date.now()) {
      const e = entries.get(key)
      return e ? live(e, now).length : 0
    },
    fail(key, max, windowMs, lockoutMs, now = Date.now()) {
      const prev = entries.get(key)
      if (prev && isLocked(prev, now)) return true
      const times = prev ? prev.times.filter((t) => now - t < windowMs) : []
      times.push(now)
      if (times.length > max) times.splice(0, times.length - max)
      const lock = times.length >= max
      // A lock starts the count again: after it ends the key gets `max` fresh tries (as the old login limiter did).
      entries.set(key, { times: lock ? [] : times, windowMs, lockedUntil: lock ? now + lockoutMs : undefined })
      if (!prev && entries.size > maxKeys) evict(now)
      return lock
    },
    locked(key, now = Date.now()) {
      const e = entries.get(key)
      return !!e && isLocked(e, now)
    },
    clear(key) {
      entries.delete(key)
    },
    size: () => entries.size,
  }
}
