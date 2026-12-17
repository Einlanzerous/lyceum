// The reading position survives reflow (LYCM-154, frame 37's "Fold rules": fold
// / unfold mid-book "keeps the reading position at the first visible word.
// Never rounds to a page or spread boundary").
//
// epub.js answers a resize, a spread/single switch or a text-size change by
// laying the book out again and redisplaying `location.start.cfi`, which then
// reports a relocation. But the page the new layout puts that position on
// generally *starts earlier* than the position does, so that relocation's own
// `start.cfi` is earlier again; saved, and used as the next reflow's anchor, it
// walks the position backwards a few paragraphs on every fold (reproduced:
// ~6 elements per fold/unfold cycle, each one PUT to /sync).
//
// The fix is to say where a position comes from. Only reading moves it: a
// relocation that follows a turn, a swipe, a contents jump or the opening
// display is *the user's*; any other relocation is a re-layout and neither
// replaces the anchor nor is saved.

/** A user action's relocation arrives within this long, or the mark lapses. */
export const USER_NAV_WINDOW_MS = 4000

export interface AnchorTracker {
  /** Call just before an action the reader took (turn, swipe, jump, open). */
  userNavigating(forMs?: number): void
  /**
   * Call on every relocation with its start CFI. True when it is the reader's
   * (it is now the anchor and should be saved); false for a reflow's.
   */
  relocated(cfi: string): boolean
  /** The position to redisplay after a re-layout, or null before the first one. */
  readonly anchor: string | null
}

export function createAnchorTracker(now: () => number = Date.now): AnchorTracker {
  let anchor: string | null = null
  let markedAt: number | null = null
  let windowMs = USER_NAV_WINDOW_MS
  return {
    userNavigating(forMs: number = USER_NAV_WINDOW_MS): void {
      markedAt = now()
      windowMs = forMs
    },
    relocated(cfi: string): boolean {
      const user = markedAt !== null && now() - markedAt <= windowMs
      markedAt = null
      if (!user) return false
      anchor = cfi
      return true
    },
    get anchor(): string | null {
      return anchor
    },
  }
}
