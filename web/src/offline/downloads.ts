// Getting a book's file onto the device and keeping it current (LYCM-180). The
// counterpart of the Android app's book_downloads.dart.
//
// One difference: Android holds a replaced file back while the reader has the
// book open. Here the reader works from a copy in memory, so a newer file goes
// straight into place and the open book does not notice.

import { ApiError, readError } from '@/api/client'
import { apiFetch } from '@/api/http'
import { StorageError } from './db'
import { opensAsZip } from './epubCheck'
import type { OfflineStore } from './store'

/** The transfer finished but what arrived does not open as a book. */
export class DamagedBookError extends Error {
  constructor() {
    super('The file that arrived is damaged.')
    this.name = 'DamagedBookError'
  }
}

/** The session this download belonged to ended, or its book was removed. */
export class DownloadAbandoned extends Error {
  constructor() {
    super('The download was stopped.')
    this.name = 'DownloadAbandoned'
  }
}

/** Sizes, times and outcomes only: no tokens, no titles. */
function log(message: string): void {
  console.info(`[lyceum-download] ${message}`)
}

/** Written in pieces of about this size, so an interruption loses little. */
const CHUNK_BYTES = 256 * 1024

export interface DownloadOptions {
  /** False once the session or server this was made for is no longer in use. */
  isCurrent?: () => boolean
  /** Waits between tries that got nowhere. A try that added bytes starts over. */
  retryDelaysMs?: number[]
  /** How long a transfer may go without a byte before it counts as dead. */
  stallLimitMs?: number
}

export class BookDownloads {
  private readonly isCurrent: () => boolean
  private readonly retryDelaysMs: number[]
  private readonly stallLimitMs: number

  private readonly running = new Map<number, Promise<void>>()
  /** Removed while a transfer for them was still running. */
  private readonly unwanted = new Set<number>()
  private revalidating: Promise<void> | null = null

  constructor(
    private readonly store: OfflineStore,
    options: DownloadOptions = {},
  ) {
    this.isCurrent = options.isCurrent ?? (() => true)
    this.retryDelaysMs = options.retryDelaysMs ?? [4000, 8000, 16_000]
    this.stallLimitMs = options.stallLimitMs ?? 30_000
  }

  /**
   * Have the book on this device, downloading it if it is not. Asking twice
   * waits on the same transfer.
   */
  async ensure(bookId: number): Promise<void> {
    // A transfer that was called off still has to end before another starts.
    while (this.unwanted.has(bookId)) await this.running.get(bookId)?.catch(() => {})
    if (await this.store.hasBook(bookId)) return
    await this.single(bookId, false)
  }

  /** Take the file off the device. The book, its place and anything unsent stay. */
  async remove(bookId: number): Promise<void> {
    if (this.running.has(bookId)) this.unwanted.add(bookId)
    await this.store.deleteBookFile(bookId)
  }

  /**
   * Ask whether each downloaded book's file changed, and fetch it again if so.
   * The folder watcher can replace a book's file under the same id.
   */
  revalidate(): Promise<void> {
    this.revalidating ??= this.revalidateAll().finally(() => (this.revalidating = null))
    return this.revalidating
  }

  private async revalidateAll(): Promise<void> {
    for (const id of await this.store.downloadedBookIds()) {
      if (!this.isCurrent()) return
      // Null: removed since the pass began, and asking would fetch it all over
      // again. Empty: the server gave no date, so there is nothing to compare.
      if (!(await this.store.bookStamp(id))) continue
      try {
        await this.single(id, true)
      } catch (err) {
        // This one book's trouble; the shelf decides whether it is gone.
        if (
          err instanceof ApiError ||
          err instanceof DamagedBookError ||
          err instanceof DownloadAbandoned
        ) {
          continue
        }
        // The network or the disk. The next refresh asks again.
        return
      }
    }
  }

  private wanted(bookId: number): boolean {
    return this.isCurrent() && !this.unwanted.has(bookId)
  }

  private single(bookId: number, refresh: boolean): Promise<void> {
    const running = this.running.get(bookId)
    if (running) return running
    const started = this.download(bookId, refresh).finally(() => {
      this.running.delete(bookId)
      this.unwanted.delete(bookId)
    })
    this.running.set(bookId, started)
    return started
  }

