import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { __resetServerCache, __setNativeShell, getServerUrl, setServerUrl } from '@/api/base'
import { __resetSessionCache, getSessionToken, setSessionToken } from '@/api/http'
import { coverSrc, invalidateCover, resetCovers } from '@/api/coverSrc'
import { useServer } from '@/api/useServer'
import { useAuthStore } from '@/stores/auth'
import { useLibraryStore } from '@/stores/library'
import { __closeDatabase } from './db'
import { isBookFinished, loadBookFile, openPositionSync, saveFinished } from './reading'
import { closeOffline, currentOffline } from './session'
import { OfflineStore } from './store'
import { RESUME_BUDGET_MS } from './sync'
import { book, epub, NEW, OLD, SERVER, TestServer, USER } from './testServer'

// The whole desktop path against a fake server: the plan's offline criteria for
// LYCM-171, minus what needs a real window.

const TOKEN = 'lyc_session'
const CFI = (n: number) => `epubcfi(/6/4!/4/${n * 2}/1:0)`
let server: TestServer

/** The app closed and started again: nothing survives but what is on disk. */
async function restart(): Promise<void> {
  closeOffline() // without calling the deletion it returns
  await __closeDatabase()
  __resetServerCache()
  __resetSessionCache()
  setActivePinia(createPinia())
  await useAuthStore().load()
}

/** Turn a page the way the reader does, without waiting out the quiet period. */
async function turnTo(id: number, cfi: string, progress: number): Promise<void> {
  const sync = openPositionSync(id)
  sync.schedule({ cfi, progress })
  await sync.flush()
  sync.dispose()
}

const store = (): OfflineStore => new OfflineStore(SERVER, USER.id)

beforeEach(async () => {
  closeOffline()
  await __closeDatabase()
  vi.stubGlobal('indexedDB', new IDBFactory())
  localStorage.clear()
  localStorage.setItem('lyceum.storage_v', '1')
  __resetServerCache()
  __resetSessionCache()
  __setNativeShell(true)
  setServerUrl(SERVER)
  setSessionToken(TOKEN)
  server = new TestServer()
  server.install()
  server.token = TOKEN
  server.books = [book(1), book(2)]
  server.files.set(1, { bytes: epub(1000), lastModified: OLD })
  server.covers.set(1, { bytes: new Uint8Array([1, 2, 3]), lastModified: OLD })
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  setActivePinia(createPinia())
  await useAuthStore().load()
  await useLibraryStore().load()
})

