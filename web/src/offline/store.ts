// What the desktop app keeps so it can work with no signal (LYCM-180): the
// counterpart of the Android app's offline_store.dart, with the same rules.
//
//  - Every change is a read-modify-write inside one transaction, so an
//    interrupted write leaves the previous record.
//  - Only `unlock` creates a user's record. A write that lands after a sign-out
//    has deleted it goes nowhere instead of bringing it back.

import type { User } from '@/api/auth'
import type { Book } from '@/api/types'
import { ask, transact, under, USER_STORES, type StoreName } from './db'

/** A position as this device knows it. */
export interface KnownPosition {
  cfi: string
  progress: number
  /** When the position was *made*. Sent to the server unchanged, however late. */
  updatedAt: string
  /** When this device found out about it. Never repeats, so it names the entry. */
  learnedAt: number
  /** A turn made here that the server has not taken yet. */
  unsent?: boolean
  /**
   * For a cached server answer: the shelf's `read_at` when it was asked for, so
   * it is only asked for again once the shelf says something moved.
   */
  readAt?: string
}

export interface BookPositions {
  turn?: KnownPosition
  server?: KnownPosition
}

/** A finished mark waiting to be sent. `seq` tells a later click from an earlier one. */
export interface FinishedMark {
  finished: boolean
  seq: number
}

export interface KeptCover {
  bytes: ArrayBuffer
  type: string
  lastModified: string
}

/** A book file still arriving. */
export interface Part {
  lastModified: string
  length: number
}

/** Whichever of the two this device learned last. */
export function latest(known: BookPositions | undefined): KnownPosition | null {
  const { turn, server } = known ?? {}
  if (!turn || !server) return turn ?? server ?? null
  return server.learnedAt > turn.learnedAt ? server : turn
}

let lastTick = 0
/** Microsecond-sized and strictly increasing, even within one millisecond. */
function tick(): number {
  lastTick = Math.max(lastTick + 1, Date.now() * 1000)
  return lastTick
}

export class OfflineStore {
  /**
   * Moves whenever this device edits the shelf itself (a mark the server took, a
   * book removed). A shelf asked for before such an edit may not know about it.
   */
  shelfEdits = 0

  constructor(
    readonly server: string,
    readonly userId: number,
  ) {}

  private get owner(): [string, number] {
    return [this.server, this.userId]
  }

  private key(bookId: number): [string, number, number] {
    return [this.server, this.userId, bookId]
  }

  /** The book ids that have a record in one of the per-book stores. */
  private async ids(store: IDBObjectStore): Promise<number[]> {
    const keys = await ask(store.getAllKeys(under(...this.owner)))
    return keys.map((k) => (k as [string, number, number])[2])
  }

  /** A change to this user's records; does nothing once they are gone. */
  private async change(
    names: StoreName[],
    work: (store: (name: StoreName) => IDBObjectStore) => Promise<void>,
  ): Promise<void> {
    await transact([...new Set<StoreName>([...names, 'accounts'])], 'readwrite', async (store) => {
      if ((await ask(store('accounts').getKey(this.owner))) !== undefined) await work(store)
    })
  }

  // --- Who the data belongs to -----------------------------------------------

  /** The store `mark` opens on `server`, with its account, or null. */
  static unlocked(
    server: string,
    mark: string,
  ): Promise<{ store: OfflineStore; account: User } | null> {
    return transact(['sessions', 'accounts'], 'readonly', async (store) => {
      const session = (await ask(store('sessions').get(server))) as
        { userId: number; mark: string } | undefined
      if (!session || session.mark !== mark) return null
      const account = (await ask(store('accounts').get([server, session.userId]))) as
        User | undefined
      return account ? { store: new OfflineStore(server, session.userId), account } : null
    })
  }

  /** Called only when the server has just said whose credential `mark` stands for. */
  async unlock(account: User, mark: string): Promise<void> {
    await transact(['sessions', 'accounts'], 'readwrite', async (store) => {
      store('accounts').put({ ...account }, this.owner)
      store('sessions').put({ userId: this.userId, mark }, this.server)
    })
  }

  /** A session stopped working: keep everything, open nothing. */
  static async lock(server: string): Promise<void> {
    await transact(['sessions'], 'readwrite', async (store) => {
      store('sessions').delete(server)
    })
  }

