// Reactive wrapper over api/base's server-URL storage (LYCM-300). The native
// shells (Wails/Capacitor) must be pointed at a remote backend; this exposes
// that choice as a Vue ref shared between the first-run prompt (LibraryView)
// and Settings, so saving in one place updates the other and the library
// reloads. In the web build isNative is false and nothing here is shown.

import { ref } from 'vue'
import { getServerUrl, isNativeShell, normalizeServerUrl, setServerUrl } from './base'
import { resetCovers } from './coverSrc'
import { setSessionToken } from './http'
import { probeServer, unreachable, type ProbeResult } from './probe'
import { useAuthStore } from '@/stores/auth'
import { useLibraryStore } from '@/stores/library'
import { flushBeforeLeaving, forgetServer } from '@/offline/session'

const server = ref(getServerUrl())

export type SwitchResult =
  { ok: true; changed: boolean } | { ok: false; message: string; cancelled?: true }

/** A bare address means https; plain http has to be typed. */
export function withScheme(url: string): string {
  const typed = url.trim()
  return !typed || /^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`
}

/** Compare URLs as the browser would: `https://Host:443/` is `https://host`. */
export function canonicalServerUrl(url: string): string {
  const full = withScheme(url)
  try {
    return normalizeServerUrl(new URL(full).href)
  } catch {
    return normalizeServerUrl(full)
  }
}

// The one server being tried. A newer Test or Save replaces it, so a slow or
// mistyped address can't report back over the one that came after it.
let attempt: AbortController | null = null

function cancelAttempt(): void {
  attempt?.abort()
  attempt = null
}

function newAttempt(): AbortSignal {
  cancelAttempt()
  attempt = new AbortController()
  return attempt.signal
}

/** Test a server without selecting it. null when a newer attempt took over. */
async function testServer(url: string): Promise<ProbeResult | null> {
  const signal = newAttempt()
  const result = await probeServer(url, signal)
  return signal.aborted ? null : result
}

// True from the moment a new server has answered until it is in place. That part
// is not cancellable.
let switching = false

/**
 * Point the app at another server. Nothing is touched until the new one has
 * answered; only then is the session dropped and everything belonging to the old
 * server forgotten, down to the books kept on this device. `keepOffline` leaves
 * those for a caller that may still go back; it calls forgetServer when it won't.
 */
async function switchServer(
  input: string,
  { keepOffline = false }: { keepOffline?: boolean } = {},
): Promise<SwitchResult> {
  const url = canonicalServerUrl(input)
  if (!/^https?:\/\/[^/@]+(\/|$)/.test(url)) {
    return { ok: false, message: 'Enter a server URL starting with https://' }
  }
  if (url === canonicalServerUrl(getServerUrl())) {
    cancelAttempt()
    return { ok: true, changed: false }
  }
  if (switching) return { ok: false, message: 'Still switching servers…' }
  const signal = newAttempt()
  const probe = await probeServer(url, signal)
  if (signal.aborted) return { ok: false, message: '', cancelled: true }
  switching = true
  try {
    if (!probe.ok) {
      const kept = getServerUrl() ? '; your previous library is still selected.' : '.'
      return { ok: false, message: unreachable(url) + kept }
    }
    const auth = useAuthStore()
    const left = getServerUrl()
    await flushBeforeLeaving()
    setSessionToken('')
    setServerUrl(url)
    server.value = getServerUrl()
    resetCovers()
    useLibraryStore().$reset()
    auth.$reset()
    if (!keepOffline) await forgetServer(left)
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
    testServer,
    cancelAttempt,
    /** Persist a new backend URL (normalized) and update the shared ref. */
    save(url: string): void {
      setServerUrl(url)
      server.value = getServerUrl()
    },
  }
}
