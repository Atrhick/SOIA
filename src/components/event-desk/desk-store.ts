// The Check-in desk's storage on the device (SPEC P3-7 "On the device"). A small hand-written IndexedDB wrapper,
// no dependency. Database `nt-desk`, three stores:
//   snapshot  key `${userId}:${planId}`: the downloaded list (DeskSnapshot) + the ids of check-ins made here;
//   queue     auto key: { key, op } in order, the DeskOps not yet acknowledged by the server;
//   meta      `deviceId` (random, made once).
// A different user on the same device never reads another user's snapshot (the key holds the user id).
// clearDeskData() deletes all of it (sign-out, "Remove the guest list from this phone", a server purge).
import type { DeskOp, DeskSnapshot } from '@/lib/event-plans/types'
import type { DeskRosRow } from '@/lib/event-plans/desk'

const DB_NAME = 'nt-desk'
const DB_VERSION = 1
/** The service worker's desk cache names start with this (public/sw.js). */
const DESK_CACHE_PREFIX = 'nt-desk-'

export type StoredSnapshot = DeskSnapshot & {
  teamChannelHref?: string | null
  /** The event day's run of show, read-only (QA F10). Missing on a list stored before it was added. */
  runOfShow?: DeskRosRow[]
  /** opIds of check-ins made on this device by this person (a DESK user may undo only these). */
  myOpIds: string[]
  downloadedAt: string
}

type QueueRow = { seq?: number; key: string; op: DeskOp }

let dbPromise: Promise<IDBDatabase> | null = null

function hasIdb(): boolean {
  return typeof indexedDB !== 'undefined'
}

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error ?? new Error('aborted'))
  })
}

function openDb(): Promise<IDBDatabase> {
  if (!hasIdb()) return Promise.reject(new Error('This browser cannot store the guest list.'))
  if (dbPromise) return dbPromise
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, DB_VERSION)
    r.onupgradeneeded = () => {
      const db = r.result
      if (!db.objectStoreNames.contains('snapshot')) db.createObjectStore('snapshot')
      if (!db.objectStoreNames.contains('queue')) {
        const q = db.createObjectStore('queue', { keyPath: 'seq', autoIncrement: true })
        q.createIndex('key', 'key', { unique: false })
      }
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta')
    }
    r.onsuccess = () => {
      const db = r.result
      // Another tab deleting the database (sign-out) must not be blocked by this one.
      db.onversionchange = () => {
        db.close()
        dbPromise = null
      }
      resolve(db)
    }
    r.onerror = () => {
      dbPromise = null
      reject(r.error)
    }
  })
  return dbPromise
}

export const snapshotKey = (userId: string, planId: string) => `${userId}:${planId}`

// ---------- snapshot ----------

export async function getSnapshot(key: string): Promise<StoredSnapshot | null> {
  const db = await openDb()
  const tx = db.transaction('snapshot', 'readonly')
  const v = await req(tx.objectStore('snapshot').get(key))
  return (v as StoredSnapshot | undefined) ?? null
}

export async function putSnapshot(key: string, snap: StoredSnapshot): Promise<void> {
  const db = await openDb()
  const tx = db.transaction('snapshot', 'readwrite')
  tx.objectStore('snapshot').put(snap, key)
  await done(tx)
}

// ---------- queue ----------

export async function listQueue(key: string): Promise<DeskOp[]> {
  const db = await openDb()
  const tx = db.transaction('queue', 'readonly')
  const rows = (await req(tx.objectStore('queue').index('key').getAll(key))) as QueueRow[]
  return rows.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0)).map((r) => r.op)
}

export async function enqueue(key: string, op: DeskOp): Promise<void> {
  const db = await openDb()
  const tx = db.transaction('queue', 'readwrite')
  tx.objectStore('queue').add({ key, op } satisfies QueueRow)
  await done(tx)
}

/** Remove acknowledged ops (any outcome is final) and apply guest id changes to what is left, in one go. */
export async function settleQueue(key: string, ackedOpIds: string[], remap: Map<string, string>): Promise<void> {
  const acked = new Set(ackedOpIds)
  const db = await openDb()
  const tx = db.transaction('queue', 'readwrite')
  const store = tx.objectStore('queue')
  const rows = (await req(store.index('key').getAll(key))) as QueueRow[]
  for (const row of rows) {
    if (acked.has(row.op.opId)) {
      store.delete(row.seq as number)
    } else if (row.op.kind !== 'WALK_UP' && remap.has(row.op.guestId)) {
      store.put({ ...row, op: { ...row.op, guestId: remap.get(row.op.guestId) as string } })
    }
  }
  await done(tx)
}

// ---------- meta ----------

function randomId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  // Fallback (older browsers): RFC 4122 v4 from getRandomValues.
  const b = new Uint8Array(16)
  crypto.getRandomValues(b)
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

export const newId = randomId

export async function getDeviceId(): Promise<string> {
  const db = await openDb()
  const tx = db.transaction('meta', 'readwrite')
  const store = tx.objectStore('meta')
  const existing = (await req(store.get('deviceId'))) as string | undefined
  if (existing) {
    await done(tx)
    return existing
  }
  const id = randomId()
  store.put(id, 'deviceId')
  await done(tx)
  return id
}

// ---------- wipe ----------

/** Delete one plan's lists and queues on this device, for every person who used it here (a purge). */
export async function wipePlan(planId: string): Promise<void> {
  const db = await openDb()
  const tx = db.transaction(['snapshot', 'queue'], 'readwrite')
  const suffix = `:${planId}`
  const snaps = tx.objectStore('snapshot')
  const keys = (await req(snaps.getAllKeys())) as IDBValidKey[]
  for (const k of keys) if (String(k).endsWith(suffix)) snaps.delete(k)
  const q = tx.objectStore('queue')
  const rows = (await req(q.getAll())) as QueueRow[]
  for (const row of rows) if (row.key.endsWith(suffix)) q.delete(row.seq as number)
  await done(tx)
}

/**
 * Delete everything the desk keeps on this device: the IndexedDB database (lists, queues, device id) and the
 * service worker's desk page cache. Used at sign-out (header and the desk's own button). Never throws and never
 * takes more than ~2 seconds, so sign-out can't hang on it.
 */
export async function clearDeskData(): Promise<void> {
  const work = (async () => {
    try {
      if (dbPromise) {
        const db = await dbPromise.catch(() => null)
        db?.close()
        dbPromise = null
      }
      if (hasIdb()) {
        await new Promise<void>((resolve) => {
          const r = indexedDB.deleteDatabase(DB_NAME)
          r.onsuccess = () => resolve()
          r.onerror = () => resolve()
          r.onblocked = () => resolve()
        })
      }
    } catch {
      /* nothing stored */
    }
    try {
      if (typeof caches !== 'undefined') {
        const names = await caches.keys()
        await Promise.all(names.filter((n) => n.startsWith(DESK_CACHE_PREFIX)).map((n) => caches.delete(n)))
      }
    } catch {
      /* no cache API */
    }
  })()
  await Promise.race([work, new Promise<void>((resolve) => setTimeout(resolve, 2000))])
}
