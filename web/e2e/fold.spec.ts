import { test, expect, type Page, type Browser } from '@playwright/test'

// Unfolded Galaxy Z Fold reader (LYCM-151, design frame 36b). The Android app's
// reader is this SPA inside the Android System WebView, so the layout switch
// keys on that user agent plus a >= 600 CSS px window. Viewports are the Fold's
// in CSS px (px / 2.625): unfolded 1812x2176 -> 690x829, cover 904x2316 -> 344x882.
// Mirrors wideColumnWidthPx in src/reader/layout.ts (kept local: specs do not import app code).
const wideColumnWidthPx = (w: number): number =>
  Math.round(Math.min(w, Math.max(0.7 * w, Math.min(720, w - 40))))

const BOOK_ID = process.env.E2E_BOOK_ID ?? '1'

const WEBVIEW_UA =
  'Mozilla/5.0 (Linux; Android 15; SM-F966B Build/AP3A.240905.015.A2; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36'

async function open(
  browser: Browser,
  opts: {
    ua?: string
    width: number
    height: number
    /** The persisted unfolded-layout preference; the 151 cases pin 'single'. */
    layout?: 'auto' | 'spread' | 'single'
  },
): Promise<Page> {
  const ctx = await browser.newContext({
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:5180',
    userAgent: opts.ua,
    viewport: { width: opts.width, height: opts.height },
    deviceScaleFactor: 2.625,
    hasTouch: !!opts.ua,
  })
  const layout = opts.layout ?? 'single'
  // 'auto' is the real default: leave the key unset. Set it only when absent so
  // a reload inside a test sees what the app itself persisted.
  if (layout !== 'auto') {
    await ctx.addInitScript((value) => {
      if (!localStorage.getItem('lyceum.unfoldedLayout'))
        localStorage.setItem('lyceum.unfoldedLayout', value)
    }, layout)
  }
  const page = await ctx.newPage()
  await page.goto(`/reader/${BOOK_ID}`)
  await expect(page.locator('.reader__surface iframe')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('.overlay')).toHaveCount(0, { timeout: 20_000 })
  await expect.poll(() => page.locator('.reader').getAttribute('data-cfi')).not.toBe('')
  return page
}

/**
 * Text rects on screen that intersect a header control (back, title block, Aa,
 * contents). Empty means the chrome sits clear of the text. The rects come from
 * the section's own text ranges, mapped out of the iframe.
 */
const textUnderHeader = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const frame = document.querySelector('.reader__surface iframe') as HTMLIFrameElement
    const off = frame.getBoundingClientRect()
    const doc = frame.contentDocument!
    const range = doc.createRange()
    range.selectNodeContents(doc.body)
    const vw = window.innerWidth
    const texts = [...range.getClientRects()]
      .map((r) => ({
        l: r.left + off.left,
        t: r.top + off.top,
        r: r.right + off.left,
        b: r.bottom + off.top,
      }))
      .filter((r) => r.r > 0 && r.l < vw && r.b > 0 && r.r > r.l && r.b > r.t)
    const controls = [...document.querySelectorAll('.rbar button, .rbar__center')]
      .map((e) => ({ name: e.className || e.tagName, rect: e.getBoundingClientRect() }))
      .filter((c) => c.rect.width > 0 && c.rect.height > 0)
    const hits: string[] = []
    const band = document.querySelector('.rbar')!.getBoundingClientRect().bottom
    const surfaceTop = document.querySelector('.reader__surface')!.getBoundingClientRect().top
    if (surfaceTop < band)
      hits.push(`surface starts at ${surfaceTop}, inside the header band (${band})`)
    for (const c of controls)
      for (const t of texts)
        if (t.l < c.rect.right && t.r > c.rect.left && t.t < c.rect.bottom && t.b > c.rect.top)
          hits.push(`${c.name} x text@${Math.round(t.l)},${Math.round(t.t)}`)
    return hits
  })

const iframeBodyFontPx = (page: Page): Promise<number> =>
  page
    .frameLocator('.reader__surface iframe')
    .locator('body')
    .evaluate((el) => parseFloat(getComputedStyle(el).fontSize))

const noHorizontalOverflow = (page: Page): Promise<boolean> =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

