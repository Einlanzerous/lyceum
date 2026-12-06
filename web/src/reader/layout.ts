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
 * Reader column width at the 100% step, in px, in the wide single layout
 * (frame 36b: 540px drawn, about 65ch of 18px type). It scales with the size
 * ladder so the measure stays about 65 characters as type grows.
 */
export const WIDE_MEASURE_PX = 540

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
