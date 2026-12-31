import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createTestingPinia } from '@pinia/testing'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import SignInView from './SignInView.vue'
import { ApiError } from '@/api/client'
import * as authApi from '@/api/auth'
import { __resetServerCache, __setDefaultServer, __setNativeShell, getServerUrl } from '@/api/base'
import { getSessionToken, setSessionToken } from '@/api/http'
import { useServer } from '@/api/useServer'

// Real auth store over a mocked API so we exercise the QR auto-redeem path
// (LYCM-88) end-to-end from the URL query.
vi.mock('@/api/auth', () => ({
  redeemInvite: vi.fn(),
  redeemPairingCode: vi.fn(),
  fetchMe: vi.fn(),
  signOut: vi.fn(),
  updateDisplayName: vi.fn(),
}))

// ServerSettings drags in config/native-shell concerns irrelevant here.
vi.mock('@/components/ServerSettings.vue', () => ({ default: { template: '<div />' } }))

function makeRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div />' } },
      { path: '/sign-in', component: SignInView },
    ],
  })
}

async function mountAt(url: string) {
  const router = makeRouter()
  await router.push(url)
  await router.isReady()
  const wrapper = mount(SignInView, {
    global: { plugins: [router, createTestingPinia({ createSpy: vi.fn, stubActions: false })] },
  })
  await flushPromises()
  return { router, wrapper }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('SignInView QR auto-redeem', () => {
  it('redeems a token carried in the URL and navigates home', async () => {
    vi.mocked(authApi.redeemInvite).mockResolvedValue({
      user: { id: 1, email: 'a@b.c', display_name: 'Ada', is_owner: false },
      session_token: 'lyc_session',
    })

    const { router } = await mountAt('/sign-in?token=lyc_fromqr')

    expect(authApi.redeemInvite).toHaveBeenCalledWith('lyc_fromqr', expect.any(String))
    expect(router.currentRoute.value.path).toBe('/')
  })

  it('extracts the token from a full scanned sign-in URL', async () => {
    vi.mocked(authApi.redeemInvite).mockResolvedValue({
      user: { id: 1, email: 'a@b.c', display_name: 'Ada', is_owner: false },
      session_token: 'lyc_session',
    })

    await mountAt('/sign-in?token=' + encodeURIComponent('http://host:8080/sign-in?token=lyc_deep'))

    expect(authApi.redeemInvite).toHaveBeenCalledWith('lyc_deep', expect.any(String))
  })

  it('scrubs the token from the URL and shows the bad-key banner on a 401', async () => {
    vi.mocked(authApi.redeemInvite).mockRejectedValue(new ApiError(401, 'nope'))

    const { router, wrapper } = await mountAt('/sign-in?token=lyc_spent')

    // Token is gone from the URL whether or not it worked...
    expect(router.currentRoute.value.query.token).toBeUndefined()
    // ...and the rejection wears the normal red banner.
    expect(wrapper.text()).toContain("That key didn't work")
  })

  it('does nothing special without a token in the URL', async () => {
    await mountAt('/sign-in')
    expect(authApi.redeemInvite).not.toHaveBeenCalled()
    expect(authApi.redeemPairingCode).not.toHaveBeenCalled()
  })

  it('routes a typed pairing code to the code path, normalized', async () => {
    vi.mocked(authApi.redeemPairingCode).mockResolvedValue({
      user: { id: 1, email: 'a@b.c', display_name: 'Ada', is_owner: false },
      session_token: 'lyc_session',
    })

    const { wrapper } = await mountAt('/sign-in')
    await wrapper.find('#invite').setValue('bk4t-9q2m')
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(authApi.redeemPairingCode).toHaveBeenCalledWith('BK4T9Q2M', expect.any(String))
    expect(authApi.redeemInvite).not.toHaveBeenCalled()
  })

  it('auto-redeems a ?code= URL via the code path', async () => {
    vi.mocked(authApi.redeemPairingCode).mockResolvedValue({
      user: { id: 1, email: 'a@b.c', display_name: 'Ada', is_owner: false },
      session_token: 'lyc_session',
    })

    await mountAt('/sign-in?code=BK4T-9Q2M')

    expect(authApi.redeemPairingCode).toHaveBeenCalledWith('BK4T9Q2M', expect.any(String))
  })

  it('shows the throttled notice on a 429', async () => {
    vi.mocked(authApi.redeemPairingCode).mockRejectedValue(new ApiError(429, 'slow down'))

    const { wrapper } = await mountAt('/sign-in')
    await wrapper.find('#invite').setValue('BK4T9Q2M')
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(wrapper.text()).toContain('Too many tries')
  })
})

describe('SignInView in the desktop shell (LYCM-168)', () => {
  const user = { id: 1, email: 'a@b.c', display_name: 'Ada', is_owner: false }
  const link = 'https://lib.example/sign-in?token=lyc_link'

  beforeEach(() => {
    localStorage.clear()
    __resetServerCache()
    useServer().save('')
    setSessionToken('')
    __setNativeShell(true)
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) =>
        Promise.resolve(new Response('{}', { status: url.endsWith('/healthz') ? 200 : 401 })),
      ),
    )
  })

  afterEach(() => {
    useServer().save('')
    setSessionToken('')
    __setNativeShell(null)
    vi.unstubAllGlobals()
  })

  async function submit(wrapper: Awaited<ReturnType<typeof mountAt>>['wrapper'], value: string) {
    await wrapper.find('textarea, input').setValue(value)
    await wrapper.find('form').trigger('submit')
    await flushPromises()
  }

  const button = (wrapper: Awaited<ReturnType<typeof mountAt>>['wrapper'], text: string) =>
    wrapper.findAll('dialog button').find((b) => b.text() === text)!

  it('asks before using the host a link names, and Cancel changes nothing', async () => {
    const { wrapper } = await mountAt('/sign-in')
    await submit(wrapper, link)

    expect(wrapper.find('dialog').text()).toContain('lib.example')
    expect(getServerUrl()).toBe('')
    await button(wrapper, 'Cancel').trigger('click')

    expect(wrapper.find('dialog').exists()).toBe(false)
    expect(getServerUrl()).toBe('')
    expect(authApi.redeemInvite).not.toHaveBeenCalled()
  })

  it.each([
    ['saved', () => useServer().save('https://lib.example')],
    ['built in', () => __setDefaultServer('https://lib.example')],
  ])('still asks with no session when the link names the %s server', async (_, arrange) => {
    arrange()
    useServer().server.value = 'https://lib.example'
    const { wrapper } = await mountAt('/sign-in')
    await submit(wrapper, link)

    expect(wrapper.find('dialog').text()).toContain('lib.example')
    expect(authApi.redeemInvite).not.toHaveBeenCalled()
    __setDefaultServer(null)
  })

  it('connects and redeems on Connect', async () => {
    vi.mocked(authApi.redeemInvite).mockResolvedValue({ user, session_token: 'lyc_new' })
    const { wrapper, router } = await mountAt('/sign-in')
    await submit(wrapper, link)
    await button(wrapper, 'Connect').trigger('click')
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/'))

    expect(getServerUrl()).toBe('https://lib.example')
    expect(authApi.redeemInvite).toHaveBeenCalledWith('lyc_link', expect.any(String))
  })

  it('goes back to the previous library when the key is refused', async () => {
    useServer().save('https://old.example')
    setSessionToken('lyc_old')
    vi.mocked(authApi.redeemInvite).mockRejectedValue(new ApiError(401, 'spent'))
    const { wrapper } = await mountAt('/sign-in')
    await submit(wrapper, link)
    expect(wrapper.find('dialog').text()).toContain('old.example → lib.example')
    await button(wrapper, 'Connect').trigger('click')
    await vi.waitFor(() => expect(authApi.redeemInvite).toHaveBeenCalled())
    await flushPromises()

    expect(getServerUrl()).toBe('https://old.example')
    expect(getSessionToken()).toBe('lyc_old')
  })

  it('warns about an unencrypted link', async () => {
    const { wrapper } = await mountAt('/sign-in')
    await submit(wrapper, 'http://192.168.1.10/sign-in?token=lyc_x')
    expect(wrapper.find('dialog').text()).toContain('not encrypted')
  })

  it('asks for a server, and makes no request, for a bare key with none saved', async () => {
    const { wrapper } = await mountAt('/sign-in')
    await submit(wrapper, 'lyc_bare')
    expect(wrapper.text()).toContain('Point this app at your library first')
    expect(authApi.redeemInvite).not.toHaveBeenCalled()
  })
})
