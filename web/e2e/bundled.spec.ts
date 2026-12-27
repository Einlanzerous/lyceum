import { readFileSync } from 'node:fs'
import { test, expect, type Browser, type Page } from '@playwright/test'

// The reader page the Android app ships, fed by the app's own loopback server
// (LYCM-178), against the same page served by Lyceum: a position saved by one
// must open the same page in the other. Needs the host from
// mobile/lyceum/test/e2e/reader_host.dart; see README.md.
const READY = process.env.E2E_BUNDLED_READY
const BOOK_ID = process.env.E2E_WORDS_BOOK_ID

test.describe('bundled reader', () => {
  test.skip(!READY || !BOOK_ID, 'set E2E_BUNDLED_READY and E2E_WORDS_BOOK_ID')
  test.skip(({ browserName }) => browserName === 'webkit')

  const host = READY
    ? (JSON.parse(readFileSync(READY, 'utf8')) as {
        origin: string
        cookie: string
        secret: string
      })
    : { origin: '', cookie: '', secret: '' }
  const web = process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:5180'

  /** Open the book in a browser that has never seen it, at one fixed size. */
  async function open(browser: Browser, origin: string): Promise<Page> {
    const context = await browser.newContext({ viewport: { width: 412, height: 860 } })
    if (origin === host.origin) {
      await context.addCookies([{ name: host.cookie, value: host.secret, url: origin }])
    }
    const page = await context.newPage()
    await page.goto(`${origin}/reader/${BOOK_ID}`)
    await expect(page.locator('.reader__surface iframe')).toBeVisible({ timeout: 20_000 })
    await expect(page.locator('.overlay')).toHaveCount(0)
    await expect.poll(() => cfiOf(page)).not.toBe('')
    return page
  }

  const cfiOf = (page: Page) => page.locator('.reader').getAttribute('data-cfi')

  /** The first of the fixture's numbered words on the visible page. */
  const firstWord = (page: Page): Promise<string | null> =>
    page.evaluate(() => {
      const frame = document.querySelector<HTMLIFrameElement>('.reader__surface iframe')!
      const surface = document.querySelector('.reader__surface')!.getBoundingClientRect()
      const left = frame.getBoundingClientRect().left
      const doc = frame.contentDocument!
      const walk = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT)
      const range = doc.createRange()
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        for (const hit of (node.nodeValue ?? '').matchAll(/wd\d{5}/g)) {
          range.setStart(node, hit.index)
          range.setEnd(node, hit.index + hit[0].length)
          const box = range.getBoundingClientRect()
          if (box.left + left >= surface.left && box.right + left <= surface.right) return hit[0]
        }
      }
      return null
    })

  async function turn(page: Page, pages: number): Promise<void> {
    for (let i = 0; i < pages; i++) {
      const before = await cfiOf(page)
      await page.keyboard.press('ArrowRight')
      await expect.poll(() => cfiOf(page)).not.toBe(before)
    }
  }

  /** Wait until Lyceum itself holds the position on screen. */
  async function saved(page: Page): Promise<void> {
    await expect
      .poll(
        async () => {
          const res = await page.request.get(`${web}/sync?book_id=${BOOK_ID}`)
          return res.ok() ? ((await res.json()) as { cfi: string }).cfi : null
        },
        { timeout: 15_000 },
      )
      .toBe(await cfiOf(page))
  }

  test('a place saved in either reader opens the same page in the other', async ({ browser }) => {
    const phone = await open(browser, host.origin)
    await turn(phone, 4)
    await saved(phone)
    const word = await firstWord(phone)
    expect(word).toMatch(/^wd/)
    await phone.context().close()

    const desk = await open(browser, web)
    await expect.poll(() => firstWord(desk)).toBe(word)
    await turn(desk, 3)
    await saved(desk)
    const further = await firstWord(desk)
    expect(further).not.toBe(word)
    await desk.context().close()

    const again = await open(browser, host.origin)
    await expect.poll(() => firstWord(again)).toBe(further)
    await again.context().close()
  })

  test('without the secret there is no reader', async ({ request }) => {
    for (const path of [`/reader/${BOOK_ID}`, `/books/${BOOK_ID}/file`, '/auth/me']) {
      expect((await request.get(host.origin + path)).status()).toBe(403)
    }
  })
})
