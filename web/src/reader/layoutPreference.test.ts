import { beforeEach, describe, expect, it, vi } from 'vitest'

async function fresh(url = '/reader/1') {
  vi.resetModules()
  window.history.replaceState({}, '', url)
  return import('./layoutPreference')
}

describe('layout preference', () => {
  beforeEach(() => localStorage.clear())

  it('defaults to single', async () => {
    const m = await fresh()
    expect(m.useLayoutPreference().preference.value).toBe('single')
  })

  it('restores a saved value and ignores junk', async () => {
    localStorage.setItem('lyceum.unfoldedLayout', 'spread')
    expect((await fresh()).useLayoutPreference().preference.value).toBe('spread')
    localStorage.setItem('lyceum.unfoldedLayout', 'bogus')
    expect((await fresh()).useLayoutPreference().preference.value).toBe('single')
  })

  it('takes ?layout= once and keeps it', async () => {
    const m = await fresh('/reader/1?layout=spread')
    expect(m.useLayoutPreference().preference.value).toBe('spread')
    expect(localStorage.getItem('lyceum.unfoldedLayout')).toBe('spread')
    const later = await fresh('/reader/2')
    expect(later.useLayoutPreference().preference.value).toBe('spread')
  })
})
