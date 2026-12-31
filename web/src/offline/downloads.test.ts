import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { __resetServerCache, __setNativeShell, setServerUrl } from '@/api/base'
import { __closeDatabase } from './db'
import {
  BookDownloads,
  DamagedBookError,
  DownloadAbandoned,
  type DownloadOptions,
} from './downloads'
import { OfflineStore } from './store'
import { book, epub, NEW, OLD, SERVER, TestServer, USER } from './testServer'

let server: TestServer
let store: OfflineStore
const downloads = (options: DownloadOptions = {}) =>
  new BookDownloads(store, { retryDelaysMs: [1, 1, 1], ...options })
const kept = async (id: number) => {
  const bytes = await store.readBookFile(id)
  return bytes && new Uint8Array(bytes)
}
const fileRequests = () => server.asked.filter((a) => a.path === '/books/1/file')

beforeEach(async () => {
  await __closeDatabase()
  vi.stubGlobal('indexedDB', new IDBFactory())
  localStorage.clear()
  __resetServerCache()
  __setNativeShell(true)
  setServerUrl(SERVER)
  server = new TestServer()
  server.install()
  server.books = [book(1), book(2)]
  server.files.set(1, { bytes: epub(2000), lastModified: OLD })
  store = new OfflineStore(SERVER, USER.id)
  await store.unlock(USER, 'mark')
  vi.spyOn(console, 'info').mockImplementation(() => {})
})

afterEach(() => {
  __setNativeShell(null)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('ensure', () => {
  it('downloads once, then answers from the device with the server down', async () => {
    const d = downloads()
    await Promise.all([d.ensure(1), d.ensure(1)])
    server.down = true
    await d.ensure(1)

    expect(fileRequests()).toHaveLength(1)
    expect(await kept(1)).toEqual(epub(2000))
    expect(await store.part(1)).toBeNull()
  })

  it('resumes with Range and If-Range after the transfer breaks off', async () => {
    server.cutAfter = [700]
    await downloads().ensure(1)

    const [, second] = fileRequests()
    expect(second!.headers.get('range')).toBe('bytes=700-')
    expect(second!.headers.get('if-range')).toBe(OLD)
    expect(await kept(1)).toEqual(epub(2000))
  })

  it('resumes what an earlier run of the app left behind', async () => {
    server.cutAfter = [700]
    await expect(downloads({ retryDelaysMs: [] }).ensure(1)).rejects.toThrow()
    expect((await store.part(1))?.length).toBe(700)
    expect(await store.hasBook(1)).toBe(false)

    await downloads().ensure(1)
    expect(fileRequests()[1]!.headers.get('range')).toBe('bytes=700-')
    expect(await kept(1)).toEqual(epub(2000))
  })

  it('starts over when the file changed in between, never splicing the two', async () => {
    server.cutAfter = [700]
    await expect(downloads({ retryDelaysMs: [] }).ensure(1)).rejects.toThrow()
    server.files.set(1, { bytes: epub(2000, 9), lastModified: NEW })

    await downloads().ensure(1)
    expect(await kept(1)).toEqual(epub(2000, 9))
    expect(await store.bookStamp(1)).toBe(NEW)
  })

  it('never keeps a file that does not open as a book', async () => {
    server.files.set(1, { bytes: epub(2000).slice(0, 1900), lastModified: OLD })

    await expect(downloads().ensure(1)).rejects.toBeInstanceOf(DamagedBookError)
    expect(await store.hasBook(1)).toBe(false)
    expect(await store.part(1)).toBeNull()
  })

  it('fails at once with nothing received, and after its retries otherwise', async () => {
    server.down = true
    await expect(downloads().ensure(1)).rejects.toThrow('Failed to fetch')
    server.down = false
    // Moves once, then never again.
    server.cutAfter = [700, 0, 0, 0, 0]
    await expect(downloads().ensure(1)).rejects.toThrow('network error')
    expect(fileRequests()).toHaveLength(4)
  })

  it('gives up on a transfer that has gone quiet', async () => {
    server.intercept = ({ path }) =>
      path === '/books/1/file' ? new Promise<Response>(() => {}) : null
    const real = fetch
    vi.stubGlobal('fetch', (url: string, init: RequestInit) =>
      Promise.race([
        real(url, init),
        new Promise((_, reject) =>
          init.signal!.addEventListener('abort', () => reject(init.signal!.reason as Error)),
        ),
      ]),
    )
    await expect(downloads({ stallLimitMs: 20 }).ensure(1)).rejects.toThrow('stalled')
  })

  it('does not bring the book back when it is removed mid-transfer', async () => {
    let answer!: () => void
    server.intercept = async ({ path }) => {
      if (path === '/books/1/file') await new Promise<void>((r) => (answer = r))
      return null as never
    }
    const d = downloads()
    const running = d.ensure(1)
    running.catch(() => {})
    await vi.waitFor(() => expect(answer).toBeDefined())
    await d.remove(1)
    answer()

    await expect(running).rejects.toBeInstanceOf(DownloadAbandoned)
    expect(await store.hasBook(1)).toBe(false)
  })

  it('keeps nothing once the session it was for has ended', async () => {
    let live = true
    server.intercept = () => {
      live = false
      return null
    }
    await expect(downloads({ isCurrent: () => live }).ensure(1)).rejects.toBeInstanceOf(
      DownloadAbandoned,
    )
    expect(await store.part(1)).toBeNull()
  })
})

describe('remove', () => {
  it('deletes the file and leaves the place', async () => {
    const d = downloads()
    await d.ensure(1)
    await store.recordTurn(1, { cfi: 'c', progress: 0.5, at: '2026-06-01T00:00:00.000Z' })
    await d.remove(1)

    expect(await kept(1)).toBeNull()
    expect(await store.hasBook(1)).toBe(false)
    expect((await store.positionsOf(1)).turn?.unsent).toBe(true)
  })
})

describe('revalidate', () => {
  it('replaces a copy whose file changed on the server, and only then', async () => {
    const d = downloads()
    await d.ensure(1)
    await d.revalidate()
    expect(fileRequests()[1]!.headers.get('if-modified-since')).toBe(OLD)
    expect(await store.bookStamp(1)).toBe(OLD)

    server.files.set(1, { bytes: epub(900, 9), lastModified: NEW })
    await d.revalidate()
    expect(await kept(1)).toEqual(epub(900, 9))
  })

  it('keeps the good copy when the newer one is damaged', async () => {
    const d = downloads()
    await d.ensure(1)
    server.files.set(1, { bytes: new Uint8Array(500), lastModified: NEW })
    await d.revalidate()
    expect(await kept(1)).toEqual(epub(2000))
  })
})