afterEach(() => {
  closeOffline()
  setSessionToken('')
  __setNativeShell(null)
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('with the server unreachable, from a cold start', () => {
  it('is signed in, shows the shelf, and reads a book opened once', async () => {
    await loadBookFile(1)
    await turnTo(1, CFI(3), 0.3)
    server.down = true
    await restart()

    const auth = useAuthStore()
    expect(auth.status).toBe('signedIn')
    expect(auth.user).toEqual(USER)
    expect(getSessionToken()).toBe(TOKEN)

    const library = useLibraryStore()
    await library.load()
    expect(library.books.map((b) => b.id)).toEqual([1, 2])
    expect(library.error).toBeNull()
    expect(library.loading).toBe(false)

    expect(new Uint8Array(await loadBookFile(1))).toEqual(epub(1000))
    expect(await openPositionSync(1).restore()).toBe(CFI(3))
  })

  it('reads a book that was downloaded but never opened', async () => {
    await currentOffline()!.downloads.ensure(1)
    server.down = true
    await restart()
    expect(new Uint8Array(await loadBookFile(1))).toEqual(epub(1000))
  })

  it('cannot open a book that is not here, or one that was removed', async () => {
    await loadBookFile(1)
    await currentOffline()!.downloads.remove(1)
    server.down = true
    await expect(loadBookFile(1)).rejects.toThrow()
    await expect(loadBookFile(2)).rejects.toThrow()
  })
})

describe('the outbox', () => {
  it('sends offline turns and marks on the next start, with the time they were made', async () => {
    server.down = true
    await turnTo(1, CFI(2), 0.2)
    await turnTo(1, CFI(4), 0.4)
    await saveFinished(2, true)
    expect(await isBookFinished(2)).toBe(true)
    const made = (await store().positionsOf(1)).turn!.updatedAt
    await currentOffline()!.flush()
    server.down = false

    await restart()
    await useLibraryStore().load()
    await vi.waitFor(() => expect(server.finished.get(2)).toBe(true))

    // Only the latest turn per book was kept.
    expect(server.count('PUT', '/sync')).toBe(1)
    expect(server.positions.get(1)).toMatchObject({ cfi: CFI(4), updated_at: made })
    await vi.waitFor(async () => expect(await store().hasUnsent()).toBe(false))
  })

  it('tries again by itself while the app stays open', async () => {
    server.down = true
    await turnTo(1, CFI(2), 0.2)
    server.down = false
    window.dispatchEvent(new Event('online'))
    await vi.waitFor(() => expect(server.positions.get(1)?.cfi).toBe(CFI(2)))
  })

  it('does not overwrite a newer place the server holds for this device', async () => {
    const newer = {
      book_id: 1,
      device_id: 'x',
      cfi: CFI(9),
      progress: 0.9,
      updated_at: '2999-01-01T00:00:00Z',
    }
    server.positions.set(1, newer)
    await turnTo(1, CFI(2), 0.2)
    expect(server.positions.get(1)).toEqual(newer)
  })

  it('keeps everything on a 401, and sends it once the same person signs in', async () => {
    server.token = 'lyc_next'
    await turnTo(1, CFI(2), 0.2)
    expect(useAuthStore().endedReason).toBe('expired')
    expect(currentOffline()).toBeNull()
    expect(await store().hasUnsent()).toBe(true)

    setSessionToken('lyc_next')
    setActivePinia(createPinia())
    await useAuthStore().load()
    await currentOffline()!.flush()
    expect(server.positions.get(1)?.cfi).toBe(CFI(2))
  })

  it('drops the place of a deleted book only when the server confirms it', async () => {
    // A proxy in front of a stopped server says 404 to everything.
    server.intercept = () => new Response('no such host', { status: 404 })
    await turnTo(1, CFI(2), 0.2)
    expect(await store().hasUnsent()).toBe(true)

    server.intercept = null
    server.books = [book(2)]
    await currentOffline()!.flush()
    expect(await store().hasUnsent()).toBe(false)
  })

  it('puts the shelf back when the server refuses a mark for good', async () => {
    server.intercept = ({ path }) =>
      path === '/books/1/finished' ? new Response('no', { status: 400 }) : null
    const library = useLibraryStore()
    await expect(library.setFinished(1, true)).rejects.toThrow()
    expect(library.books[0]!.finished).toBeFalsy()
    expect((await store().pendingFinished()).size).toBe(0)
  })

  it('sends the last turn as the window closes, and only if it is unsent', async () => {
    const sync = openPositionSync(1)
    sync.schedule({ cfi: CFI(2), progress: 0.2 })
    sync.flushOnUnload({ cfi: CFI(2), progress: 0.2 })
    await vi.waitFor(() => expect(server.positions.get(1)?.cfi).toBe(CFI(2)))
    await sync.flush()
    const sent = server.count('PUT', '/sync')
    sync.flushOnUnload({ cfi: CFI(2), progress: 0.2 })
    expect(server.count('PUT', '/sync')).toBe(sent)
    sync.dispose()
  })
})

describe('resume', () => {
  const place = (cfi: string, progress: number) => ({
    book_id: 1,
    device_id: 'phone',
    cfi,
    progress,
    updated_at: '2026-06-01T00:00:00Z',
  })

  it("uses the server's answer when it comes in time", async () => {
    await turnTo(1, CFI(2), 0.2)
    server.positions.set(1, place(CFI(8), 0.8))
    expect(await openPositionSync(1).restore()).toBe(CFI(8))
  })

  it('uses what this device knows after two seconds, and ignores a late answer', async () => {
    await turnTo(1, CFI(2), 0.2)
    let answer!: (r: Response) => void
    server.intercept = ({ method, path }) =>
      method === 'GET' && path.startsWith('/sync')
        ? new Promise<Response>((resolve) => (answer = resolve))
        : null
    const began = Date.now()
    expect(await openPositionSync(1).restore()).toBe(CFI(2))
    expect(Date.now() - began).toBeGreaterThanOrEqual(RESUME_BUDGET_MS - 50)

    answer(new Response(JSON.stringify(place(CFI(8), 0.8))))
    await new Promise((r) => setTimeout(r, 20))
    expect((await store().positionsOf(1)).server).toBeUndefined()
  })

  it('knows a place read on another device from the last refresh', async () => {
    server.positions.set(1, place(CFI(6), 0.6))
    server.books = [book(1, { read_at: '2026-06-01T00:00:00Z' }), book(2)]
    await useLibraryStore().load()
    await vi.waitFor(async () => expect((await store().positionsOf(1)).server).toBeDefined())
    server.down = true
    await restart()
    expect(await openPositionSync(1).restore()).toBe(CFI(6))
  })
})

describe('what is kept follows the server', () => {
  it('removes a deleted book, and refreshes a replaced file and cover', async () => {
    await loadBookFile(1)
    await currentOffline()!.sync.fetchCover(1)
    server.files.set(1, { bytes: epub(300, 5), lastModified: NEW })
    server.covers.set(1, { bytes: new Uint8Array([9]), lastModified: NEW })
    await useLibraryStore().load()
    await vi.waitFor(async () => {
      expect(await store().bookStamp(1)).toBe(NEW)
      expect((await store().readCover(1))?.lastModified).toBe(NEW)
    })

    server.books = [book(2)]
    await useLibraryStore().load()
    expect(await store().hasBook(1)).toBe(false)
    expect(await store().readBookFile(1)).toBeNull()
    expect(await store().readCover(1)).toBeNull()
  })

  it('drops a book deleted from here at once', async () => {
    await loadBookFile(1)
    await useLibraryStore().remove(1)
    server.down = true
    expect(await store().hasBook(1)).toBe(false)
    expect((await store().readLibrary())?.map((b) => b.id)).toEqual([2])
  })

  it('has an edit made here without waiting for a refresh', async () => {
    server.intercept = ({ method, path }) =>
      method === 'PATCH' && path === '/books/2'
        ? new Response(JSON.stringify(book(2, { title: 'Renamed' })))
        : null
    await useLibraryStore().updateDetails(2, { title: 'Renamed', author: 'Author' })
    server.down = true
    await restart()
    await useLibraryStore().load()
    expect(useLibraryStore().books.map((b) => b.title)).toEqual(['Book 1', 'Renamed'])
  })

  it('does not take a sign-in page for a shelf', async () => {
    server.intercept = ({ path }) =>
      path === '/library' ? new Response('{"error":"sign in"}') : null
    const library = useLibraryStore()
    await library.load()
    expect(library.books).toHaveLength(2)
    expect(await store().readLibrary()).toHaveLength(2)
  })
})

describe('covers', () => {
  let drawn: number[]
  beforeEach(() => {
    resetCovers()
    drawn = []
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      drawn.push((blob as Blob).size)
      return `blob:${drawn.length}`
    })
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  })
  afterEach(resetCovers)
  const covers = () => server.count('GET', '/books/1/cover')

  it('are kept as they are shown, and drawn with no server', async () => {
    coverSrc(1)
    await vi.waitFor(() => expect(coverSrc(1)).toBe('blob:1'))
    server.down = true
    await restart()
    resetCovers()
    coverSrc(1)
    await vi.waitFor(() => expect(coverSrc(1)).toBe('blob:2'))
    expect(drawn).toEqual([3, 3])
  })

  it('are drawn again after a refresh finds a newer one', async () => {
    coverSrc(1)
    await vi.waitFor(() => expect(coverSrc(1)).toBe('blob:1'))
    server.covers.set(1, { bytes: new Uint8Array(5), lastModified: NEW })
    await useLibraryStore().load()
    await vi.waitFor(() => expect(coverSrc(1)).toBe('blob:2'))
    expect(drawn).toEqual([3, 5])
  })

  it('are fetched, not read back, once replaced from here', async () => {
    coverSrc(1)
    await vi.waitFor(() => expect(coverSrc(1)).toBe('blob:1'))
    const asked = covers()
    server.covers.set(1, { bytes: new Uint8Array(5), lastModified: NEW })
    invalidateCover(1)
    coverSrc(1)
    await vi.waitFor(() => expect(coverSrc(1)).toBe('blob:2'))
    expect(drawn).toEqual([3, 5])
    expect(covers()).toBeGreaterThan(asked)
  })
})

