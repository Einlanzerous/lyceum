import { describe, expect, it } from 'vitest'
import { USER_NAV_WINDOW_MS, createAnchorTracker } from './anchor'

describe('anchor tracker (LYCM-154)', () => {
  it('has no anchor until the reader has gone somewhere', () => {
    expect(createAnchorTracker().anchor).toBeNull()
  })

  it("takes a relocation that follows the reader's own movement as the anchor", () => {
    const t = createAnchorTracker()
    t.userNavigating()
    expect(t.relocated('cfi-A')).toBe(true)
    expect(t.anchor).toBe('cfi-A')
  })

  it('does not let a resize-driven relocation overwrite the anchor', () => {
    const t = createAnchorTracker()
    t.userNavigating()
    t.relocated('cfi-A')
    // fold: epub.js re-lays out and reports the earlier start of the page.
    expect(t.relocated('cfi-earlier')).toBe(false)
    expect(t.anchor).toBe('cfi-A')
  })

  it('does not creep over repeated reflows', () => {
    const t = createAnchorTracker()
    t.userNavigating()
    t.relocated('cfi-A')
    for (let i = 0; i < 10; i++) {
      expect(t.relocated(`cfi-drift-${i}`)).toBe(false)
    }
    expect(t.anchor).toBe('cfi-A')
  })

  it('moves on only when the reader turns a page again', () => {
    const t = createAnchorTracker()
    t.userNavigating()
    t.relocated('cfi-A')
    t.relocated('cfi-reflow')
    t.userNavigating()
    expect(t.relocated('cfi-B')).toBe(true)
    expect(t.anchor).toBe('cfi-B')
  })

  it('consumes the mark: one action explains one relocation', () => {
    const t = createAnchorTracker()
    t.userNavigating()
    t.relocated('cfi-A')
    expect(t.relocated('cfi-extra')).toBe(false)
  })

  it('lets a stale mark lapse so a later reflow is not mistaken for reading', () => {
    let clock = 0
    const t = createAnchorTracker(() => clock)
    t.userNavigating()
    clock += USER_NAV_WINDOW_MS + 1
    expect(t.relocated('cfi-late-reflow')).toBe(false)
    expect(t.anchor).toBeNull()
  })

  it('lets the opening display take longer than an ordinary turn', () => {
    let clock = 0
    const t = createAnchorTracker(() => clock)
    t.userNavigating(60_000)
    clock += USER_NAV_WINDOW_MS * 5
    expect(t.relocated('cfi-first')).toBe(true)
  })
})
