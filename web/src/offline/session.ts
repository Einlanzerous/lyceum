// Whose offline data is open right now (LYCM-180).
//
// `currentOffline()` is null in the web build, when nobody is signed in, and when
// the device's storage does not work. Every caller then does what it did before
// offline reading existed.

import type { User } from '@/api/auth'
import { getServerUrl, isNativeShell } from '@/api/base'
import { getSessionToken, suppressUnauthorized } from '@/api/http'
import type { Book } from '@/api/types'
import { BookDownloads } from './downloads'
import { OfflineStore } from './store'
import { OfflineSync, within } from './sync'

const FIRST_RETRY_MS = 5000
const LONGEST_RETRY_MS = 5 * 60_000
/** How long signing out or leaving a server waits for the last send. */
const PARTING_BUDGET_MS = 3000

/** Offline reading is off, and why. The app carries on without it. */
function warn(what: string, err: unknown): void {
  console.warn(`[lyceum-offline] ${what}:`, err instanceof Error ? err.message : err)
}

/** One signed-in user's store, with a retry timer while something is unsent. */
export class OfflineSession {
  readonly sync: OfflineSync
  readonly downloads: BookDownloads
  private closed = false
  private timer: ReturnType<typeof setTimeout> | undefined
  private delay = FIRST_RETRY_MS
  private flushing: Promise<void> | null = null
  private again = false

  constructor(
    readonly store: OfflineStore,
    private readonly token: string,
  ) {
    const isCurrent = (): boolean => this.isCurrent()
    this.sync = new OfflineSync(store, isCurrent)
    this.downloads = new BookDownloads(store, { isCurrent })
  }

  isCurrent(): boolean {
    return !this.closed && getServerUrl() === this.store.server && getSessionToken() === this.token
  }

  /** Send what is queued. Never rejects; what is left is tried again on a timer. */
  flush(): Promise<void> {
    if (this.flushing) {
      // The running one may have looked at the queue before the latest turn.
      this.again = true
      return this.flushing
    }
    if (!this.isCurrent()) return Promise.resolve()
    clearTimeout(this.timer)
    this.flushing = this.sendAll()
    return this.flushing
  }

  private async sendAll(): Promise<void> {
    let unsent = true
    try {
      do {
        this.again = false
        await this.sync.flush()
        unsent = await this.store.hasUnsent()
      } while (this.again && this.isCurrent())
    } catch (err) {
      warn('could not read the queue', err)
    }
    // From the check above to here nothing is awaited, so a flush asked for now
    // starts its own round instead of joining one that is over.
    this.flushing = null
    if (!unsent) this.delay = FIRST_RETRY_MS
    if (!unsent || !this.isCurrent()) return
    this.timer = setTimeout(() => void this.flush(), this.delay)
    this.delay = Math.min(this.delay * 2, LONGEST_RETRY_MS)
  }

  /** Back in front, or back on a network: try now and start the backoff over. */
  resume(): void {
    this.delay = FIRST_RETRY_MS
    void this.flush()
  }

  /**
   * After a shelf refresh: send the queue, then bring resume points, covers and
   * downloaded files up to date. `onCoversChanged` gets the books whose cover did.
   */
  async upkeep(books: Book[], onCoversChanged: (ids: number[]) => void): Promise<void> {
    try {
      await this.flush()
      await this.sync.refreshResumePoints(books)
      const changed = await this.sync.revalidateCovers()
      if (changed.length > 0 && this.isCurrent()) onCoversChanged(changed)
      await this.downloads.revalidate()
    } catch (err) {
      // The next refresh does it again.
      warn('upkeep stopped', err)
    }
  }

  close(): void {
    this.closed = true
    clearTimeout(this.timer)
  }
}

let current: OfflineSession | null = null

/** The signed-in user's offline data, or null when there is none to use. */
export function currentOffline(): OfflineSession | null {
  return current?.isCurrent() ? current : null
}

/**
 * What is stored in place of the token: enough to tell that the credential held
 * now is the one the data was unlocked with.
 */
async function tokenMark(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

let listening = false
function listen(): void {
  if (listening) return
  listening = true
  window.addEventListener('online', () => currentOffline()?.resume())
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') currentOffline()?.resume()
  })
}

let askedToPersist = false
/** Without this the WebView may clear downloads when the disk runs low. */
async function askToPersist(): Promise<void> {
  if (askedToPersist) return
  askedToPersist = true
  try {
    const kept = await navigator.storage?.persist?.()
    if (!kept) warn('storage is not persistent', 'downloads could be cleared on a full disk')
  } catch (err) {
    warn('storage is not persistent', err)
  }
}

function open(store: OfflineStore, token: string): void {
  const same =
    current?.isCurrent() &&
    current.store.server === store.server &&
    current.store.userId === store.userId
  // Keep the open one: it may have a download running.
  if (same) return
  current?.close()
  current = new OfflineSession(store, token)
  listen()
  void askToPersist()
}

/** The account kept for the session this device holds, opening its data. */
export async function openKept(): Promise<User | null> {
  if (!isNativeShell()) return null
  const server = getServerUrl()
  const token = getSessionToken()
  try {
    const kept = await OfflineStore.unlocked(server, await tokenMark(token))
    if (!kept || server !== getServerUrl() || token !== getSessionToken()) return null
    open(kept.store, token)
    return kept.account
  } catch (err) {
    warn('nothing kept on this device can be read', err)
    return null
  }
}

/** The server just said who this session is: let it open that user's data. */
export async function rememberAccount(user: User): Promise<void> {
  if (!isNativeShell()) return
  const server = getServerUrl()
  const token = getSessionToken()
  try {
    const mark = await tokenMark(token)
    const moved = (): boolean => server !== getServerUrl() || token !== getSessionToken()
    if (moved()) return
    const store = new OfflineStore(server, user.id)
    await store.unlock(user, mark)
    if (!moved()) open(store, token)
  } catch (err) {
    warn('books will not be kept on this device', err)
  }
}

/** A session stopped working: what is kept stays, unopenable until sign-in. */
export function lockOffline(): void {
  if (!isNativeShell()) return
  current?.close()
  current = null
  OfflineStore.lock(getServerUrl()).catch((err: unknown) => warn('could not lock', err))
}

/** One try at sending the queue while the credential still works. */
export async function flushBeforeLeaving(): Promise<void> {
  const offline = currentOffline()
  if (!offline) return
  try {
    if (!(await offline.store.hasUnsent())) return
    await suppressUnauthorized(() => within(PARTING_BUDGET_MS, offline.sync.flush()))
  } catch {
    // One try is all it gets.
  }
}

/** Explicit sign-out: close the user's data and return what deletes it. */
export function closeOffline(): () => Promise<void> {
  const store = currentOffline()?.store
  current?.close()
  current = null
  return async () => {
    try {
      await store?.wipe()
    } catch (err) {
      warn('could not delete what was kept on this device', err)
    }
  }
}

/** This device has left `server`: delete everything kept for it. */
export async function forgetServer(server: string): Promise<void> {
  if (!isNativeShell() || !server) return
  if (current?.store.server === server) {
    current.close()
    current = null
  }
  try {
    await OfflineStore.wipeServer(server)
  } catch (err) {
    warn('could not delete what was kept for the old server', err)
  }
}
