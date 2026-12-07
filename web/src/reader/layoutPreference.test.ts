import { beforeEach, describe, expect, it, vi } from 'vitest'

async function fresh() {
  vi.resetModules()
  return import('./layoutPreference')
}

describe('layout preference (per device)', () => {
  beforeEach(() => localStorage.clear())

  it('defaults to Auto', async () => {
    const m = await fresh()
    expect(m.useLayoutPreference().preference.value).toBe('auto')
  })

  it('restores each saved choice and ignores junk', async () => {
    for (const choice of ['auto', 'spread', 'single'] as const) {
      localStorage.setItem('lyceum.unfoldedLayout', choice)
      expect((await fresh()).useLayoutPreference().preference.value).toBe(choice)
    }
    localStorage.setItem('lyceum.unfoldedLayout', 'bogus')
    expect((await fresh()).useLayoutPreference().preference.value).toBe('auto')
  })

  it('persists a change so it survives reopening the book and restarting', async () => {
    const m = await fresh()
    m.useLayoutPreference().set('single')
    await Promise.resolve() // the watcher flushes on the next tick
    await new Promise((r) => setTimeout(r, 0))
    expect(localStorage.getItem('lyceum.unfoldedLayout')).toBe('single')
    expect((await fresh()).useLayoutPreference().preference.value).toBe('single')
  })

  it('ignores a ?layout= query: it is a setting, not a URL switch', async () => {
    window.history.replaceState({}, '', '/reader/1?layout=spread')
    expect((await fresh()).useLayoutPreference().preference.value).toBe('auto')
  })
})
