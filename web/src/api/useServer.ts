// Reactive wrapper over api/base's server-URL storage (LYCM-300). The native
// shells (Wails/Capacitor) must be pointed at a remote backend; this exposes
// that choice as a Vue ref shared between the first-run prompt (LibraryView)
// and Settings, so saving in one place updates the other and the library
// reloads. In the web build isNative is false and nothing here is shown.

import { ref } from 'vue'
import { getServerUrl, isNativeShell, normalizeServerUrl, setServerUrl } from './base'
import { resetCovers } from './coverSrc'
import { setSessionToken } from './http'
import { probeServer, unreachable } from './probe'
import { useAuthStore } from '@/stores/auth'
import { useLibraryStore } from '@/stores/library'

const server = ref(getServerUrl())

export type SwitchResult = { ok: true; changed: boolean } | { ok: false; message: string }

/** Compare URLs as the browser would: `https://Host:443/` is `https://host`. */
export function canonicalServerUrl(url: string): string {
  try {
    return normalizeServerUrl(new URL(url.trim()).href)
  } catch {
    return normalizeServerUrl(url)
  }
}

let switching = false

/**
 * Point the app at another server. Nothing is touched until the new one has
 * answered; only then is the session dropped and everything belonging to the old
 * server forgotten.
 */
async function switchServer(input: string): Promise<SwitchResult> {
  const url = canonicalServerUrl(input)
  if (!/^https?:\/\/[^/@]+(\/|$)/.test(url)) {
    return { ok: false, message: 'Enter a server URL starting with https://' }
  }
  if (url === canonicalServerUrl(getServerUrl())) return { ok: true, changed: false }
  if (switching) return { ok: false, message: 'Still switching servers…' }
  switching = true
  try {
    const probe = await probeServer(url)
    if (!probe.ok) {
      const kept = getServerUrl() ? '; your previous library is still selected.' : '.'
      return { ok: false, message: unreachable(url) + kept }
    }
    const auth = useAuthStore()
    setSessionToken('')
    setServerUrl(url)
    server.value = getServerUrl()
    resetCovers()
    useLibraryStore().$reset()
    auth.$reset()
    try {
      await auth.load()
    } catch {
      auth.status = 'signedOut'
    }
    return { ok: true, changed: true }
  } finally {
    switching = false
  }
}

export function useServer() {
  return {
    /** The active backend URL ('' when unconfigured). Reactive. */
    server,
    /** True only in the native shells, where a backend must be configured. */
    isNative: isNativeShell(),
    switchServer,
    /** Persist a new backend URL (normalized) and update the shared ref. */
    save(url: string): void {
      setServerUrl(url)
      server.value = getServerUrl()
    },
  }
}
