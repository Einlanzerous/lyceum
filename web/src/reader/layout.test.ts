import { FONT_SIZES } from './theme'
import { describe, expect, it } from 'vitest'
import {
  BASE_FONT_PX,
  UNFOLDED_BASE_FONT_PX,
  UNFOLDED_MIN_WIDTH,
  baseFontPxFor,
  isAndroidWebView,
  CH_EM,
  SPREAD_BASE_FONT_PX,
  SPREAD_MIN_CH,
  autoPrefersSpread,
  spreadCharsPerLine,
  resolveReaderLayout,
  spreadGapPx,
  wideColumnWidthPx,
} from './layout'

const WEBVIEW_UA =
  'Mozilla/5.0 (Linux; Android 15; SM-F966B Build/AP3A.240905.015.A2; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36'
const ANDROID_CHROME_UA =
  'Mozilla/5.0 (Linux; Android 15; SM-F966B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
const FIREFOX_DESKTOP_UA = 'Mozilla/5.0 (X11; Linux x86_64; rv:160.0) Gecko/20100101 Firefox/160.0'

describe('isAndroidWebView', () => {
  it('recognises the Android System WebView', () => {
    expect(isAndroidWebView(WEBVIEW_UA)).toBe(true)
  })
  it('does not match a browser, on Android or elsewhere', () => {
    expect(isAndroidWebView(ANDROID_CHROME_UA)).toBe(false)
    expect(isAndroidWebView(FIREFOX_DESKTOP_UA)).toBe(false)
    expect(isAndroidWebView('')).toBe(false)
  })
})

describe('resolveReaderLayout', () => {
  it('is wide in the app from 600 CSS px, on either side of the 760px phone breakpoint', () => {
    expect(
      resolveReaderLayout({
        androidWebView: true,
        widthPx: UNFOLDED_MIN_WIDTH,
        preference: 'single',
      }),
    ).toBe('wide')
    expect(resolveReaderLayout({ androidWebView: true, widthPx: 690, preference: 'single' })).toBe(
      'wide',
    )
    expect(resolveReaderLayout({ androidWebView: true, widthPx: 759, preference: 'single' })).toBe(
      'wide',
    )
    expect(resolveReaderLayout({ androidWebView: true, widthPx: 761, preference: 'single' })).toBe(
      'wide',
    )
  })
  it('stays standard on the folded cover screen', () => {
    expect(resolveReaderLayout({ androidWebView: true, widthPx: 344, preference: 'single' })).toBe(
      'standard',
    )
    expect(resolveReaderLayout({ androidWebView: true, widthPx: 599, preference: 'single' })).toBe(
      'standard',
    )
  })
  it('never changes a browser, however wide', () => {
    expect(resolveReaderLayout({ androidWebView: false, widthPx: 1920 })).toBe('standard')
    expect(resolveReaderLayout({ androidWebView: false, widthPx: 690 })).toBe('standard')
  })
})

describe('baseFontPxFor', () => {
  it('steps type up to 18px only in the wide layout', () => {
    expect(baseFontPxFor('wide')).toBe(UNFOLDED_BASE_FONT_PX)
    expect(baseFontPxFor('standard')).toBe(BASE_FONT_PX)
    expect(UNFOLDED_BASE_FONT_PX).toBe(18)
  })
})

