import { test, expect, type Page, type Browser, type BrowserContext } from '@playwright/test'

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

/**
 * Stop a spec moving the book's stored reading position (the unload flush is a
 * keepalive PUT that page.route cannot see) and count the saves it attempts.
 */
const swallowSaves = (ctx: BrowserContext): Promise<void> =>
  ctx.addInitScript(() => {
    const w = window as unknown as { __saves: number }
    w.__saves = 0
    const real = window.fetch.bind(window)
    window.fetch = (input, init) => {
      if (
        init?.method === 'PUT' &&
        String(input instanceof Request ? input.url : input).includes('/sync')
      ) {
        w.__saves++
        return Promise.resolve(new Response('{}', { status: 200 }))
      }
      return real(input, init)
    }
  })
const savesMade = (page: Page): Promise<number> =>
  page.evaluate(() => (window as unknown as { __saves: number }).__saves)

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
    }, info) => {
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
      await page.screenshot({ path: info.outputPath(`spread-chrome-${width}.png`) })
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

  // Not tied to one device: tall, squarish and wide unfolded viewports.
  for (const [width, height] of [
    [690, 829],
    [760, 1020], // tall unfolded
    [840, 840], // squarish
    [1088, 821],
  ] as const) {
    test(`${width}x${height}: a tap on the crease toggles the chrome and turns no page`, async ({
      browser,
    }) => {
      const page = await open(browser, { ua: WEBVIEW_UA, width, height, layout: 'spread' })
      const reader = page.locator('.reader')
      const first = await reader.getAttribute('data-cfi')
      await page.touchscreen.tap(width / 2, height / 2)
      await expect(reader).not.toHaveClass(/reader--chromeless/)
      await expect(page.locator('.circle--aa')).toBeVisible()
      await page.touchscreen.tap(width / 2 + 15, height / 2)
      await expect(reader).toHaveClass(/reader--chromeless/)
      expect(await reader.getAttribute('data-cfi')).toBe(first)
    })
  }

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

// A layout switch must never show the old and the new layout together: after
// tapping Auto while in Single the owner saw three pages (the old full-width
// column in the middle of the new spread, half pages at both edges).
test.describe('layout switch', () => {
  const WORDS_ID = process.env.E2E_WORDS_BOOK_ID
  test.skip(!WORDS_ID, 'set E2E_WORDS_BOOK_ID to a book made with the words fixture')

  /** Install a tight-loop check of what is on screen; read the violations back with `violations`. */
  const watchFrames = (page: Page, columns = true): Promise<void> =>
    page.evaluate((checkColumns) => {
      const w = window as unknown as { __bad: string[]; __frames: number; __gen?: number }
      w.__bad = []
      w.__frames = 0
      const gen = (w.__gen = (w.__gen ?? 0) + 1) // a new watcher retires the old loop
      const tick = (): void => {
        if (w.__gen !== gen) return
        w.__frames++
        const reader = document.querySelector('.reader')!
        const surface = document.querySelector('.reader__surface') as HTMLElement
        const hidden = reader.classList.contains('reader--relayout')
        const views = document.querySelectorAll('.reader__surface .epub-view').length
        const iframes = document.querySelectorAll('.reader__surface iframe').length
        if (views > 1 || iframes > 1) w.__bad.push(`${views} views / ${iframes} iframes`)
        const frame = surface.querySelector('iframe') as HTMLIFrameElement | null
        const doc = frame?.contentDocument
        if (checkColumns && !hidden && frame && doc?.body) {
          const box = surface.getBoundingClientRect()
          const off = frame.getBoundingClientRect()
          const want = reader.getAttribute('data-layout') === 'spread' ? 2 : 1
          // What the layout dictates, from the surface alone: `want` columns, each
          // `step` wide with the gutter inside it, the section a whole number of
          // pages, and the scroll offset on a page boundary.
          const holder = frame.closest('.epub-container') as HTMLElement
          const cw = holder.clientWidth
          const step = cw / want
          const rest = holder.scrollLeft % cw
          if (Math.min(rest, cw - rest) > 2)
            w.__bad.push(`scroll offset ${holder.scrollLeft} is not on a page of ${cw}px`)
          const pages = off.width / cw
          if (Math.abs(pages - Math.round(pages)) * cw > 3)
            w.__bad.push(`section is ${off.width}px: not a whole number of ${cw}px pages`)
          // One box fragment per paragraph per column: its left edge is the column's.
          const cols: { l: number; w: number }[] = []
          const rects = [...doc.body.querySelectorAll('p, h1, h2')].flatMap((e) => [
            ...e.getClientRects(),
          ])
          for (const r of rects) {
            const l = r.left + off.left
            // Any column touching the surface counts, including one cut off at an edge.
            if (r.width > 150 && l < box.right - 2 && l + r.width > box.left + 2)
              cols.push({ l, w: r.width })
          }
          const starts = [...new Set(cols.map((c) => Math.round(c.l)))]
          if (starts.length > want)
            w.__bad.push(`${starts.length} columns on screen in a ${want}-column layout`)
          if (starts.some((x) => x < box.left - 2))
            w.__bad.push(`a column is cut off at the left edge (starts ${Math.min(...starts)})`)
          if (starts.length > 1) {
            // Columns sit one step apart, wherever the first one starts.
            const first = Math.min(...starts)
            for (const x of starts) {
              const k = (x - first) / step
              if (Math.abs(k - Math.round(k)) * step > 3)
                w.__bad.push(`columns at ${starts.join('/')} are not ${Math.round(step)}px apart`)
            }
          }
          const widest = Math.max(...cols.map((c) => c.w), 0)
          if (widest > step + 1 || (widest > 0 && widest < step * 0.6))
            w.__bad.push(
              `widest column is ${Math.round(widest)}px for a ${Math.round(step)}px step`,
            )
        }
        setTimeout(tick, 2)
      }
      tick()
    }, columns)
  const violations = async (page: Page): Promise<string[]> => {
    const out = await page.evaluate(() => {
      const w = window as unknown as { __bad: string[]; __frames: number }
      return { bad: [...new Set(w.__bad)], frames: w.__frames }
    })
    expect(out.frames, 'the frame watcher ran').toBeGreaterThan(20)
    return out.bad
  }

  test('only the new layout is ever on screen, and the position stays', async ({
    browser,
  }, info) => {
    const W = 1088
    const H = 821
    const ctx = await browser.newContext({
      baseURL: process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:5180',
      userAgent: WEBVIEW_UA,
      viewport: { width: W, height: H },
      deviceScaleFactor: 1,
      hasTouch: true,
    })
    await ctx.addInitScript(() => {
      if (!localStorage.getItem('lyceum.unfoldedLayout'))
        localStorage.setItem('lyceum.unfoldedLayout', 'single')
    })
    // Reading into the book must not move the stored position under the other specs.
    await swallowSaves(ctx)
    const page = await ctx.newPage()
    await page.goto(`/reader/${WORDS_ID}`)
    await expect(page.locator('.overlay')).toHaveCount(0, { timeout: 20_000 })
    const reader = page.locator('.reader')
    await expect.poll(() => reader.getAttribute('data-cfi')).not.toBe('')
    for (let i = 0; i < 4; i++) {
      const before = await reader.getAttribute('data-cfi')
      await page.touchscreen.tap(W - 40, 400)
      await expect.poll(() => reader.getAttribute('data-cfi'), { timeout: 20_000 }).not.toBe(before)
    }
    await page.waitForTimeout(1500)
    const savedBefore = await savesMade(page)
    const firstWord = (await visibleWordsOnScreen(page)).split(' ')[0]!
    expect(firstWord).not.toBe('')

    await page.locator('.circle--aa').click()
    const seg = (name: string) =>
      page.getByRole('group', { name: 'Layout when unfolded' }).getByRole('button', { name })
    await expect(seg('Auto')).toBeVisible()
    await watchFrames(page)

    const settle = async (layout: 'spread' | 'wide', label: string): Promise<void> => {
      await expect(reader, label).toHaveAttribute('data-layout', layout, { timeout: 10_000 })
      await expect(reader, label).not.toHaveClass(/reader--relayout/, { timeout: 10_000 })
      // Exactly one rendered section; its text is the one the reader had.
      await expect(page.locator('.reader__surface .epub-view'), label).toHaveCount(1)
      await expect(page.locator('.reader__surface iframe'), label).toHaveCount(1)
    }
    const shot = (name: string): Promise<Buffer> =>
      page.screenshot({ path: info.outputPath(`${name}.png`) })

    const hop: [string, () => Promise<void>, 'spread' | 'wide'][] = [
      ['Single -> Auto (Spread at 1088)', () => seg('Auto').click(), 'spread'],
      ['Auto -> Single', () => seg('Single').click(), 'wide'],
      ['Single -> Spread', () => seg('Spread').click(), 'spread'],
      ['Spread -> Single', () => seg('Single').click(), 'wide'],
      ['Single -> Auto again', () => seg('Auto').click(), 'spread'],
    ]
    for (const [label, act, layout] of hop) {
      await act()
      await page.waitForTimeout(40)
      await shot(`just-after-${layout}`)
      await settle(layout, label)
      await page.waitForTimeout(600)
      await shot(`settled-${layout}`)
      expect.soft(await visibleWordsOnScreen(page), `${label}: position kept`).toContain(firstWord)
    }

    // Auto flipping because the text size changes.
    for (let i = 0; i < 5; i++) await page.getByRole('button', { name: 'Larger text' }).click()
    await settle('wide', 'text size up flips Auto to Single')
    for (let i = 0; i < 5; i++) await page.getByRole('button', { name: 'Smaller text' }).click()
    await settle('spread', 'text size down flips Auto back to Spread')

    // Rapid taps, the popover open all the while.
    for (let i = 0; i < 9; i++)
      await seg(['Single', 'Spread', 'Auto'][i % 3]!).click({ noWaitAfter: true })
    await settle('spread', 'rapid taps end on Auto = Spread')

    expect(await violations(page), 'no frame ever showed two layouts or two views').toEqual([])
    // Window resize across the Auto threshold (Auto at 690 and 600px is Single).
    // Between the window changing and the app hearing about it the old layout is
    // legitimately still there, so this part only insists on a single view.
    await watchFrames(page, false)
    for (const w of [690, 1088, 600, 1088]) {
      await page.setViewportSize({ width: w, height: H })
      await page.waitForTimeout(60)
    }
    await settle('spread', 'resize back to 1088')
    await page.waitForTimeout(800)

    expect(await violations(page), 'no frame ever showed two layouts or two views').toEqual([])
    expect(await savesMade(page), 'a layout switch writes no reading position').toBe(savedBefore)
    await ctx.close()
  })

  // The owner's device: Auto -> Spread -> Single -> Auto left the page stuck on
  // a half-cut column, a full column and another half-cut column, with the Aa
  // popover still open. Same sequence, with and without waiting between taps,
  // tapped quickly, at several window sizes (no device numbers in the checks:
  // they come from the surface the layout is given).
  for (const [W, H] of [
    [1088, 821],
    [900, 760],
    [1280, 800],
  ] as const) {
    test(`Auto > Spread > Single > Auto at ${W}px leaves every column where the layout puts it`, async ({
      browser,
    }, info) => {
      const ctx = await browser.newContext({
        baseURL: process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:5180',
        userAgent: WEBVIEW_UA,
        viewport: { width: W, height: H },
        deviceScaleFactor: 1,
        hasTouch: true,
      })
      await swallowSaves(ctx)
      const page = await ctx.newPage()
      await page.goto(`/reader/${WORDS_ID}`)
      await expect(page.locator('.overlay')).toHaveCount(0, { timeout: 20_000 })
      const reader = page.locator('.reader')
      await expect.poll(() => reader.getAttribute('data-cfi')).not.toBe('')
      const showChrome = async (): Promise<void> => {
        if (await reader.evaluate((el) => el.classList.contains('reader--chromeless')))
          await page.touchscreen.tap(W / 2, 20)
        await expect(reader).not.toHaveClass(/reader--chromeless/)
      }
      // Start from the top of the chapter whatever position is stored, then read
      // well into it: a deep position is what a stale offset breaks.
      await showChrome()
      await page.getByRole('button', { name: 'Contents' }).click()
      await page.locator('.toc__item').first().click()
      await page.waitForTimeout(800)
      for (let i = 0; i < 6; i++) {
        const before = await reader.getAttribute('data-cfi')
        await page.touchscreen.tap(W - 40, 400)
        // Stop at the end of the book (a stored position may be deep already).
        const moved = await expect
          .poll(() => reader.getAttribute('data-cfi'), { timeout: 3_000 })
          .not.toBe(before)
          .then(
            () => true,
            () => false,
          )
        if (!moved) break
      }
      await page.waitForTimeout(800)
      const firstWord = (await visibleWordsOnScreen(page)).split(' ')[0]!
      await showChrome() // then the popover, which stays open
      await page.locator('.circle--aa').click()
      const seg = (name: string) =>
        page.getByRole('group', { name: 'Layout when unfolded' }).getByRole('button', { name })
      await expect(seg('Auto')).toBeVisible()
      await watchFrames(page)

      for (const gap of [1200, 300, 0]) {
        for (const name of ['Auto', 'Spread', 'Single', 'Auto']) {
          await seg(name).click({ noWaitAfter: true })
          if (gap) await page.waitForTimeout(gap)
        }
        await expect(reader).not.toHaveClass(/reader--relayout/, { timeout: 15_000 })
        await page.waitForTimeout(700)
        await expect(page.locator('.reader__surface .epub-view')).toHaveCount(1)
        expect(await visibleWordsOnScreen(page), `after taps ${gap}ms apart`).toContain(firstWord)
        await page.screenshot({ path: info.outputPath(`four-step-${W}-${gap}.png`) })
        // The popover is still open the whole time, as on the device.
        await expect(seg('Auto')).toBeVisible()
      }
      expect(await violations(page), 'no frame showed a column off its place').toEqual([])
      await ctx.close()
    })
  }

  async function visibleWordsOnScreen(page: Page): Promise<string> {
    return page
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
          for (const m of (n.textContent ?? '').matchAll(/wd\d{5}/g)) {
            const r = doc.createRange()
            r.setStart(n, m.index!)
            r.setEnd(n, m.index! + m[0].length)
            const b = r.getClientRects()[0]
            if (b && b.left >= left - 1 && b.right <= right + 1) out.push(m[0])
          }
        }
        return out.join(' ')
      })
  }
})
