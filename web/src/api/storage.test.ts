import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  __resetServerCache,
  __setDefaultServer,
  __setNativeShell,
  getServerUrl,
  migrateStorage,
} from './base'

const URL_KEY = 'lyceum.server_url'
const TOKEN = 'lyceum.session_token'
const MARKER = 'lyceum.storage_v'

beforeEach(() => {
  localStorage.clear()
  __resetServerCache()
  __setNativeShell(true)
})

afterEach(() => {
  __setNativeShell(null)
  __setDefaultServer(null)
  vi.restoreAllMocks()
})

describe('migrateStorage', () => {
  it('writes only the marker on a fresh install', () => {
    migrateStorage()
    expect(localStorage.getItem(MARKER)).toBe('1')
    expect(localStorage.length).toBe(1)
  })

  it('wipes what an older shell saved, once', () => {
    localStorage.setItem(URL_KEY, 'http://100.64.0.1:8080')
    localStorage.setItem(TOKEN, 'lyc_old')

    migrateStorage()
    expect(localStorage.getItem(URL_KEY)).toBeNull()
    expect(localStorage.getItem(TOKEN)).toBeNull()

    localStorage.setItem(URL_KEY, 'https://lib.example')
    migrateStorage()
    expect(localStorage.getItem(URL_KEY)).toBe('https://lib.example')
  })

  it('falls back to a baked default after the wipe', () => {
    __setDefaultServer('https://baked.example')
    localStorage.setItem(URL_KEY, 'http://100.64.0.1:8080')
    migrateStorage()
    expect(getServerUrl()).toBe('https://baked.example')
  })

  it('wipes nothing when the marker cannot be written', () => {
    localStorage.setItem(TOKEN, 'lyc_keep')
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota')
    })
    migrateStorage()
    expect(localStorage.getItem(TOKEN)).toBe('lyc_keep')
  })

  it('leaves the web build alone', () => {
    __setNativeShell(false)
    localStorage.setItem(TOKEN, 'lyc_web')
    migrateStorage()
    expect(localStorage.getItem(TOKEN)).toBe('lyc_web')
    expect(localStorage.getItem(MARKER)).toBeNull()
  })

  it('has run before anything can read the saved server', async () => {
    localStorage.setItem(URL_KEY, 'http://100.64.0.1:8080')
    vi.stubEnv('VITE_LYCEUM_TARGET', 'native')
    vi.resetModules()
    const { useServer } = await import('./useServer')
    expect(useServer().server.value).toBe('')
    vi.unstubAllEnvs()
  })
})
