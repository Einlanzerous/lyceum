// Reader layout selection (LYCM-151). The Android app's reader is this SPA in a
// WebView, and on an unfolded Galaxy Z Fold it gets a roomier layout (design
// frame 36b). Desktop and tablet *browsers* must not change (epic LYCM-144 open
// question 14), so the rule needs two facts, not one: we are inside the Android
// WebView, and the window is at least 600 CSS px (= 600dp in a WebView) wide.
//
// The 760px breakpoint the reader's CSS uses for phones is deliberately not
// involved: an unfolded Fold is ~690 CSS px wide once the rail is gone, which
// sits below 760 yet is not a phone.

import { useLayoutPreference } from './layoutPreference'
import { onBeforeUnmount, onMounted, ref, computed, type ComputedRef, type Ref } from 'vue'

/** The width, in CSS px (dp in a WebView), from which the app is "unfolded". */
export const UNFOLDED_MIN_WIDTH = 600

/** Base type size, in px, that the 100% step of the size ladder means. */
export const BASE_FONT_PX = 16
/** Same, in the unfolded layouts (frame 36b: "type steps up to 18px"). */
export const UNFOLDED_BASE_FONT_PX = 18

/**
 * Reader column width at the 100% step, in px, in the wide single layout
 * (frame 36b: 540px drawn, about 65ch of 18px type). It scales with the size
 * ladder so the measure stays about 65 characters as type grows.
 */
export const WIDE_MEASURE_PX = 540

export type ReaderLayout = 'standard' | 'wide' | 'spread'

/** What the reader does when unfolded (the Aa popover's "Layout when unfolded"). */
export type UnfoldedPreference = 'auto' | 'spread' | 'single'

/**
 * Average advance of a character of running serif text, in em. Frame 36a calls
 * its 274px column at 15px type "~48ch", which is this ratio; Auto's "40ch" uses
 * the same yardstick so the two agree.
 */
export const CH_EM = 0.38
/** Each half must hold at least this many characters for Auto to pick Spread. */
export const SPREAD_MIN_CH = 40

/** Characters per line in one half of a spread at this window width and text size. */
export function spreadCharsPerLine(widthPx: number, fontPct: number): number {
  const column = widthPx / 2 - spreadGapPx(widthPx)
  return column / (CH_EM * SPREAD_BASE_FONT_PX * (fontPct / 100))
}

/** Auto's rule: Spread once each half fits 40ch at the current text size. */
export function autoPrefersSpread(widthPx: number, fontPct: number): boolean {
  return spreadCharsPerLine(widthPx, fontPct) >= SPREAD_MIN_CH
}

/** Base type size, in px, for the 100% step in the two-page spread (frame 36a). */
export const SPREAD_BASE_FONT_PX = 15

/**
 * The gutter between the two pages, in px (frame 36a: ~42px outside, ~88px at
 * the crease). epub.js insets the outer edges by half of it. It tops out at the
 * drawn 86px and shrinks on narrower windows so a real 690dp Fold keeps the
 * ~40ch a half the design intends.
 */
export function spreadGapPx(widthPx: number): number {
  return Math.max(0, Math.min(86, Math.round(widthPx * 0.105)))
}

/** True for the Android System WebView (`; wv)` in its user agent). */
export function isAndroidWebView(userAgent: string): boolean {
  return /Android/.test(userAgent) && /;\s*wv\)/.test(userAgent)
}

export function resolveReaderLayout(input: {
  androidWebView: boolean
  widthPx: number
  preference?: UnfoldedPreference
  /** Text size, a percentage of the ladder; matters to Auto only. */
  fontPct?: number
}): ReaderLayout {
  if (!input.androidWebView || input.widthPx < UNFOLDED_MIN_WIDTH) return 'standard'
  const preference = input.preference ?? 'auto'
  if (preference === 'spread') return 'spread'
  if (preference === 'single') return 'wide'
  return autoPrefersSpread(input.widthPx, input.fontPct ?? 100) ? 'spread' : 'wide'
}

export function baseFontPxFor(layout: ReaderLayout): number {
  if (layout === 'spread') return SPREAD_BASE_FONT_PX
  return layout === 'wide' ? UNFOLDED_BASE_FONT_PX : BASE_FONT_PX
}

/** Reactive layout for the current window. */
export function useReaderLayout(fontPct?: Ref<number>): {
  layout: ComputedRef<ReaderLayout>
  widthPx: Ref<number>
} {
  const androidWebView = isAndroidWebView(
    typeof navigator === 'undefined' ? '' : navigator.userAgent,
  )
  const widthPx = ref(typeof window === 'undefined' ? 0 : window.innerWidth)
  const onResize = (): void => {
    widthPx.value = window.innerWidth
  }
  onMounted(() => {
    onResize()
    window.addEventListener('resize', onResize)
  })
  onBeforeUnmount(() => window.removeEventListener('resize', onResize))
  const { preference } = useLayoutPreference()
  const layout = computed(() =>
    resolveReaderLayout({
      androidWebView,
      widthPx: widthPx.value,
      preference: preference.value,
      fontPct: fontPct?.value,
    }),
  )
  return { layout, widthPx }
}
