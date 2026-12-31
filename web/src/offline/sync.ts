// What moves between the server and the OfflineStore: the outbox, the resume
// lookup, and keeping the kept shelf and covers current (LYCM-180). The
// counterpart of the Android app's offline_sync.dart, with the same rules.

import {
  ApiError,
  getBook,
  getPosition,
  listLibrary,
  putPosition,
  setBookFinished,
} from '@/api/client'
import { getDeviceId } from '@/api/device'
import { apiFetch } from '@/api/http'
import type { Book, Position } from '@/api/types'
import { StorageError } from './db'
import { latest, type FinishedMark, type KnownPosition, type OfflineStore } from './store'

/** Counts and statuses only: no tokens, no titles. */
function log(message: string): void {
  console.info(`[lyceum-offline] ${message}`)
}

/**
 * Keep something the server just sent. A full disk or a broken database must not
 * take that answer away from the reader, so a failed write is only reported.
 */
async function keep(what: string, write: Promise<void>): Promise<void> {
  try {
    await write
  } catch (err) {
    if (!(err instanceof StorageError)) throw err
    console.warn(`[lyceum-offline] could not keep the ${what}:`, err.message)
  }
}

/** What one flush did. `status` is the last refusal's HTTP status, if any. */
export interface FlushReport {
  sent: number
  dropped: number
  kept: number
  status: number | null
}

type Verdict = 'sent' | 'drop' | 'keep' | 'stop'

export const RESUME_BUDGET_MS = 2000

/** `work`, or a rejection once `ms` has passed. The work itself is not stopped. */
export function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('out of time')), ms)
  })
  return Promise.race([work, limit]).finally(() => clearTimeout(timer))
}

export class OfflineSync {
  /**
   * `isCurrent` is false once the session or server this was made for is no
   * longer the one in use. Asked before every send, so one user's queue is never
   * posted with another's credential, and before every save.
   */
  constructor(
    private readonly store: OfflineStore,
    private readonly isCurrent: () => boolean = () => true,
  ) {}

  // --- Outbox ------------------------------------------------------------------

  /** Send what is queued. `only` limits it to one book. */
  async flush(only?: number): Promise<FlushReport> {
    const report: FlushReport = { sent: 0, dropped: 0, kept: 0, status: null }
    const wanted = (id: number): boolean => only === undefined || id === only
    const turns = [...(await this.store.positions())]
      .filter(([id, known]) => wanted(id) && known.turn?.unsent)
      .map(([id]) => id)
    const marks = [...(await this.store.pendingFinished()).keys()].filter(wanted)
    if (turns.length + marks.length === 0) return report

    // Each entry is read again as it is sent: an earlier send can take long
    // enough for a later one to have been superseded.
    let stopped = false
    for (const id of turns) {
      if (stopped || !this.isCurrent()) break
      const { turn } = await this.store.positionsOf(id)
      if (!turn?.unsent) continue
      const verdict = await this.attempt(id, report, () =>
        putPosition({
          book_id: id,
          device_id: getDeviceId(),
          cfi: turn.cfi,
          progress: turn.progress,
          updated_at: turn.updatedAt,
        }),
      )
      if (!this.isCurrent()) break
      if (verdict === 'sent') await this.store.markTurnSent(id, turn)
      else if (verdict === 'drop') await this.store.dropPosition(id)
      else if (verdict === 'stop') stopped = true
    }
    for (const id of marks) {
      if (stopped || !this.isCurrent()) break
      const mark = (await this.store.pendingFinished()).get(id)
      if (mark) stopped = (await this.sendMark(id, mark, report)) === 'stop'
    }
    report.kept = turns.length + marks.length - report.sent - report.dropped
    log(
      `flush: sent=${report.sent} dropped=${report.dropped} kept=${report.kept} status=${report.status ?? '-'}`,
    )
    return report
  }

  /**
   * Queue a finished mark, then try to send it. True means the server refused it
   * for good and the shelf should go back to how it was; anything else is sent
   * already or will be later.
   */
  async markFinished(bookId: number, finished: boolean): Promise<boolean> {
    const mark = await this.store.queueFinished(bookId, finished)
    const report: FlushReport = { sent: 0, dropped: 0, kept: 0, status: null }
    const verdict = await this.sendMark(bookId, mark, report)
    log(`finished mark: status=${report.status ?? '-'} ${verdict}`)
    return verdict === 'drop'
  }

  private async sendMark(
    bookId: number,
    mark: FinishedMark,
    report: FlushReport,
  ): Promise<Verdict> {
    const verdict = await this.attempt(bookId, report, () => setBookFinished(bookId, mark.finished))
    if (!this.isCurrent()) return verdict
    if (verdict === 'sent') await this.store.settleFinished(bookId, mark)
    if (verdict === 'drop') await this.store.dropFinished(bookId)
    return verdict
  }

  private async attempt(
    bookId: number,
    report: FlushReport,
    send: () => Promise<unknown>,
  ): Promise<Verdict> {
    try {
      await send()
      report.sent++
      return 'sent'
    } catch (err) {
      // Unreachable, or something that is not this server answering.
      if (!(err instanceof ApiError)) return 'stop'
      report.status = err.status
      // A dead session keeps the queue: the same user signing in sends it.
      if (err.status === 401) return 'stop'
      // 400 would be refused forever. A deleted book is a 404 (a 500 for a
      // position on servers before LYCM-182), but a proxy in front of a stopped
      // server answers those too, so the server has to confirm it.
      const never =
        err.status === 400 ||
        ((err.status === 404 || err.status >= 500) && (await this.bookIsGone(bookId)))
      if (!never) return 'keep'
      report.dropped++
      return 'drop'
    }
  }

