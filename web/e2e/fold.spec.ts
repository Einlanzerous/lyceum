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
  opts: { ua?: string; width: number; height: number },
): Promise<Page> {
  const ctx = await browser.newContext({
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:5180',
    userAgent: opts.ua,
    viewport: { width: opts.width, height: opts.height },
    deviceScaleFactor: 2.625,
  })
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