for (const width of [600, 690, 759, 761, 820, 1088]) {
  test(`unfolded app at ${width} CSS px: wide single column`, async ({ browser }, info) => {
    const page = await open(browser, { ua: WEBVIEW_UA, width, height: width === 1088 ? 821 : 829 })
    await expect(page.locator('.reader')).toHaveAttribute('data-layout', 'wide')
    expect(await iframeBodyFontPx(page)).toBe(18)
    // Touch only: tap zones, no arrows; the column is centred and capped.
    await expect(page.locator('.snav--next')).toBeHidden()
    await expect(page.locator('.tapzones')).toBeVisible()
    const box = (await page.locator('.reader__surface').boundingBox())!
    // ~70% of the window (never narrower than the pre-LYCM-151 reader), centred.
    expect(box.width).toBeGreaterThanOrEqual(Math.min(0.7 * width, width - 40) - 1)
    expect(box.width).toBeLessThanOrEqual(width)
    expect(Math.round(box.width)).toBe(wideColumnWidthPx(width))
    expect(Math.abs(box.x + box.width / 2 - width / 2)).toBeLessThan(1)
    await expect(page.locator('.circle--aa')).toHaveText('Aa')
    expect(await noHorizontalOverflow(page)).toBe(true)
    // Chrome is showing here: no header control may sit on a line of text.
    await expect(page.locator('.reader')).not.toHaveClass(/reader--chromeless/)
    expect(await textUnderHeader(page)).toEqual([])
    if (width === 690 || width === 1088) {
      await page.screenshot({ path: info.outputPath(`unfolded-wide-${width}.png`) })
      await page.locator('.circle--aa').click()
      await page.waitForTimeout(400) // let the popover finish fading in
      await page.screenshot({ path: info.outputPath(`unfolded-wide-aa-${width}.png`) })
    }
  })
}

test('the size control steps from the 18px default', async ({ browser }) => {
  const page = await open(browser, { ua: WEBVIEW_UA, width: 690, height: 829 })
  await page.locator('.circle--aa').click()
  await page.getByRole('button', { name: 'Larger text' }).click()
  await expect.poll(() => iframeBodyFontPx(page)).toBeCloseTo(19.8, 1)
  await page.getByRole('button', { name: 'Smaller text' }).click()
  await page.getByRole('button', { name: 'Smaller text' }).click()
  await expect.poll(() => iframeBodyFontPx(page)).toBeCloseTo(16.2, 1)
})

test('folded cover screen keeps the phone reader', async ({ browser }, info) => {
  const page = await open(browser, { ua: WEBVIEW_UA, width: 344, height: 882 })
  await expect(page.locator('.reader')).toHaveAttribute('data-layout', 'standard')
  expect(await iframeBodyFontPx(page)).toBe(16)
  await expect(page.locator('.tapzones')).toBeVisible()
  expect(await noHorizontalOverflow(page)).toBe(true)
  await page.screenshot({ path: info.outputPath('folded.png') })
})

test('a desktop browser is unchanged, however wide', async ({ browser }) => {
  for (const width of [690, 1280]) {
    const page = await open(browser, { width, height: 800 })
    await expect(page.locator('.reader')).toHaveAttribute('data-layout', 'standard')
    expect(await iframeBodyFontPx(page)).toBe(16)
    await page.context().close()
  }
})

