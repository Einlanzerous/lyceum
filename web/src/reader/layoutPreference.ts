// Per-device unfolded-layout preference (LYCM-152). A module-level ref loaded
// from and saved to localStorage, like readingFont.ts and lineSpacing.ts.
//
// The choice behind "Layout when unfolded" in the Aa popover (LYCM-153): Auto,
// Spread or Single, per device, surviving reopening the book and restarting the
// app. The native bridge only rewrites theme, font and session keys, never this.

import { ref, watch } from 'vue'
import type { UnfoldedPreference } from './layout'

export const LAYOUT_STORAGE_KEY = 'lyceum.unfoldedLayout'

export function isUnfoldedPreference(value: unknown): value is UnfoldedPreference {
  return value === 'auto' || value === 'single' || value === 'spread'
}

function initial(): UnfoldedPreference {
  try {
    const saved = localStorage.getItem(LAYOUT_STORAGE_KEY)
    if (isUnfoldedPreference(saved)) return saved
  } catch {
    // localStorage unavailable: fall through to the default.
  }
  return 'auto'
}

const preference = ref<UnfoldedPreference>(initial())

function persist(value: UnfoldedPreference): void {
  try {
    localStorage.setItem(LAYOUT_STORAGE_KEY, value)
  } catch {
    // best-effort persistence
  }
}

watch(preference, persist)

export function useLayoutPreference() {
  return {
    preference,
    set(value: UnfoldedPreference): void {
      preference.value = value
    },
  }
}