  /** Explicit sign-out: delete this user's data. */
  wipe(): Promise<void> {
    return OfflineStore.discard(this.server, under(...this.owner))
  }

  /** Server change: delete everything held for `server`. */
  static wipeServer(server: string): Promise<void> {
    return OfflineStore.discard(server, under(server))
  }

  private static async discard(server: string, range: IDBKeyRange): Promise<void> {
    await transact(['sessions', ...USER_STORES], 'readwrite', async (store) => {
      store('sessions').delete(server)
      for (const name of USER_STORES) store(name).delete(range)
    })
  }

  // --- The shelf ---------------------------------------------------------------

  /** The last good shelf with unsent marks applied, or null if none was saved. */
  readLibrary(): Promise<Book[] | null> {
    return transact(['library', 'finished'], 'readonly', async (store) => {
      const books = (await ask(store('library').get(this.owner))) as Book[] | undefined
      return books ? this.overlay(books, store('finished')) : null
    })
  }

  /** One book of the kept shelf, unsent mark applied. */
  async readBook(bookId: number): Promise<Book | null> {
    return (await this.readLibrary())?.find((b) => b.id === bookId) ?? null
  }

  overlayFinished(books: Book[]): Promise<Book[]> {
    return transact(['finished'], 'readonly', (store) => this.overlay(books, store('finished')))
  }

  private async overlay(books: Book[], finished: IDBObjectStore): Promise<Book[]> {
    const marks = await this.marksIn(finished)
    return books.map((b) => {
      const mark = marks.get(b.id)
      return mark ? { ...b, finished: mark.finished } : b
    })
  }

  /**
   * Keep a shelf the server just answered with, and remove the device copy of
   * anything no longer on it. Unsent turns and marks are left for the flush,
   * which asks the server whether the book is really gone first.
   */
  async saveLibrary(books: Book[]): Promise<void> {
    const keep = new Set(books.map((b) => b.id))
    await this.change(
      ['library', 'positions', 'covers', 'books', 'bookInfo', 'parts', 'chunks'],
      async (store) => {
        store('library').put(books, this.owner)
        const held = new Set<number>()
        for (const name of ['covers', 'bookInfo', 'parts'] as const) {
          for (const id of await this.ids(store(name))) held.add(id)
        }
        for (const id of held) {
          if (keep.has(id)) continue
          store('covers').delete(this.key(id))
          this.deleteFile(store, id)
        }
        for (const id of await this.ids(store('positions'))) {
          if (keep.has(id)) continue
          const row = (await ask(store('positions').get(this.key(id)))) as BookPositions
          if (!row.turn?.unsent) store('positions').delete(this.key(id))
        }
      },
    )
  }

  /** A book added or edited here: the kept shelf has it without waiting for a refresh. */
  async keepBook(book: Book): Promise<void> {
    this.shelfEdits++
    await this.change(['library'], async (store) => {
      const books = (await ask(store('library').get(this.owner))) as Book[] | undefined
      if (!books) return
      const known = books.some((b) => b.id === book.id)
      store('library').put(
        known ? books.map((b) => (b.id === book.id ? book : b)) : [book, ...books],
        this.owner,
      )
    })
  }

  /** A book deleted from the library here: drop it now, not at the next refresh. */
  async removeBook(bookId: number): Promise<void> {
    this.shelfEdits++
    await this.change(
      ['library', 'positions', 'finished', 'covers', 'books', 'bookInfo', 'parts', 'chunks'],
      async (store) => {
        for (const name of ['positions', 'finished', 'covers'] as const) {
          store(name).delete(this.key(bookId))
        }
        this.deleteFile(store, bookId)
        const books = (await ask(store('library').get(this.owner))) as Book[] | undefined
        if (books) {
          store('library').put(
            books.filter((b) => b.id !== bookId),
            this.owner,
          )
        }
      },
    )
  }

  // --- Positions -----------------------------------------------------------------

  positionsOf(bookId: number): Promise<BookPositions> {
    return transact(
      ['positions'],
      'readonly',
      async (store) =>
        ((await ask(store('positions').get(this.key(bookId)))) as BookPositions) ?? {},
    )
  }