// LYCM-152, frame 36a.
test.describe('two-page spread', () => {
  for (const [width, height] of [
    [690, 829],
    [1088, 821], // the real unfolded Fold, in CSS px
  ] as const) {
    test(`${width}px: two pages with nothing across the crease; halves turn one spread`, async ({
      browser,
    }, info) => {
      const page = await open(browser, {
        ua: WEBVIEW_UA,
        width,
        height,
        layout: 'spread',
      })
      await expect(page.locator('.reader')).toHaveAttribute('data-layout', 'spread')
      expect(await iframeBodyFontPx(page)).toBe(15)
      await expect(page.locator('.spread__head--l')).toBeVisible()
      await expect(page.locator('.spread__num--r')).toBeVisible()
      await expect(page.locator('.spread__line')).toBeVisible()
      // The chrome starts hidden, as drawn.
      await expect(page.locator('.reader')).toHaveClass(/reader--chromeless/)

      const frame = page.frameLocator('.reader__surface iframe')
      // Every text line in view sits wholly on one side of the crease.
      const crossings = await frame.locator('body').evaluate(
        (body, gap) => {
          const doc = body.ownerDocument
          const view = doc.defaultView!
          const centre = view.innerWidth / 2
          let bad = 0
          const walker = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT)
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            const range = doc.createRange()
            range.selectNodeContents(n)
            for (const r of Array.from(range.getClientRects())) {
              if (r.right < 0 || r.left > view.innerWidth) continue // not on this spread
              if (r.left < centre - gap / 2 + 1 && r.right > centre - gap / 2 + 1) bad++
              if (r.left < centre + gap / 2 - 1 && r.right > centre + gap / 2 + 1) bad++
            }
          }
          return bad
        },
        Math.min(86, Math.round(width * 0.105)),
      )
      expect(crossings).toBe(0)
      await expect(page.locator('.spread__num--l')).toHaveText(/\d+/, { timeout: 20_000 })
      await page.waitForTimeout(500) // the 'resumed' pill fades out later; settle first
      await page.screenshot({ path: info.outputPath(`spread-${width}.png`) })

      const reader = page.locator('.reader')
      const first = await reader.getAttribute('data-cfi')
      const rect = (await page.locator('.reader__surface').boundingBox())!
      // Right half -> next spread.
      await page.touchscreen.tap(rect.x + rect.width * 0.8, 400)
      await expect.poll(() => reader.getAttribute('data-cfi'), { timeout: 20_000 }).not.toBe(first)
      // Left half -> back to where we were.
      await page.touchscreen.tap(rect.x + rect.width * 0.2, 400)
      await expect.poll(() => reader.getAttribute('data-cfi'), { timeout: 20_000 }).toBe(first)
    })
  }

  for (const [width, height] of [
    [690, 829],
    [1088, 821],
  ] as const) {
    test(`${width}px: chrome clears the text, and toggling it does not move the page`, async ({
      browser,
    }) => {
      const page = await open(browser, { ua: WEBVIEW_UA, width, height, layout: 'spread' })
      await expect(page.locator('.reader')).toHaveClass(/reader--chromeless/)
      const firstLine = () =>
        page
          .frameLocator('.reader__surface iframe')
          .locator('body')
          .evaluate((body) => {
            const doc = body.ownerDocument
            const r = doc.createRange()
            r.selectNodeContents(body)
            const rects = [...r.getClientRects()].filter(
              (x) => x.left >= 0 && x.left < doc.defaultView!.innerWidth,
            )
            return Math.round(Math.min(...rects.map((x) => x.top)))
          })
      const cfi = await page.locator('.reader').getAttribute('data-cfi')
      const before = await firstLine()
      await page.touchscreen.tap(width / 2, 20)
      await expect(page.locator('.reader')).not.toHaveClass(/reader--chromeless/)
      await page.waitForTimeout(500)
      expect(await textUnderHeader(page)).toEqual([])
      expect(await firstLine()).toBe(before)
      expect(await page.locator('.reader').getAttribute('data-cfi')).toBe(cfi)
    })
  }

  test('the top edge brings the chrome back (and Aa and back are reachable)', async ({
    browser,
  }, info) => {
    const page = await open(browser, {
      ua: WEBVIEW_UA,
      width: 690,
      height: 829,
      layout: 'spread',
    })
    await page.touchscreen.tap(345, 20)
    await expect(page.locator('.reader')).not.toHaveClass(/reader--chromeless/)
    await expect(page.locator('.circle--aa')).toBeVisible()
    await page.waitForTimeout(500) // chrome fade
    await page.screenshot({ path: info.outputPath('spread-chrome.png') })
    expect(await textUnderHeader(page)).toEqual([])
    await page.touchscreen.tap(345, 20)
    await expect(page.locator('.reader')).toHaveClass(/reader--chromeless/)
  })

  test('single is unchanged and the folded screen never spreads', async ({ browser }) => {
    const single = await open(browser, {
      ua: WEBVIEW_UA,
      width: 690,
      height: 829,
      layout: 'single',
    })
    await expect(single.locator('.reader')).toHaveAttribute('data-layout', 'wide')
    const folded = await open(browser, {
      ua: WEBVIEW_UA,
      width: 344,
      height: 882,
      layout: 'spread',
    })
    await expect(folded.locator('.reader')).toHaveAttribute('data-layout', 'standard')
    const desktop = await open(browser, { width: 1280, height: 800, layout: 'spread' })
    await expect(desktop.locator('.reader')).toHaveAttribute('data-layout', 'standard')
  })
})

