import { describe, expect, it } from 'vitest'
import {
  BASE_FONT_PX,
  UNFOLDED_BASE_FONT_PX,
  UNFOLDED_MIN_WIDTH,
  baseFontPxFor,
  isAndroidWebView,
  SPREAD_BASE_FONT_PX,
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
    expect(resolveReaderLayout({ androidWebView: true, widthPx: UNFOLDED_MIN_WIDTH })).toBe('wide')
    expect(resolveReaderLayout({ androidWebView: true, widthPx: 690 })).toBe('wide')
    expect(resolveReaderLayout({ androidWebView: true, widthPx: 759 })).toBe('wide')
    expect(resolveReaderLayout({ androidWebView: true, widthPx: 761 })).toBe('wide')
  })
  it('stays standard on the folded cover screen', () => {
    expect(resolveReaderLayout({ androidWebView: true, widthPx: 344 })).toBe('standard')
    expect(resolveReaderLayout({ androidWebView: true, widthPx: 599 })).toBe('standard')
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

describe('spread layout (LYCM-152)', () => {
  it('is chosen only when unfolded in the app and spread is asked for', () => {
    const base = { androidWebView: true, widthPx: 690 }
    expect(resolveReaderLayout({ ...base, preference: 'spread' })).toBe('spread')
    expect(resolveReaderLayout({ ...base, preference: 'single' })).toBe('wide')
    expect(resolveReaderLayout({ ...base })).toBe('wide')
    expect(resolveReaderLayout({ ...base, widthPx: 344, preference: 'spread' })).toBe('standard')
    expect(
      resolveReaderLayout({ androidWebView: false, widthPx: 1280, preference: 'spread' }),
    ).toBe('standard')
  })

  it('sets type at 15px as drawn', () => {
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
