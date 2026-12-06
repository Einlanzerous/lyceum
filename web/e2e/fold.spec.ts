import { test, expect, type Page, type Browser } from '@playwright/test'

// Unfolded Galaxy Z Fold reader (LYCM-151, design frame 36b). The Android app's
// reader is this SPA inside the Android System WebView, so the layout switch
// keys on that user agent plus a >= 600 CSS px window. Viewports are the Fold's
// in CSS px (px / 2.625): unfolded 1812x2176 -> 690x829, cover 904x2316 -> 344x882.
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

const iframeBodyFontPx = (page: Page): Promise<number> =>
  page
    .frameLocator('.reader__surface iframe')
    .locator('body')
    .evaluate((el) => parseFloat(getComputedStyle(el).fontSize))

const noHorizontalOverflow = (page: Page): Promise<boolean> =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

for (const width of [690, 759, 761, 820]) {
  test(`unfolded app at ${width} CSS px: wide single column`, async ({ browser }, info) => {
    const page = await open(browser, { ua: WEBVIEW_UA, width, height: 829 })
    await expect(page.locator('.reader')).toHaveAttribute('data-layout', 'wide')
    expect(await iframeBodyFontPx(page)).toBe(18)
    // Touch only: tap zones, no arrows; the column is centred and capped.
    await expect(page.locator('.snav--next')).toBeHidden()
    await expect(page.locator('.tapzones')).toBeVisible()
    const box = (await page.locator('.reader__surface').boundingBox())!
    expect(box.width).toBeLessThanOrEqual(540)
    expect(Math.abs(box.x + box.width / 2 - width / 2)).toBeLessThan(1)
    await expect(page.locator('.circle--aa')).toHaveText('Aa')
    expect(await noHorizontalOverflow(page)).toBe(true)
    if (width === 690) {
      await page.screenshot({ path: info.outputPath('unfolded-wide.png') })
      await page.locator('.circle--aa').click()
      await page.waitForTimeout(400) // let the popover finish fading in
      await page.screenshot({ path: info.outputPath('unfolded-wide-aa.png') })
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
  test('lays out two pages with nothing across the crease; halves turn one spread', async ({
    browser,
  }, info) => {
    const page = await open(browser, {
      ua: WEBVIEW_UA,
      width: 690,
      height: 829,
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
    const crossings = await frame.locator('body').evaluate((body, gap) => {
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
    }, 72)
    expect(crossings).toBe(0)
    await expect(page.locator('.spread__num--l')).toHaveText(/\d+/, { timeout: 20_000 })
    await page.waitForTimeout(500) // the 'resumed' pill fades out later; settle first
    await page.screenshot({ path: info.outputPath('spread.png') })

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

  test('defaults to Auto: Spread at 100%, Single once a half drops under 40ch', async ({
    browser,
  }, info) => {
    const page = await open(browser, { ua: WEBVIEW_UA, width: 690, height: 829, layout: 'auto' })
    await expect(page.locator('.reader')).toHaveAttribute('data-layout', 'spread')
    // The chrome starts hidden in a spread; bring it back, then open Aa.
    await page.touchscreen.tap(345, 20)
    await page.locator('.circle--aa').click()
    await expect(seg(page, 'Auto')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByText('picks Spread once each half fits 40ch')).toBeVisible()
    await page.waitForTimeout(400)
    await page.screenshot({ path: info.outputPath('layout-popover.png') })
    // Step text size up across the threshold; Auto flips to Single.
    for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Larger text' }).click()
    await expect(page.locator('.reader')).toHaveAttribute('data-layout', 'wide')
    // ...and back down.
    for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Smaller text' }).click()
    await expect(page.locator('.reader')).toHaveAttribute('data-layout', 'spread')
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