// LYCM-153, frame 36b's Aa popover: "Layout when unfolded".
test.describe('layout setting', () => {
  const seg = (page: Page, name: string) =>
    page.getByRole('group', { name: 'Layout when unfolded' }).getByRole('button', { name })

  test('defaults to Auto: on the 1088px Fold Spread at 100%, Single once a half drops under 40ch', async ({
    browser,
  }, info) => {
    const page = await open(browser, { ua: WEBVIEW_UA, width: 1088, height: 821, layout: 'auto' })
    await expect(page.locator('.reader')).toHaveAttribute('data-layout', 'spread')
    // The chrome starts hidden in a spread; bring it back, then open Aa.
    await page.touchscreen.tap(544, 20)
    await page.locator('.circle--aa').click()
    await expect(seg(page, 'Auto')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByText('picks Spread once each half fits 40ch')).toBeVisible()
    await page.waitForTimeout(400)
    await page.screenshot({ path: info.outputPath('layout-popover-1088.png') })
    // 100% -> 110, 120, 130, 150: still Spread; the fifth step (175%) flips Auto to Single.
    for (let i = 0; i < 4; i++) await page.getByRole('button', { name: 'Larger text' }).click()
    await expect(page.locator('.reader')).toHaveAttribute('data-layout', 'spread')
    await page.getByRole('button', { name: 'Larger text' }).click()
    await expect(page.locator('.reader')).toHaveAttribute('data-layout', 'wide')
    // ...and back down.
    await page.getByRole('button', { name: 'Smaller text' }).click()
    await expect(page.locator('.reader')).toHaveAttribute('data-layout', 'spread')
  })

  test('Auto at 100% is Single on narrower unfolded windows (690 and 600px)', async ({
    browser,
  }, info) => {
    for (const width of [690, 600]) {
      const page = await open(browser, { ua: WEBVIEW_UA, width, height: 829, layout: 'auto' })
      await expect(page.locator('.reader')).toHaveAttribute('data-layout', 'wide')
      if (width === 690) await page.screenshot({ path: info.outputPath('auto-690.png') })
    }
  })

  test('Single and Spread force their layout and persist across a reload', async ({ browser }) => {
    const page = await open(browser, { ua: WEBVIEW_UA, width: 690, height: 829, layout: 'auto' })
    await page.touchscreen.tap(345, 20)
    await page.locator('.circle--aa').click()
    await seg(page, 'Single').click()
    await expect(page.locator('.reader')).toHaveAttribute('data-layout', 'wide')
    // Spread-forcing: even at a size where Auto would choose Single.
    await page.getByRole('button', { name: 'Larger text' }).click()
    await page.getByRole('button', { name: 'Larger text' }).click()
    await page.getByRole('button', { name: 'Larger text' }).click()
    await seg(page, 'Spread').click()
    await expect(page.locator('.reader')).toHaveAttribute('data-layout', 'spread')
    await seg(page, 'Single').click()
    await page.reload()
    await expect(page.locator('.reader')).toHaveAttribute('data-layout', 'wide')
    expect(await page.evaluate(() => localStorage.getItem('lyceum.unfoldedLayout'))).toBe('single')
  })

  test('the control is absent folded and in a desktop browser', async ({ browser }) => {
    for (const opts of [
      { ua: WEBVIEW_UA, width: 344, height: 882 },
      { width: 1280, height: 800 },
    ]) {
      const page = await open(browser, { ...opts, layout: 'auto' })
      await page.getByRole('button', { name: 'Reading settings' }).click()
      await expect(page.getByRole('dialog', { name: 'Reading settings' })).toBeVisible()
      await expect(page.getByText('Layout when unfolded')).toHaveCount(0)
      await expect(page.locator('.reader')).toHaveAttribute('data-layout', 'standard')
    }
  })
})