  private async bookIsGone(bookId: number): Promise<boolean> {
    try {
      if (!(await apiFetch('/healthz')).ok) return false
      await getBook(bookId)
      return false
    } catch (err) {
      return err instanceof ApiError && err.status === 404
    }
  }

  // --- Resume --------------------------------------------------------------------

  /**
   * Where to open a book: the server's answer if it arrives within the budget,
   * otherwise the latest position this device knows. A later answer is ignored,
   * so it can never move an open book.
   */
  async resumePosition(bookId: number, budgetMs = RESUME_BUDGET_MS): Promise<KnownPosition | null> {
    const before = (await this.store.positionsOf(bookId)).turn
    let answer: Position | null = null
    try {
      answer = await within(
        budgetMs,
        this.flush(bookId).then(() => getPosition(bookId, getDeviceId())),
      )
    } catch {
      // Too late, or no answer.
    }
    // "No position" from a server only differs from what the device knows when the
    // device holds something the server never got, so both fall through.
    if (answer && this.isCurrent() && !(await this.turnedSince(bookId, before))) {
      await this.store.saveServerPosition(bookId, {
        cfi: answer.cfi,
        progress: answer.progress,
        updatedAt: answer.updated_at,
      })
      return (await this.store.positionsOf(bookId)).server ?? null
    }
    return latest(await this.store.positionsOf(bookId))
  }

  private async turnedSince(bookId: number, before: KnownPosition | undefined): Promise<boolean> {
    return (await this.store.positionsOf(bookId)).turn?.learnedAt !== before?.learnedAt
  }

  // --- Shelf, resume points and covers -----------------------------------------------

  /**
   * `GET /library`, kept for next time.
   *
   * An answer the shelf was edited underneath (a mark sent, a book removed while
   * it was on the wire) is older than what is on screen, so it is asked again; if
   * that keeps happening the kept shelf, which has the edits, stands.
   */
  async fetchShelf(): Promise<Book[]> {
    for (let attempt = 1; ; attempt++) {
      const edits = this.store.shelfEdits
      const books = await listLibrary()
      if (!Array.isArray(books) || books.some((b) => typeof b?.id !== 'number')) {
        throw new Error('The library did not answer with a shelf.')
      }
      if (!this.isCurrent()) return books
      if (this.store.shelfEdits === edits) {
        await keep('shelf', this.store.saveLibrary(books))
        return this.store.overlayFinished(books).catch(() => books)
      }
      if (attempt === 3) {
        return (await this.store.readLibrary()) ?? this.store.overlayFinished(books)
      }
    }
  }

  /** Keep the server's resume point for every book the shelf says has moved. */
  async refreshResumePoints(books: Book[]): Promise<void> {
    const known = await this.store.positions()
    for (const { id, read_at: readAt } of books) {
      if (!readAt || known.get(id)?.server?.readAt === readAt) continue
      // With a turn still unsent, the server's answer is older news than what this
      // device already holds.
      const turn = known.get(id)?.turn
      if (turn?.unsent) continue
      if (!this.isCurrent()) return
      try {
        const answer = await getPosition(id, getDeviceId())
        // Nor if a page was turned while this was being asked.
        if (!answer || !this.isCurrent() || (await this.turnedSince(id, turn))) continue
        await this.store.saveServerPosition(id, {
          cfi: answer.cfi,
          progress: answer.progress,
          updatedAt: answer.updated_at,
          readAt,
        })
      } catch (err) {
        if (err instanceof ApiError) continue
        return
      }
    }
  }

  /**
   * Ask whether each kept cover changed; a cover can be replaced under the same
   * id. Resolves to the ids of those that did.
   */
  async revalidateCovers(): Promise<number[]> {
    const changed: number[] = []
    for (const id of await this.store.coverIds()) {
      if (!this.isCurrent()) break
      try {
        const kept = await this.store.readCover(id)
        if (!kept) continue
        if ((await this.fetchCover(id, kept.lastModified)) !== null) changed.push(id)
      } catch {
        break
      }
    }
    return changed
  }

  /**
   * Fetch a cover and keep it. Null when there is no newer picture: unchanged,
   * refused, or a page that is not a picture. A 404 is left alone, since a deleted
   * book is pruned with the shelf and a proxy says 404 too.
   */
  async fetchCover(bookId: number, since = ''): Promise<Blob | null> {
    const res = await apiFetch(`/books/${bookId}/cover`, {
      headers: since ? { 'If-Modified-Since': since } : {},
      cache: 'no-store',
    })
    const type = res.headers.get('content-type') ?? ''
    if (res.status !== 200 || !type.startsWith('image/')) return null
    const bytes = await res.arrayBuffer()
    if (this.isCurrent()) {
      const lastModified = res.headers.get('last-modified') ?? ''
      await keep('cover', this.store.saveCover(bookId, { bytes, type, lastModified }))
    }
    return new Blob([bytes], { type })
  }
}