describe('whose data it is', () => {
  it('signing out sends what is queued, then deletes everything', async () => {
    await loadBookFile(1)
    server.down = true
    await turnTo(1, CFI(2), 0.2)
    server.down = false
    await useAuthStore().signOut()

    expect(server.positions.get(1)?.cfi).toBe(CFI(2))
    expect(await store().readBookFile(1)).toBeNull()
    expect(await store().readLibrary()).toBeNull()
    expect(await store().hasUnsent()).toBe(false)
  })

  it('signing out with no server still signs out and deletes', async () => {
    await loadBookFile(1)
    server.down = true
    const auth = useAuthStore()
    await expect(auth.signOut()).rejects.toThrow()
    expect(auth.status).toBe('signedOut')
    expect(getSessionToken()).toBe('')
    expect(await store().readBookFile(1)).toBeNull()
  })

  it('a write that lands after the sign-out does not bring the data back', async () => {
    await useAuthStore().signOut()
    await store().recordTurn(1, { cfi: CFI(1), progress: 0.1, at: '2026-06-01T00:00:00Z' })
    await store().saveLibrary([book(1)])
    expect(await store().positionsOf(1)).toEqual({})
    expect(await store().readLibrary()).toBeNull()
  })

  it('a revoked session found at start keeps the books but opens none of them', async () => {
    await loadBookFile(1)
    server.token = 'lyc_other'
    await restart()
    const auth = useAuthStore()
    await vi.waitFor(() => expect(auth.status).toBe('signedOut'))
    expect(auth.endedReason).toBe('expired')
    expect(currentOffline()).toBeNull()
    expect(await store().hasBook(1)).toBe(true)

    server.down = true
    setActivePinia(createPinia())
    await expect(useAuthStore().load()).rejects.toThrow()
    expect(currentOffline()).toBeNull()
  })

  it('moving to another server deletes what was kept for the old one', async () => {
    await loadBookFile(1)
    await useServer().switchServer('https://new.example')
    expect(getServerUrl()).toBe('https://new.example')
    expect(await store().hasBook(1)).toBe(false)
  })

  it('a move that may be undone keeps it until told otherwise', async () => {
    await loadBookFile(1)
    await useServer().switchServer('https://new.example', { keepOffline: true })
    expect(await store().hasBook(1)).toBe(true)
  })
})

