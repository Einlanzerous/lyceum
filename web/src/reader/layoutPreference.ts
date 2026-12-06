// Per-device unfolded-layout preference (LYCM-152). A module-level ref loaded
// from and saved to localStorage, like readingFont.ts and lineSpacing.ts.
//
// The user-facing control (Auto / Spread / Single in the Aa popover) is
// LYCM-153. Until it lands, Spread is switched on for review by writing this
// key, or by opening the reader with `?layout=spread` once (`?layout=single` to
// undo) — a development aid, not a second setting.

import { ref, watch } from 'vue'
import type { UnfoldedPreference } from './layout'

export const LAYOUT_STORAGE_KEY = 'lyceum.unfoldedLayout'

export function isUnfoldedPreference(value: unknown): value is UnfoldedPreference {
  return value === 'single' || value === 'spread'
}

function initial(): UnfoldedPreference {
  try {
    const fromUrl = new URLSearchParams(window.location.search).get('layout')
    if (isUnfoldedPreference(fromUrl)) return fromUrl
    const saved = localStorage.getItem(LAYOUT_STORAGE_KEY)
    if (isUnfoldedPreference(saved)) return saved
  } catch {
    // localStorage unavailable: fall through to the default.
  }
  return 'single'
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
// Persist a value that came from the URL as well, so it sticks after navigating.
persist(preference.value)

export function useLayoutPreference() {
  return {
    preference,
    set(value: UnfoldedPreference): void {
      preference.value = value
    },
  }
}