describe('unfolded layout preference (LYCM-152, LYCM-153)', () => {
  const base = { androidWebView: true, widthPx: 690 }

  it('Spread and Single force their layout whatever the text size', () => {
    expect(resolveReaderLayout({ ...base, preference: 'spread', fontPct: 200 })).toBe('spread')
    expect(resolveReaderLayout({ ...base, preference: 'single', fontPct: 80 })).toBe('wide')
  })

  it('Auto is the default and follows the 40ch rule', () => {
    expect(resolveReaderLayout({ ...base, widthPx: 1088, fontPct: 100 })).toBe('spread')
    expect(resolveReaderLayout({ ...base, widthPx: 1088, preference: 'auto', fontPct: 175 })).toBe(
      'wide',
    )
    expect(resolveReaderLayout({ ...base, fontPct: 100 })).toBe('wide')
  })

  it('never applies folded or in a browser', () => {
    expect(resolveReaderLayout({ ...base, widthPx: 344, preference: 'spread' })).toBe('standard')
    expect(
      resolveReaderLayout({ androidWebView: false, widthPx: 1280, preference: 'spread' }),
    ).toBe('standard')
  })

  it('sets spread type at 15px as drawn', () => {
    expect(baseFontPxFor('spread')).toBe(SPREAD_BASE_FONT_PX)
    expect(SPREAD_BASE_FONT_PX).toBe(15)
  })

  it('shrinks the gutter on narrow windows and caps it at the drawn 86px', () => {
    expect(spreadGapPx(690)).toBe(72)
    expect(spreadGapPx(820)).toBe(86)
    expect(spreadGapPx(1400)).toBe(86)
    expect(spreadGapPx(600)).toBe(63)
  })
})

describe('Auto threshold: each half fits 40ch', () => {
  it('flips exactly where a half drops under 40ch as the ladder steps up', () => {
    const results = FONT_SIZES.map((pct) => [pct, autoPrefersSpread(1088, pct)] as const)
    // Monotonic: spread at small sizes, then single from some step on.
    const firstSingle = results.findIndex(([, spread]) => !spread)
    expect(firstSingle).toBeGreaterThan(0)
    expect(results.slice(firstSingle).every(([, spread]) => !spread)).toBe(true)
    expect(results.slice(0, firstSingle).every(([, spread]) => spread)).toBe(true)
    // The line each side of the flip straddles 40ch.
    const [lastSpread] = results[firstSingle - 1]!
    const [firstSinglePct] = results[firstSingle]!
    expect(spreadCharsPerLine(1088, lastSpread)).toBeGreaterThanOrEqual(SPREAD_MIN_CH)
    expect(spreadCharsPerLine(1088, firstSinglePct)).toBeLessThan(SPREAD_MIN_CH)
  })

  it('at 100%: Spread on the real 1088px unfolded Fold, Single at 690px and 600px', () => {
    expect(autoPrefersSpread(1088, 100)).toBe(true)
    expect(spreadCharsPerLine(1088, 100)).toBeCloseTo(61, 0)
    expect(autoPrefersSpread(690, 100)).toBe(false)
    expect(autoPrefersSpread(600, 100)).toBe(false)
  })

  it('at 1088px Spread holds up to 150% text and Single takes over at 175%', () => {
    expect(autoPrefersSpread(1088, 150)).toBe(true)
    expect(autoPrefersSpread(1088, 175)).toBe(false)
  })

  it('re-evaluates with the window and the text size', () => {
    expect(autoPrefersSpread(690, 90)).toBe(true)
    expect(autoPrefersSpread(690, 100)).toBe(false)
    expect(autoPrefersSpread(820, 100)).toBe(true)
    expect(autoPrefersSpread(820, 110)).toBe(false)
  })

  it('uses a character width measured on real text, not the mock caption', () => {
    expect(CH_EM).toBe(0.5)
    // A 458px half at 15px: the 57 characters a full line measured at 0.535em
    // is within 10% of what 0.5em predicts.
    expect(458 / (CH_EM * 15)).toBeGreaterThan(57 * 0.95)
  })
})

describe('wideColumnWidthPx (LYCM-151)', () => {
  it('is about 70% of the real 1088px unfolded Fold, wider than the 720px reader it replaces', () => {
    expect(wideColumnWidthPx(1088)).toBe(762)
    expect(wideColumnWidthPx(1088)).toBeGreaterThan(720)
  })
  it('is never narrower than the pre-LYCM-151 reader, down to 600px', () => {
    for (const w of [600, 690, 759, 761, 820, 1088]) {
      expect(wideColumnWidthPx(w)).toBeGreaterThanOrEqual(Math.min(720, w - 40))
      expect(wideColumnWidthPx(w)).toBeLessThanOrEqual(w)
    }
    expect(wideColumnWidthPx(690)).toBe(650)
  })
})