  private async download(bookId: number, refresh: boolean): Promise<void> {
    const began = Date.now()
    const held = async (): Promise<number> => (await this.store.part(bookId))?.length ?? 0
    // The most this download has had on the device. Measured against that, a
    // server that keeps starting over from zero is not mistaken for progress.
    let best = await held()
    let moved = false
    let fruitless = 0
    for (;;) {
      try {
        const size = await this.attempt(bookId, refresh)
        if (size !== null) log(`done: bytes=${size} ms=${Date.now() - began}`)
        return
      } catch (err) {
        const settled =
          err instanceof ApiError ||
          err instanceof DamagedBookError ||
          err instanceof DownloadAbandoned ||
          err instanceof StorageError
        const reached = settled ? best : await held()
        if (reached > best) {
          best = reached
          moved = true
          fruitless = 0
        }
        // With nothing received at all there is no signal to wait out, and the
        // reader should hear so now.
        if (settled || !moved || fruitless >= this.retryDelaysMs.length) {
          const why = err instanceof ApiError ? `status=${err.status}` : (err as Error).name
          log(`failed: ${why} bytes=${reached} ms=${Date.now() - began}`)
          throw err
        }
        const delay = this.retryDelaysMs[fruitless++]
        await new Promise((resolve) => setTimeout(resolve, delay))
        if (!this.wanted(bookId)) throw new DownloadAbandoned()
      }
    }
  }

  /** One request. Resolves to the size, or null if the copy held is still current. */
  private async attempt(bookId: number, refresh: boolean): Promise<number | null> {
    const store = this.store
    const part = await store.part(bookId)
    // Bytes that cannot be shown to belong to the file about to be sent could be
    // spliced onto a different one.
    let held = part?.lastModified ? part.length : 0

    const headers: Record<string, string> = {}
    const since = refresh ? await store.bookStamp(bookId) : null
    if (since) headers['If-Modified-Since'] = since
    if (held > 0) {
      // If-Range: the server sends the rest only if the file is still the one the
      // partial came from, and otherwise all of the new one.
      headers['Range'] = `bytes=${held}-`
      headers['If-Range'] = part!.lastModified
    }

    const transfer = new AbortController()
    // A link that is up but useless never closes the connection.
    let stall: ReturnType<typeof setTimeout> | undefined
    const alive = (): void => {
      clearTimeout(stall)
      stall = setTimeout(() => transfer.abort(new Error('The transfer stalled')), this.stallLimitMs)
    }
    try {
      alive()
      const response = await apiFetch(`/books/${bookId}/file`, {
        headers,
        signal: transfer.signal,
        // Kept here; a second copy in the WebView's cache would only go stale.
        cache: 'no-store',
      })
      alive()
      if (!this.wanted(bookId)) throw new DownloadAbandoned()

      if (response.status === 304) {
        await store.dropPart(bookId)
        return null
      }
      if (response.status === 416 && held > 0) {
        // A partial as long as the file. Start over.
        await store.dropPart(bookId)
        return await this.attempt(bookId, refresh)
      }
      if (!response.ok) throw await readError(response)

      let total: number | null
      if (response.status === 206) {
        const range = /^bytes (\d+)-\d+\/(\d+)$/.exec(response.headers.get('content-range') ?? '')
        if (held === 0 || !range || Number(range[1]) !== held) {
          await store.dropPart(bookId)
          throw new Error('Not the range that was asked for')
        }
        total = Number(range[2])
      } else {
        held = 0
        const length = response.headers.get('content-length')
        total = length ? Number(length) : null
        await store.startPart(bookId, response.headers.get('last-modified') ?? '')
      }

      const received = held + (await this.receive(bookId, response, alive))
      if (!this.wanted(bookId)) throw new DownloadAbandoned()
      if (total !== null && received < total) throw new Error('The transfer ended early')
      const bytes = await store.readPart(bookId)
      // Called off while that was read: its pieces are gone, not damaged.
      if (!this.wanted(bookId)) throw new DownloadAbandoned()
      if (bytes.length !== received || (total ?? received) !== received || !opensAsZip(bytes)) {
        await store.dropPart(bookId)
        throw new DamagedBookError()
      }
      await store.installPart(bookId, bytes)
      return received
    } finally {
      clearTimeout(stall)
      // Also ends a body nobody is going to read.
      transfer.abort()
    }
  }

  /** Write the body away piece by piece, keeping what arrived if it breaks off. */
  private async receive(bookId: number, response: Response, alive: () => void): Promise<number> {
    if (!response.body) return 0
    const reader = response.body.getReader()
    let waiting: Uint8Array[] = []
    let size = 0
    let received = 0
    const write = async (): Promise<void> => {
      if (size === 0) return
      const bytes = new Uint8Array(size)
      let at = 0
      for (const piece of waiting) {
        bytes.set(piece, at)
        at += piece.length
      }
      waiting = []
      size = 0
      await this.store.appendPart(bookId, bytes)
    }
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        alive()
        if (!this.wanted(bookId)) throw new DownloadAbandoned()
        waiting.push(value)
        size += value.length
        received += value.length
        if (size >= CHUNK_BYTES) await write()
      }
    } finally {
      if (this.wanted(bookId)) await write()
    }
    return received
  }
}
