// The IndexedDB database behind offline reading in the desktop app (LYCM-180).
// Nothing here runs in the web build: only offline/session.ts opens a store, and
// only in the native shell.
//
// Every record is keyed by [server, user id] or [server, user id, book id], so
// one user's data on one server is a single key range.

const NAME = 'lyceum-offline'
const VERSION = 1
const OPEN_LIMIT_MS = 5000

export const USER_STORES = [
  'accounts',
  'library',
  'positions',
  'finished',
  'covers',
  'books',
  'bookInfo',
  'parts',
  'chunks',
] as const

/** `sessions` is keyed by server alone: which user's data is unlocked, and by what. */
export type StoreName = 'sessions' | (typeof USER_STORES)[number]

/** The device could not keep or read something. Never the network's fault. */
export class StorageError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : 'storage failed')
    this.name = 'StorageError'
  }
}

let opening: Promise<IDBDatabase> | null = null

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    // An open that never answers must not hold the app at its boot screen.
    const timer = setTimeout(() => reject(new Error('storage did not open')), OPEN_LIMIT_MS)
    const request = indexedDB.open(NAME, VERSION)
    request.onupgradeneeded = () => {
      for (const name of ['sessions', ...USER_STORES]) request.result.createObjectStore(name)
    }
    request.onerror = () => {
      clearTimeout(timer)
      reject(request.error ?? new Error('storage did not open'))
    }
    request.onsuccess = () => {
      clearTimeout(timer)
      const db = request.result
      // Closed underneath us (a newer app version, or the browser clearing
      // storage): the next use opens it again.
      db.onclose = () => (opening = null)
      db.onversionchange = () => {
        db.close()
        opening = null
      }
      resolve(db)
    }
  })
}

function database(): Promise<IDBDatabase> {
  opening ??= openDatabase().catch((err: unknown) => {
    opening = null
    throw err
  })
  return opening
}

export function ask<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('storage request failed'))
  })
}

/**
 * Run `work` in one transaction and resolve once it is committed. `work` may
 * await only {@link ask}; anything else lets the transaction close early.
 */
export async function transact<T>(
  names: StoreName[],
  mode: IDBTransactionMode,
  work: (store: (name: StoreName) => IDBObjectStore) => Promise<T>,
): Promise<T> {
  try {
    const tx = (await database()).transaction(names, mode)
    const committed = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error ?? new Error('storage transaction aborted'))
    })
    try {
      const result = await work((name) => tx.objectStore(name))
      await committed
      return result
    } catch (err) {
      committed.catch(() => {})
      try {
        tx.abort()
      } catch {
        // Already finished.
      }
      throw err
    }
  } catch (err) {
    throw err instanceof StorageError ? err : new StorageError(err)
  }
}

/** Everything whose key starts with `prefix`. Arrays sort after every id. */
export function under(...prefix: (string | number)[]): IDBKeyRange {
  return IDBKeyRange.bound(prefix, [...prefix, []])
}

/** Test seam: close the database so the next use opens it again. */
export async function __closeDatabase(): Promise<void> {
  const open = opening
  opening = null
  ;(await open?.catch(() => null))?.close()
}
