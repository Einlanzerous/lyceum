// What the reader page needs, from the device when it keeps books (the desktop
// app, LYCM-180) and straight from the server when it does not.

import {
  ApiError,
  getBook,
  getPosition,
  putPosition,
  putPositionKeepalive,
  setBookFinished,
} from '@/api/client'
import { getDeviceId } from '@/api/device'
import { apiFetch } from '@/api/http'
import type { PositionInput } from '@/api/types'
import { createPositionSync, type PositionSync } from '@/reader/sync'
import type { RelocateInfo } from '@/reader/useReader'
import { StorageError } from './db'
import { currentOffline, type OfflineSession } from './session'
import { RESUME_BUDGET_MS, within } from './sync'

/** A book's bytes. On the desktop, opening a book downloads it. */
export async function loadBookFile(bookId: number): Promise<ArrayBuffer> {
  const offline = currentOffline()
  if (offline) {
    try {
      await offline.downloads.ensure(bookId)
      const bytes = await offline.store.readBookFile(bookId)
      if (bytes) return bytes
      throw new StorageError(new Error('the downloaded file is missing'))
    } catch (err) {
      if (err instanceof ApiError) throw new Error(`could not load book (${err.status})`)
      if (!(err instanceof StorageError)) throw err
      // A full disk must not stop somebody reading while the server answers.
      console.warn('[lyceum-offline] reading without a kept copy:', err.message)
    }
  }
  // Through apiFetch, not bare fetch: the EPUB is a gated route (LYCM-801) and
  // the Wails shell calls it cross-origin, where only the bearer header travels.
  const res = await apiFetch(`/books/${bookId}/file`)
  if (!res.ok) throw new Error(`could not load book (${res.status})`)
  return res.arrayBuffer()
}

/** Whether the reader has marked the book read. */
export async function isBookFinished(bookId: number): Promise<boolean> {
  const kept = await currentOffline()
    ?.store.readBook(bookId)
    .catch(() => null)
  return (kept ?? (await getBook(bookId))).finished === true
}

/**
 * Mark a book read or unread. With no signal the desktop app keeps the mark and
 * sends it later. Rejects only when the mark did not and will not take.
 */
export async function saveFinished(bookId: number, finished: boolean): Promise<void> {
  const offline = currentOffline()
  if (offline) {
    let refused: boolean
    try {
      refused = await offline.sync.markFinished(bookId, finished)
    } catch {
      // Storage failed: send it the way a build without storage does.
      return setBookFinished(bookId, finished)
    }
    if (refused) throw new Error('The library refused the change.')
    void offline.flush()
    return
  }
  return setBookFinished(bookId, finished)
}

export function openPositionSync(bookId: number): PositionSync {
  const offline = currentOffline()
  return offline
    ? createOfflinePositionSync(bookId, offline)
    : createPositionSync(bookId, { putKeepalive: putPositionKeepalive })
}

/**
 * Position sync with an outbox: every turn is written to the device as it
 * happens, then sent. Sending waits for a quiet moment; writing does not.
 */
export function createOfflinePositionSync(
  bookId: number,
  offline: OfflineSession,
  debounceMs = 1000,
): PositionSync {
  let timer: ReturnType<typeof setTimeout> | undefined
  // The latest turn made here, until the server is known to have it.
  let turn: { position: PositionInput; written: Promise<boolean> } | null = null

  async function send(): Promise<void> {
    clearTimeout(timer)
    const sending = turn
    if (!sending) return
    if (await sending.written) {
      await offline.flush()
      const queued = await offline.store.positionsOf(bookId).catch(() => null)
      if (queued?.turn?.unsent) return
    } else {
      try {
        await putPosition(sending.position)
      } catch {
        return
      }
    }
    if (turn === sending) turn = null
  }

  return {
    async restore() {
      try {
        return (await offline.sync.resumePosition(bookId))?.cfi ?? null
      } catch (err) {
        // Without the server's answer the book would open at its start, and the
        // next page turn would overwrite the real place.
        console.warn('[lyceum-offline] could not look up the place on the device:', err)
        return within(RESUME_BUDGET_MS, getPosition(bookId, getDeviceId())).then(
          (position) => position?.cfi ?? null,
          () => null,
        )
      }
    },

    schedule({ cfi, progress }: RelocateInfo) {
      const at = new Date().toISOString()
      const written = offline.store.recordTurn(bookId, { cfi, progress, at }).then(
        () => true,
        (err: unknown) => {
          console.warn('[lyceum-offline] could not keep a page turn:', err)
          return false
        },
      )
      const position = { book_id: bookId, device_id: getDeviceId(), cfi, progress, updated_at: at }
      turn = { position, written }
      clearTimeout(timer)
      timer = setTimeout(() => void send(), debounceMs)
    },

    flush: send,

    // The page may be gone before an answer arrives, so the turn stays queued;
    // sending it twice is harmless.
    flushOnUnload() {
      if (turn && offline.isCurrent()) putPositionKeepalive(turn.position)
    },

    dispose() {
      clearTimeout(timer)
    },
  }
}
