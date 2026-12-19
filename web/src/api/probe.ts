// What a server says to this app, before trusting it with anything (LYCM-168).

export interface ProbeResult {
  ok: boolean
  message: string
}

function hostOf(url: string): string {
  try {
    return new URL(url).host || url
  } catch {
    return url
  }
}

export function unreachable(url: string): string {
  return `Could not reach ${hostOf(url)}`
}

/**
 * /healthz, then /auth/me. The second carries a placeholder Authorization header
 * so the browser must preflight it, as it will every real call: a server that
 * refuses this app fails here and not after the URL is saved. The real token is
 * never sent to a server that is only being tried.
 *
 * Aborting `signal` drops the requests; the caller discards the result.
 */
export async function probeServer(url: string, signal?: AbortSignal): Promise<ProbeResult> {
  try {
    const health = await fetch(`${url}/healthz`, { credentials: 'omit', signal })
    if (!health.ok) return { ok: false, message: `Server answered ${health.status}` }
  } catch {
    return { ok: false, message: unreachable(url) }
  }
  try {
    const me = await fetch(`${url}/auth/me`, {
      credentials: 'omit',
      headers: { Authorization: 'Bearer probe' },
      signal,
    })
    if (me.status === 401) return { ok: true, message: 'Reachable; sign-in is enforced' }
    if (me.ok) return { ok: true, message: 'Reachable' }
    return { ok: false, message: `Server answered ${me.status}` }
  } catch {
    return { ok: false, message: 'Blocked: the server did not allow this app (CORS)' }
  }
}