  positions(): Promise<Map<number, BookPositions>> {
    return transact(['positions'], 'readonly', async (store) => {
      const ids = await this.ids(store('positions'))
      const rows = (await ask(store('positions').getAll(under(...this.owner)))) as BookPositions[]
      return new Map(ids.map((id, i) => [id, rows[i]!]))
    })
  }

  private editPositions(
    bookId: number,
    edit: (now: BookPositions) => BookPositions | null,
  ): Promise<void> {
    return this.change(['positions'], async (store) => {
      const now = (await ask(store('positions').get(this.key(bookId)))) as BookPositions
      const next = edit(now ?? {})
      if (next) store('positions').put(next, this.key(bookId))
    })
  }

  /**
   * A page turn: written here first, sent afterwards. Only the latest unsent one
   * per book is kept, with the time it was made.
   */
  recordTurn(bookId: number, turn: { cfi: string; progress: number; at: string }): Promise<void> {
    const learnedAt = tick()
    return this.editPositions(bookId, (now) => ({
      ...now,
      turn: {
        cfi: turn.cfi,
        progress: turn.progress,
        updatedAt: turn.at,
        learnedAt,
        unsent: true,
      },
    }))
  }

  /** The server took `sent`. A turn made since stays queued. */
  markTurnSent(bookId: number, sent: KnownPosition): Promise<void> {
    return this.editPositions(bookId, (now) =>
      now.turn?.learnedAt === sent.learnedAt
        ? { ...now, turn: { ...now.turn, unsent: false } }
        : null,
    )
  }

  saveServerPosition(
    bookId: number,
    position: { cfi: string; progress: number; updatedAt: string; readAt?: string },
  ): Promise<void> {
    const learnedAt = tick()
    return this.editPositions(bookId, (now) => ({
      ...now,
      server: { ...position, readAt: position.readAt ?? now.server?.readAt, learnedAt },
    }))
  }

  dropPosition(bookId: number): Promise<void> {
    return this.change(['positions'], async (store) => {
      store('positions').delete(this.key(bookId))
    })
  }

  // --- Finished marks --------------------------------------------------------------

  private async marksIn(finished: IDBObjectStore): Promise<Map<number, FinishedMark>> {
    const ids = await this.ids(finished)
    const rows = (await ask(finished.getAll(under(...this.owner)))) as FinishedMark[]
    return new Map(ids.map((id, i) => [id, rows[i]!]))
  }

  pendingFinished(): Promise<Map<number, FinishedMark>> {
    return transact(['finished'], 'readonly', (store) => this.marksIn(store('finished')))
  }

  async queueFinished(bookId: number, finished: boolean): Promise<FinishedMark> {
    const mark = { finished, seq: tick() }
    await this.change(['finished'], async (store) => {
      store('finished').put(mark, this.key(bookId))
    })
    return mark
  }

  /** The server took `sent`: the kept shelf now says so too. */
  async settleFinished(bookId: number, sent: FinishedMark): Promise<void> {
    this.shelfEdits++
    await this.change(['finished', 'library'], async (store) => {
      const books = (await ask(store('library').get(this.owner))) as Book[] | undefined
      if (books) {
        store('library').put(
          books.map((b) => (b.id === bookId ? { ...b, finished: sent.finished } : b)),
          this.owner,
        )
      }
      const mark = (await ask(store('finished').get(this.key(bookId)))) as FinishedMark | undefined
      if (mark?.seq === sent.seq) store('finished').delete(this.key(bookId))
    })
  }

  dropFinished(bookId: number): Promise<void> {
    return this.change(['finished'], async (store) => {
      store('finished').delete(this.key(bookId))
    })
  }

  async hasUnsent(): Promise<boolean> {
    if ((await this.pendingFinished()).size > 0) return true
    return [...(await this.positions()).values()].some((p) => p.turn?.unsent)
  }

  // --- Covers ------------------------------------------------------------------------

  readCover(bookId: number): Promise<KeptCover | null> {
    return transact(
      ['covers'],
      'readonly',
      async (store) =>
        ((await ask(store('covers').get(this.key(bookId)))) as KeptCover | undefined) ?? null,
    )
  }

  coverIds(): Promise<number[]> {
    return transact(['covers'], 'readonly', (store) => this.ids(store('covers')))
  }

