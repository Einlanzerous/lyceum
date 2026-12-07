// Reader layout selection (LYCM-151). The Android app's reader is this SPA in a
// WebView, and on an unfolded Galaxy Z Fold it gets a roomier layout (design
// frame 36b). Desktop and tablet *browsers* must not change (epic LYCM-144 open
// question 14), so the rule needs two facts, not one: we are inside the Android
// WebView, and the window is at least 600 CSS px (= 600dp in a WebView) wide.
//
// The 760px breakpoint the reader's CSS uses for phones is deliberately not
// involved: an unfolded Fold is ~690 CSS px wide once the rail is gone, which
// sits below 760 yet is not a phone.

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

export type ReaderLayout = 'standard' | 'wide'

/** True for the Android System WebView (`; wv)` in its user agent). */
export function isAndroidWebView(userAgent: string): boolean {
  return /Android/.test(userAgent) && /;\s*wv\)/.test(userAgent)
}

export function resolveReaderLayout(input: {
  androidWebView: boolean
  widthPx: number
}): ReaderLayout {
  return input.androidWebView && input.widthPx >= UNFOLDED_MIN_WIDTH ? 'wide' : 'standard'
}

export function baseFontPxFor(layout: ReaderLayout): number {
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
  const layout = computed(() => resolveReaderLayout({ androidWebView, widthPx: widthPx.value }))
  return { layout, widthPx }
}