// LYCM-154: fold / unfold and layout switches keep the first visible word on
// screen and never move the saved position. Needs the 'words' fixture (every
// word unique): `bun e2e/make-fixture.mjs out.epub <tag> words`, id in
// E2E_WORDS_BOOK_ID.
test.describe('fold anchoring', () => {
  const WORDS_ID = process.env.E2E_WORDS_BOOK_ID
  test.skip(!WORDS_ID, 'set E2E_WORDS_BOOK_ID to a book made with the words fixture')

  /** The unique words on screen, in reading order (the page the reader shows). */
  const visibleWords = (page: Page): Promise<string[]> =>
    page
      .frameLocator('.reader__surface iframe')
      .locator('body')
      .evaluate((body) => {
        const doc = body.ownerDocument
        const win = doc.defaultView!
        const holder = win.frameElement!.closest('.epub-container') as HTMLElement
        const left = holder.scrollLeft
        const right = left + holder.clientWidth
        const out: string[] = []
        const walker = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT)
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const text = n.textContent ?? ''
          for (const m of text.matchAll(/wd\d{5}/g)) {
            const r = doc.createRange()
            r.setStart(n, m.index!)
            r.setEnd(n, m.index! + m[0].length)
            for (const b of Array.from(r.getClientRects())) {
              if (
                b.left >= left - 1 &&
                b.right <= right + 1 &&
                b.top >= 0 &&
                b.bottom <= win.innerHeight
              ) {
                out.push(m[0])
                break
              }
            }
          }
        }
        return out
      })

  for (const [startLayout, unfoldedW, unfoldedH] of [
    ['single', 690, 829],
    ['spread', 690, 829],
    ['spread', 1088, 821], // the real unfolded Fold
  ] as const) {
    test(`ten fold/unfold cycles from ${startLayout} at ${unfoldedW}px: no drift, first word stays, nothing saved`, async ({
      browser,
    }) => {
      const ctx = await browser.newContext({
        baseURL: process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:5180',
        userAgent: WEBVIEW_UA,
        viewport: { width: unfoldedW, height: unfoldedH },
        deviceScaleFactor: 2.625,
        hasTouch: true,
      })
      await ctx.addInitScript((v) => {
        if (!localStorage.getItem('lyceum.unfoldedLayout'))
          localStorage.setItem('lyceum.unfoldedLayout', v)
      }, startLayout)
      const page = await ctx.newPage()
      const saved: string[] = []
      page.on('request', (r) => {
        if (r.method() === 'PUT' && r.url().includes('/sync'))
          saved.push(JSON.parse(r.postData()!).cfi)
      })
      await page.goto(`/reader/${WORDS_ID}`)
      await expect(page.locator('.overlay')).toHaveCount(0, { timeout: 20_000 })
      const reader = page.locator('.reader')
      const cfi = () => reader.getAttribute('data-cfi')
      await expect.poll(cfi).not.toBe('')

      // Read a way into the book by turning pages.
      for (let i = 0; i < 6; i++) {
        const before = await cfi()
        await page.touchscreen.tap(unfoldedW - 40, 400)
        await expect.poll(cfi, { timeout: 20_000 }).not.toBe(before)
      }
      await page.waitForTimeout(1500) // let the debounced save go out
      const anchorCfi = await cfi()
      const words = await visibleWords(page)
      expect(words.length).toBeGreaterThan(10)
      const firstWord = words[0]!
      const savedBefore = saved.length

      for (let i = 0; i < 10; i++) {
        await page.setViewportSize({ width: 344, height: 882 })
        await page.waitForTimeout(900)
        expect(await visibleWords(page), `folded, cycle ${i}`).toContain(firstWord)
        await page.setViewportSize({ width: unfoldedW, height: unfoldedH })
        await page.waitForTimeout(900)
        expect(await visibleWords(page), `unfolded, cycle ${i}`).toContain(firstWord)
        expect(await cfi(), `cycle ${i}`).toBe(anchorCfi)
      }
      await page.waitForTimeout(1500)
      // A reflow alone writes nothing.
      expect(saved.length).toBe(savedBefore)
      // Switching Spread / Single moves nothing either.
      await page.touchscreen.tap(unfoldedW / 2, 20)
      await page.locator('.circle--aa').click()
      const group = page.getByRole('group', { name: 'Layout when unfolded' })
      for (const name of ['Single', 'Spread', 'Single', 'Spread']) {
        await group.getByRole('button', { name }).click()
        // epub.js settles asynchronously after a re-layout; poll rather than sleep.
        await expect
          .poll(() => visibleWords(page), { message: `switch to ${name}`, timeout: 10_000 })
          .toContain(firstWord)
      }
      await page.waitForTimeout(1500)
      expect(await cfi()).toBe(anchorCfi)
      expect(saved.length).toBe(savedBefore)
    })
  }
})