describe('without working storage', () => {
  it('reads and saves straight from the server', async () => {
    closeOffline()
    await __closeDatabase()
    vi.stubGlobal('indexedDB', undefined)
    setActivePinia(createPinia())
    await useAuthStore().load()
    const library = useLibraryStore()
    await library.load()

    expect(currentOffline()).toBeNull()
    expect(library.books).toHaveLength(2)
    expect(new Uint8Array(await loadBookFile(1))).toEqual(epub(1000))
    await turnTo(1, CFI(2), 0.2)
    expect(server.positions.get(1)?.cfi).toBe(CFI(2))
  })

  it('still opens a book the disk has no room for', async () => {
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    expect(new Uint8Array(await loadBookFile(1))).toEqual(epub(1000))
  })

  describe('with a disk that takes no more', () => {
    beforeEach(() => {
      vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
        throw new DOMException('full', 'QuotaExceededError')
      })
    })

    it('still shows the shelf the server sent', async () => {
      server.books = [book(1), book(2), book(3)]
      await useLibraryStore().load()
      expect(useLibraryStore().books.map((b) => b.id)).toEqual([1, 2, 3])
      expect(useLibraryStore().error).toBeNull()
    })

    it('still draws a cover', async () => {
      vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x')
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
      resetCovers()
      coverSrc(1)
      await vi.waitFor(() => expect(coverSrc(1)).toBe('blob:x'))
      resetCovers()
    })

    it("still opens at the server's place, and sends turns", async () => {
      server.positions.set(1, {
        book_id: 1,
        device_id: 'phone',
        cfi: CFI(7),
        progress: 0.7,
        updated_at: '2026-01-01T00:00:00Z',
      })
      expect(await openPositionSync(1).restore()).toBe(CFI(7))
      await turnTo(1, CFI(8), 0.8)
      expect(server.positions.get(1)?.cfi).toBe(CFI(8))
    })
  })
})

describe('the web build', () => {
  it('stores nothing and asks for exactly what it did before', async () => {
    closeOffline()
    await __closeDatabase()
    __setNativeShell(false)
    const opened = vi.fn()
    vi.stubGlobal('indexedDB', { open: opened })
    setActivePinia(createPinia())
    server.asked = []

    await useAuthStore().load()
    await useLibraryStore().load()
    await loadBookFile(1)
    await isBookFinished(1)
    await openPositionSync(1).restore()
    await turnTo(1, CFI(2), 0.2)
    await saveFinished(1, true)
    await useAuthStore().signOut()

    expect(server.asked.map((a) => `${a.method} ${a.path.split('?')[0]}`)).toEqual([
      'GET /auth/me',
      'GET /library',
      'GET /books/1/file',
      'GET /books/1',
      'GET /sync',
      'PUT /sync',
      'PUT /books/1/finished',
      'DELETE /auth/session',
    ])
    expect(opened).not.toHaveBeenCalled()
  })
})
