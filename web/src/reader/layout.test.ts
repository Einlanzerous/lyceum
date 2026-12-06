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
    expect(resolveReaderLayout({ ...base, fontPct: 100 })).toBe('spread')
    expect(resolveReaderLayout({ ...base, preference: 'auto', fontPct: 150 })).toBe('wide')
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
    const results = FONT_SIZES.map((pct) => [pct, autoPrefersSpread(690, pct)] as const)
    // Monotonic: spread at small sizes, then single from some step on.
    const firstSingle = results.findIndex(([, spread]) => !spread)
    expect(firstSingle).toBeGreaterThan(0)
    expect(results.slice(firstSingle).every(([, spread]) => !spread)).toBe(true)
    expect(results.slice(0, firstSingle).every(([, spread]) => spread)).toBe(true)
    // The line each side of the flip straddles 40ch.
    const [lastSpread] = results[firstSingle - 1]!
    const [firstSinglePct] = results[firstSingle]!
    expect(spreadCharsPerLine(690, lastSpread)).toBeGreaterThanOrEqual(SPREAD_MIN_CH)
    expect(spreadCharsPerLine(690, firstSinglePct)).toBeLessThan(SPREAD_MIN_CH)
  })

  it('re-evaluates with the window: wider fits more, narrower fewer', () => {
    expect(autoPrefersSpread(820, 130)).toBe(true)
    expect(autoPrefersSpread(600, 120)).toBe(false)
  })

  it('agrees with the frame: its 274px column at 15px is ~48ch', () => {
    expect(274 / (CH_EM * 15)).toBeGreaterThan(47)
    expect(274 / (CH_EM * 15)).toBeLessThan(49)
  })
})
