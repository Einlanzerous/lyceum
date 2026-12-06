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
 * The wide single column keeps frame 36b's *proportion*, not its pixels: the
 * frame is drawn ~720px wide with a 540px column (75%), but the real unfolded
 * Fold is ~1088 CSS px wide, where 540px would be half the screen and narrower
 * than the reader it replaces. So the column is a share of the viewport...
 */
export const WIDE_COLUMN_FRACTION = 0.7
/** ...and never narrower than the pre-LYCM-151 reader (720px, or the width less margins). */
const PREVIOUS_READER_MAX_PX = 720
const PREVIOUS_READER_MARGIN_PX = 40

export function wideColumnWidthPx(viewportPx: number): number {
  const previous = Math.min(PREVIOUS_READER_MAX_PX, viewportPx - PREVIOUS_READER_MARGIN_PX)
  return Math.round(Math.min(viewportPx, Math.max(WIDE_COLUMN_FRACTION * viewportPx, previous)))
}

export type ReaderLayout = 'standard' | 'wide' | 'spread'

/** What the reader does when unfolded. 'auto' arrives with LYCM-153. */
export type UnfoldedPreference = 'single' | 'spread'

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
}): ReaderLayout {
  if (!input.androidWebView || input.widthPx < UNFOLDED_MIN_WIDTH) return 'standard'
  return input.preference === 'spread' ? 'spread' : 'wide'
}

export function baseFontPxFor(layout: ReaderLayout): number {
  if (layout === 'spread') return SPREAD_BASE_FONT_PX
  return layout === 'wide' ? UNFOLDED_BASE_FONT_PX : BASE_FONT_PX
}

/** Reactive layout for the current window. */
export function useReaderLayout(): {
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
    resolveReaderLayout({ androidWebView, widthPx: widthPx.value, preference: preference.value }),
  )
  return { layout, widthPx }
}
