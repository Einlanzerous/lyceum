import { createServer, request as send, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test, expect, type BrowserContext, type Page } from '@playwright/test'

// The desktop build reading with no server (LYCM-180): real IndexedDB, real
// cross-origin requests. See README.md for the stack.
const APP = process.env.E2E_NATIVE_URL
const BACKEND = process.env.E2E_BACKEND ?? 'http://localhost:8099'
const BOOK_ID = process.env.E2E_WORDS_BOOK_ID

test.describe('desktop offline reading', () => {
  test.skip(!APP || !BOOK_ID, 'set E2E_NATIVE_URL and E2E_WORDS_BOOK_ID')

  // Stands between the app and Lyceum so it can go down or cut a transfer short.
  // Playwright's own routing would answer the preflights itself.
  let proxy: Server
  let origin = ''
  let down = false
  let cutNextFileAt = 0
  let files: { status: number; range?: string; since?: string }[] = []

  test.beforeEach(async () => {
    down = false
    cutNextFileAt = 0
    files = []
    proxy = createServer((req, res) => {
      if (down) return void req.socket.destroy()
      const out = send(BACKEND + req.url, { method: req.method, headers: req.headers }, (answer) => {
        res.writeHead(answer.statusCode!, answer.headers)
        if (req.method === 'GET' && req.url!.endsWith('/file')) {
          files.push({
            status: answer.statusCode!,
            range: req.headers.range,
            since: req.headers['if-modified-since'],
          })
          if (cutNextFileAt > 0) {
            const at = cutNextFileAt
            cutNextFileAt = 0
            let sent = 0
            answer.on('data', (chunk: Buffer) => {
              if (sent >= at) return
              res.write(chunk.subarray(0, at - sent))
              sent += chunk.length
              if (sent >= at) setTimeout(() => res.destroy(), 200)
            })
            return
          }
        }
        answer.pipe(res)
      })
      out.on('error', () => res.destroy())
      req.pipe(out)
    })
    await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', r))
    origin = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`
  })

  test.afterEach(() => {
    proxy.closeAllConnections()
    proxy.close()
  })

  /** The app started from nothing but what it kept. */
  async function start(context: BrowserContext): Promise<Page> {
    for (const page of context.pages()) await page.close()
    const page = await context.newPage()
    await page.addInitScript((server) => {
      localStorage.setItem('lyceum.storage_v', '1')
      localStorage.setItem('lyceum.server_url', server)
    }, origin)
    await page.goto(APP!)
    await expect(page.locator(`a[href="/reader/${BOOK_ID}"]`).first()).toBeVisible()
    return page
  }

  const cfiOf = (page: Page) => page.locator('.reader').getAttribute('data-cfi')

  async function openBook(page: Page): Promise<string> {
    await page.locator(`a[href="/reader/${BOOK_ID}"]`).first().click()
    await expect(page.locator('.reader__surface iframe')).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('.overlay')).toHaveCount(0)
    await expect.poll(() => cfiOf(page)).not.toBe('')
    return (await cfiOf(page))!
  }

  async function turn(page: Page, pages: number): Promise<string> {
    for (let i = 0; i < pages; i++) {
      const before = await cfiOf(page)
      await page.keyboard.press('ArrowRight')
      await expect.poll(() => cfiOf(page)).not.toBe(before)
    }
    return (await cfiOf(page))!
  }

  const serverCfi = async (page: Page): Promise<string | null> => {
    const res = await page.request.get(`${BACKEND}/sync?book_id=${BOOK_ID}`)
    return res.ok() ? ((await res.json()) as { cfi: string }).cfi : null
  }

  test('a book opened once reads from a cold start with no server', async ({ context }) => {
    // The first transfer breaks off part way and has to be resumed.
    cutNextFileAt = 5000
    let page = await start(context)
    await openBook(page)
    expect(files[1]).toMatchObject({ status: 206, range: 'bytes=5000-' })
    const online = await turn(page, 3)
    await expect.poll(() => serverCfi(page), { timeout: 15_000 }).toBe(online)

    down = true
    page = await start(context)
    expect(await openBook(page)).toBe(online)
    const offline = await turn(page, 3)
    expect(await serverCfi(page)).toBe(online)

    // Closed and opened again, still with no server: the offline turns stand.
    page = await start(context)
    expect(await openBook(page)).toBe(offline)

    // The server is back, and the app is started again.
    down = false
    const asked = files.length
    page = await start(context)
    await expect.poll(() => serverCfi(page), { timeout: 15_000 }).toBe(offline)
    // The kept file is checked, not fetched again.
    await expect.poll(() => files.length, { timeout: 15_000 }).toBeGreaterThan(asked)
    expect(files.at(-1)).toMatchObject({ status: 304, since: expect.any(String) })
  })
})
