// The Check-in desk's calls to the server (SPEC P3-7 API). Fixed URLs (route handlers), so a queue made before
// a deploy still syncs after it. Every answer is turned into one of a few outcomes the desk knows how to show.
// Erased guests: the sync answer can't name them (the row is gone), so the desk downloads the full list again
// every FULL_REFRESH_EVERY syncs (about every two minutes) and replaces its copy.
import type { DeskOp, DeskSyncResponse } from '@/lib/event-plans/types'
import type { DeskSnapshotWire } from '@/lib/event-plans/desk-server'
import { DESK_MAX_OPS } from '@/lib/event-plans/desk'

export const FULL_REFRESH_EVERY = 6

export type NetOutcome<T> =
  | { kind: 'ok'; data: T }
  /** P3-7a: wipe this plan's list and queue before anything else. */
  | { kind: 'purge' }
  /** 401: the queue is kept; "Sign in again" returns to the desk. */
  | { kind: 'signed-out' }
  /** 404 without a purge (feature off, viewing as someone): keep everything, say the desk isn't available. */
  | { kind: 'unavailable' }
  /** No network, or the server didn't answer. */
  | { kind: 'offline' }
  /** 400: the oldest queued op can't be saved; 413/429/500: try again later. */
  | { kind: 'error'; status: number; message: string }

async function readJson(res: Response): Promise<Record<string, unknown>> {
  try {
    return (await res.json()) as Record<string, unknown>
  } catch {
    return {}
  }
}

async function call<T>(url: string, init: RequestInit): Promise<NetOutcome<T>> {
  let res: Response
  try {
    res = await fetch(url, { ...init, cache: 'no-store', credentials: 'same-origin' })
  } catch {
    return { kind: 'offline' }
  }
  if (res.status === 401) return { kind: 'signed-out' }
  // A redirect to the sign-in page (stale cookie) means the same thing.
  if (res.redirected && new URL(res.url).pathname.startsWith('/login')) return { kind: 'signed-out' }
  const body = await readJson(res)
  if (res.status === 404) return body.purge === true ? { kind: 'purge' } : { kind: 'unavailable' }
  if (!res.ok) {
    if (res.status >= 500 && res.status !== 501) return { kind: 'offline' }
    return { kind: 'error', status: res.status, message: typeof body.error === 'string' ? body.error : 'Something went wrong' }
  }
  if (body.purge === true) return { kind: 'purge' }
  return { kind: 'ok', data: body as T }
}

export function fetchDeskSnapshot(planId: string): Promise<NetOutcome<DeskSnapshotWire>> {
  return call<DeskSnapshotWire>(`/api/event-plans/${encodeURIComponent(planId)}/desk`, { method: 'GET' })
}

/**
 * Sends up to DESK_MAX_OPS queued ops (in queue order) and asks for the changes since `cursor`.
 * A `purge` answer still means the ops it carried were acknowledged by the server (accepted up to the purge moment).
 */
export function postDeskSync(
  planId: string,
  body: { deviceId: string; cursor: number | null; ops: DeskOp[] }
): Promise<NetOutcome<DeskSyncResponse>> {
  return call<DeskSyncResponse>(`/api/event-plans/${encodeURIComponent(planId)}/desk/sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, ops: body.ops.slice(0, DESK_MAX_OPS) }),
  })
}

/** Is the browser online? (navigator.onLine is only a hint; a failed fetch is the real answer.) */
export function looksOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine !== false
}

/**
 * Make sure the service worker is there (production only, the same call as install-prompt.tsx) and ask it to keep
 * this page and the script files it loaded, so the desk opens offline after this first visit.
 */
export async function prepareOffline(): Promise<void> {
  if (process.env.NODE_ENV !== 'production' || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return
  try {
    const existing = await navigator.serviceWorker.getRegistration('/')
    if (!existing) await navigator.serviceWorker.register('/sw.js')
    const reg = await navigator.serviceWorker.ready
    const urls = performance
      .getEntriesByType('resource')
      .map((e) => e.name)
      .filter((u) => {
        try {
          const url = new URL(u)
          return url.origin === location.origin && url.pathname.startsWith('/_next/static/')
        } catch {
          return false
        }
      })
    reg.active?.postMessage({ type: 'desk-precache', page: location.pathname, urls })
  } catch {
    /* offline support is a bonus; the desk still works online */
  }
}
