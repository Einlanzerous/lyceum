import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createTestingPinia } from '@pinia/testing'
import ServerSettings from './ServerSettings.vue'
import { __resetServerCache } from '@/api/base'
import { useServer } from '@/api/useServer'

const { replace } = vi.hoisted(() => ({ replace: vi.fn() }))
vi.mock('vue-router', () => ({ useRouter: () => ({ replace }) }))

/** Answer /healthz and /auth/me the way a test says; a thrown value is a network or CORS failure. */
function server(health: number | Error, me: number | Error = 401) {
  const fn = vi.fn((...[url]: [string, RequestInit?]) => {
    const answer = url.endsWith('/healthz') ? health : me
    return answer instanceof Error
      ? Promise.reject(answer)
      : Promise.resolve(new Response('{}', { status: answer }))
  })
  vi.stubGlobal('fetch', fn)
  return fn
}

function mountSettings() {
  return mount(ServerSettings, {
    global: { plugins: [createTestingPinia({ createSpy: vi.fn })] },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  __resetServerCache()
  useServer().save('')
})

afterEach(() => vi.unstubAllGlobals())

describe('ServerSettings Enter handling (LYCM-142)', () => {
  it('saves on a real Enter but not on the Enter that confirms an IME composition', async () => {
    server(200)
    const w = mountSettings()
    const input = w.find('input')
    await input.setValue('http://192.168.1.10:8080')

    await input.trigger('keydown', { key: 'Enter', isComposing: true })
    await flushPromises()
    expect(replace).not.toHaveBeenCalled()

    await input.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(replace).toHaveBeenCalledTimes(1)
  })
})

describe('ServerSettings Test button (LYCM-168)', () => {
  const offline = new TypeError('failed')
  it.each([
    [200, 401, 'Reachable; sign-in is enforced'],
    [200, 200, 'Reachable'],
    [200, offline, 'Blocked: the server did not allow this app (CORS)'],
    [offline, 401, 'Could not reach lib.example'],
    [502, 401, 'Server answered 502'],
    [200, 500, 'Server answered 500'],
  ])('healthz %s, me %s', async (health, me, message) => {
    server(health, me)
    const w = mountSettings()
    await w.find('input').setValue('https://lib.example')
    await w.find('.conn__btn--ghost').trigger('click')
    await flushPromises()
    expect(w.find('[role="status"]').text()).toBe(message)
  })

  it('forces a preflight with a placeholder, never the real token', async () => {
    localStorage.setItem('lyceum.session_token', 'lyc_secret')
    const fn = server(200)
    const w = mountSettings()
    await w.find('input').setValue('https://lib.example')
    await w.find('.conn__btn--ghost').trigger('click')
    await flushPromises()
    expect(fn.mock.calls[1]![1]!.headers).toEqual({ Authorization: 'Bearer probe' })
  })
})

describe('ServerSettings overlapping attempts (LYCM-168)', () => {
  /** The first address never answers until told to fail; everything else is up. */
  function stalling() {
    let fail!: () => void
    const fn = server(200)
    fn.mockImplementationOnce(
      () => new Promise<Response>((_, reject) => (fail = () => reject(new TypeError('timeout')))),
    )
    return () => fail()
  }

  it('does not let a slow first test overwrite the second', async () => {
    const failFirst = stalling()
    const w = mountSettings()
    const test = w.find('.conn__btn--ghost')
    await w.find('input').setValue('http://wrong.example')
    await test.trigger('click')
    await w.find('input').setValue('https://lib.example')
    await test.trigger('click')
    await flushPromises()

    failFirst()
    await flushPromises()

    expect(w.find('[role="status"]').text()).toBe('Reachable; sign-in is enforced')
  })

  it('clears the pending status when the address is edited', async () => {
    const failFirst = stalling()
    const w = mountSettings()
    await w.find('input').setValue('http://wrong.example')
    await w.find('.conn__btn--brass').trigger('click')
    await w.find('input').setValue('https://lib.example')
    expect(w.find('[role="status"]').exists()).toBe(false)

    failFirst()
    await flushPromises()

    expect(w.find('[role="status"]').exists()).toBe(false)
    expect(replace).not.toHaveBeenCalled()
  })

  it('tries a bare address over https and shows it', async () => {
    const fn = server(200)
    const w = mountSettings()
    await w.find('input').setValue('lib.example')
    await w.find('.conn__btn--ghost').trigger('click')
    await flushPromises()

    expect(fn.mock.calls[0]![0]).toBe('https://lib.example/healthz')
    expect(w.find('input').element.value).toBe('https://lib.example')
  })
})
