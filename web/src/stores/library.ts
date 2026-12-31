import { defineStore } from 'pinia'
import { toRaw } from 'vue'
import { serverEpoch } from '@/api/base'
import {
  ApiError,
  type BookPatch,
  deleteBook,
  listLibrary,
  updateBook,
  uploadBook,
} from '@/api/client'
import type { Book } from '@/api/types'
import { redrawCover } from '@/api/coverSrc'
import { applySaved } from '@/library/bookDraft'
import { saveFinished } from '@/offline/reading'
import { currentOffline } from '@/offline/session'

/** Outcome of an upload attempt, so the view can message each case distinctly. */
export type UploadResult =
  | { kind: 'added'; book: Book }
  /**
   * The server refused the upload with a 409. That now covers two cases — the
   * same content again, and a different file of a book already here (LYCM-113)
   * — so the server's own message is carried through rather than collapsed to
   * "already present", which is no longer true of the second.
   */
  | { kind: 'duplicate'; message: string }
  | { kind: 'error'; message: string }

interface LibraryState {
  books: Book[]
  loading: boolean
  error: string | null
}

/** Keep an edit on the desktop app's own copy of the shelf, if it has one. */
async function keepBook(book: Book): Promise<void> {
  await currentOffline()
    ?.store.keepBook({ ...toRaw(book) })
    .catch(() => {})
}

export const useLibraryStore = defineStore('library', {
  state: (): LibraryState => ({
    books: [],
    loading: false,
    error: null,
  }),

  actions: {
    /**
     * Load (or reload) the full library. The desktop app shows the shelf it kept
     * at once and refreshes behind it; a refresh that fails leaves it standing
     * (LYCM-180).
     */
    async load(): Promise<void> {
      const askedOf = serverEpoch()
      const offline = currentOffline()
      this.error = null
      this.loading = true
      let shown = false
      try {
        if (offline) {
          const kept = await offline.store.readLibrary().catch(() => null)
          if (askedOf !== serverEpoch()) return
          if (kept) {
            this.books = kept
            this.loading = false
            shown = true
          }
        }
        const books = await (offline ? offline.sync.fetchShelf() : listLibrary())
        // Late answer from a server we have since left.
        if (askedOf !== serverEpoch()) return
        this.books = books
        void offline?.upkeep(books, (ids) => ids.forEach(redrawCover))
      } catch (err) {
        if (shown || askedOf !== serverEpoch()) return
        this.error = err instanceof Error ? err.message : 'failed to load library'
      } finally {
        this.loading = false
      }
    },

    /**
     * Upload one EPUB and fold the new book into the grid without a reload. A
     * 409 is an expected outcome — the book is already present, or looks like a
     * copy of one that is — not an error.
     */
    async upload(file: File): Promise<UploadResult> {
      try {
        const book = await uploadBook(file)
        // Defensive: avoid a duplicate tile if the book somehow already shows.
        if (!this.books.some((b) => b.id === book.id)) {
          this.books = [book, ...this.books]
          await keepBook(book)
        }
        return { kind: 'added', book }
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) {
          return { kind: 'duplicate', message: err.message }
        }
        return { kind: 'error', message: err instanceof Error ? err.message : 'upload failed' }
      }
    },

    /**
     * Mark a book read/unread. Updates the local shelf optimistically and rolls
     * back if the server rejects it.
     */
    async setFinished(bookId: number, finished: boolean): Promise<void> {
      const book = this.books.find((b) => b.id === bookId)
      const prev = book?.finished
      if (book) book.finished = finished
      try {
        await saveFinished(bookId, finished)
      } catch (err) {
        if (book) book.finished = prev
        throw err
      }
    },

    /**
     * Remove a book from the library for good: the row, its blobs, and every
     * reading position go with it (LYCM-109). The tile is dropped optimistically
     * and put back at its old place if the server refuses, so a failed delete
     * doesn't silently lose the book from the shelf until the next reload.
     */
    async remove(bookId: number): Promise<void> {
      const index = this.books.findIndex((b) => b.id === bookId)
      if (index === -1) return
      const [removed] = this.books.splice(index, 1)
      try {
        await deleteBook(bookId)
      } catch (err) {
        // The shelf may have been replaced while the request was in flight (a
        // load() landing, another tile going). Only put the book back if it is
        // genuinely absent, and clamp the old index — blindly splicing at a
        // stale position can duplicate it or drop it in the wrong slot.
        if (!this.books.some((b) => b.id === bookId)) {
          this.books.splice(Math.min(index, this.books.length), 0, removed!)
        }
        throw err
      }
      await currentOffline()
        ?.store.removeBook(bookId)
        .catch(() => {})
    },

    /**
     * Save edited title/author/series for a book (LYCM-129). The local book is
     * updated from the server's reply — not optimistically — so a series that
     * fails to save never briefly rolls the book into a card that then snaps
     * back.
     */
    async updateDetails(bookId: number, patch: BookPatch): Promise<void> {
      const saved = await updateBook(bookId, patch)
      const book = this.books.find((b) => b.id === bookId)
      if (!book) return
      applySaved(book, saved)
      await keepBook(book)
    },

    /** Upload several files, returning a result per file in input order. */
    async uploadMany(files: File[]): Promise<UploadResult[]> {
      const results: UploadResult[] = []
      for (const file of files) {
        results.push(await this.upload(file))
      }
      return results
    },
  },
})
