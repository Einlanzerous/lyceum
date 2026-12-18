import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { __resetServerCache, __setNativeShell, getServerUrl } from './base'
import { apiFetch, getSessionToken, setSessionToken, setUnauthorizedHandler } from './http'
import { useServer } from './useServer'
import { useAuthStore } from '@/stores/auth'

const up = (url: string) =>
  Promise.resolve(new Response('{}', { status: url.endsWith('/healthz') ? 200 : 401 }))

beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.clear()
  __resetServerCache()
  __setNativeShell(true)
  useServer().save('https://old.example')
  setSessionToken('lyc_old')
})

afterEach(() => {
  useServer().save('')
  setSessionToken('')
  setUnauthorizedHandler(null)
  __setNativeShell(null)
  vi.unstubAllGlobals()
})

describe('switchServer', () => {
  it('keeps the old server and session when the new one does not answer', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('down'))),
    )

    const result = await useServer().switchServer('https://new.example')

    expect(result).toEqual({
      ok: false,
      message: 'Could not reach new.example; your previous library is still selected.',
    })
    expect(getServerUrl()).toBe('https://old.example')
    expect(getSessionToken()).toBe('lyc_old')
  })

  it('drops the session and re-runs sign-in once the new server answers', async () => {
    vi.stubGlobal('fetch', vi.fn(up))
    const { switchServer, server } = useServer()

    const result = await switchServer('https://new.example/')

    expect(result).toEqual({ ok: true, changed: true })
    expect(server.value).toBe('https://new.example')
    expect(getSessionToken()).toBe('')
    expect(useAuthStore().status).toBe('signedOut')
  })

  it('does nothing for the same server spelled differently', async () => {
    const fn = vi.fn()
    vi.stubGlobal('fetch', fn)

    expect(await useServer().switchServer('https://OLD.example:443/')).toEqual({
      ok: true,
      changed: false,
    })
    expect(fn).not.toHaveBeenCalled()
    expect(getSessionToken()).toBe('lyc_old')
  })

  it('refuses a second switch while one is running', async () => {
    vi.stubGlobal('fetch', vi.fn(up))
    const { switchServer } = useServer()

    const first = switchServer('https://new.example')
    const second = await switchServer('https://other.example')

    expect(second.ok).toBe(false)
    await first
    expect(getServerUrl()).toBe('https://new.example')
  })

  it('ignores a 401 that arrives late from the server we left', async () => {
    let answer!: (res: Response) => void
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((r) => (answer = r))),
    )
    const onEnd = vi.fn()
    setUnauthorizedHandler(onEnd)

    const late = apiFetch('/library')
    useServer().save('https://new.example')
    answer(new Response('', { status: 401 }))
    await late

    expect(onEnd).not.toHaveBeenCalled()
  })
})