  saveCover(bookId: number, cover: KeptCover): Promise<void> {
    return this.change(['covers'], async (store) => {
      store('covers').put(cover, this.key(bookId))
    })
  }

  // --- Book files ----------------------------------------------------------------------
  //
  // `books` holds the bytes and `bookInfo` what is known about them, so asking
  // whether a book is here never reads the book. The two are written together.
  // `lastModified` is '' when the server gave no date.

  /** The `Last-Modified` the downloaded copy arrived with, or null if there is none. */
  bookStamp(bookId: number): Promise<string | null> {
    return transact(['bookInfo'], 'readonly', async (store) => {
      const info = (await ask(store('bookInfo').get(this.key(bookId)))) as
        { lastModified: string } | undefined
      return info ? info.lastModified : null
    })
  }

  async hasBook(bookId: number): Promise<boolean> {
    return (await this.bookStamp(bookId)) !== null
  }

  downloadedBookIds(): Promise<number[]> {
    return transact(['bookInfo'], 'readonly', (store) => this.ids(store('bookInfo')))
  }

  readBookFile(bookId: number): Promise<ArrayBuffer | null> {
    return transact(
      ['books'],
      'readonly',
      async (store) =>
        ((await ask(store('books').get(this.key(bookId)))) as ArrayBuffer | undefined) ?? null,
    )
  }

  part(bookId: number): Promise<Part | null> {
    return transact(
      ['parts'],
      'readonly',
      async (store) =>
        ((await ask(store('parts').get(this.key(bookId)))) as Part | undefined) ?? null,
    )
  }

  private clearPart(store: (name: StoreName) => IDBObjectStore, bookId: number): void {
    store('parts').delete(this.key(bookId))
    store('chunks').delete(under(...this.key(bookId)))
  }

  /** Needs `books`, `bookInfo`, `parts` and `chunks` in the transaction. */
  private deleteFile(store: (name: StoreName) => IDBObjectStore, bookId: number): void {
    store('books').delete(this.key(bookId))
    store('bookInfo').delete(this.key(bookId))
    this.clearPart(store, bookId)
  }

  /** Begin a file from its first byte. */
  startPart(bookId: number, lastModified: string): Promise<void> {
    return this.change(['parts', 'chunks'], async (store) => {
      this.clearPart(store, bookId)
      store('parts').put({ lastModified, length: 0 } satisfies Part, this.key(bookId))
    })
  }

  appendPart(bookId: number, bytes: Uint8Array): Promise<void> {
    return this.change(['parts', 'chunks'], async (store) => {
      const part = (await ask(store('parts').get(this.key(bookId)))) as Part | undefined
      if (!part) return
      store('chunks').put(bytes, [...this.key(bookId), part.length])
      store('parts').put({ ...part, length: part.length + bytes.length }, this.key(bookId))
    })
  }

  dropPart(bookId: number): Promise<void> {
    return this.change(['parts', 'chunks'], async (store) => this.clearPart(store, bookId))
  }

  /** The bytes that have arrived so far, joined up. */
  readPart(bookId: number): Promise<Uint8Array> {
    return transact(['chunks'], 'readonly', async (store) => {
      const chunks = (await ask(store('chunks').getAll(under(...this.key(bookId))))) as Uint8Array[]
      const whole = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0))
      let at = 0
      for (const chunk of chunks) {
        whole.set(chunk, at)
        at += chunk.length
      }
      return whole
    })
  }

  /** The part is whole and checked: it becomes the book, replacing any older copy. */
  installPart(bookId: number, bytes: Uint8Array): Promise<void> {
    return this.change(['books', 'bookInfo', 'parts', 'chunks'], async (store) => {
      const part = (await ask(store('parts').get(this.key(bookId)))) as Part | undefined
      if (!part) return
      store('books').put(bytes.buffer as ArrayBuffer, this.key(bookId))
      store('bookInfo').put({ lastModified: part.lastModified }, this.key(bookId))
      this.clearPart(store, bookId)
    })
  }

  /** Everything held of a book's file, whole or partial. */
  deleteBookFile(bookId: number): Promise<void> {
    return this.change(['books', 'bookInfo', 'parts', 'chunks'], async (store) =>
      this.deleteFile(store, bookId),
    )
  }
}
