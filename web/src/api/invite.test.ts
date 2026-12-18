import { describe, expect, it } from 'vitest'
import {
  extractInviteToken,
  extractPairingCode,
  inviteSignInUrl,
  looksLikePairingCode,
  normalizePairingCode,
  extractServerOrigin,
  parseInviteServer,
} from './invite'

describe('extractInviteToken', () => {
  it('returns a bare token untouched', () => {
    expect(extractInviteToken('lyc_abc123DEF-_')).toBe('lyc_abc123DEF-_')
  })

  it('strips wrapping whitespace and newlines from a pasted key', () => {
    expect(extractInviteToken('  lyc_abc123\n')).toBe('lyc_abc123')
  })

  it('pulls the token out of a scanned sign-in URL', () => {
    expect(extractInviteToken('http://192.168.1.9:8080/sign-in?token=lyc_abc123')).toBe(
      'lyc_abc123',
    )
  })

  it('url-decodes the token from the query', () => {
    expect(extractInviteToken('https://lib.example/sign-in?token=lyc_a%2Bb')).toBe('lyc_a+b')
  })

  it('rejects a URL with no token param', () => {
    expect(extractInviteToken('http://192.168.1.9:8080/sign-in')).toBeNull()
  })

  it('rejects a non-token string', () => {
    expect(extractInviteToken('hello there')).toBeNull()
  })

  it('rejects the bare prefix with nothing after it', () => {
    expect(extractInviteToken('lyc_')).toBeNull()
  })

  it('rejects empty / whitespace-only input', () => {
    expect(extractInviteToken('   ')).toBeNull()
  })
})

describe('inviteSignInUrl', () => {
  it('builds a redemption URL and encodes the token', () => {
    expect(inviteSignInUrl('http://192.168.1.9:8080', 'lyc_a+b')).toBe(
      'http://192.168.1.9:8080/sign-in?token=lyc_a%2Bb',
    )
  })

  it('does not double a trailing slash on the origin', () => {
    expect(inviteSignInUrl('http://host/', 'lyc_x')).toBe('http://host/sign-in?token=lyc_x')
  })
})

describe('pairing codes', () => {
  it('normalizes case, hyphen, and spaces to the canonical code', () => {
    expect(normalizePairingCode('bk4t-9q2m')).toBe('BK4T9Q2M')
    expect(normalizePairingCode(' bk 4t ')).toBe('BK4T')
  })

  it('drops glyphs outside the alphabet', () => {
    expect(normalizePairingCode('0O1ILU')).toBe('')
  })

  it('recognises a code but never a token', () => {
    expect(looksLikePairingCode('BK4T-9Q2M')).toBe(true)
    expect(looksLikePairingCode('bk4t9q2m')).toBe(true)
    expect(looksLikePairingCode('lyc_abc123')).toBe(false)
    expect(looksLikePairingCode('BK4T')).toBe(false) // too short
  })

  it('extracts a code from a bare string or a ?code= URL', () => {
    expect(extractPairingCode('BK4T-9Q2M')).toBe('BK4T9Q2M')
    expect(extractPairingCode('http://host:8080/sign-in?code=bk4t9q2m')).toBe('BK4T9Q2M')
    expect(extractPairingCode('http://host/sign-in')).toBeNull()
    expect(extractPairingCode('nonsense')).toBeNull()
  })
})

describe('the server an invite link names (LYCM-168)', () => {
  it.each([
    ['https://lib.example/sign-in?token=lyc_x', 'https://lib.example'],
    ['https://lib.example:8443/sign-in/?code=ABCD2345#f', 'https://lib.example:8443'],
    ['http://localhost:8080/sign-in?token=lyc_x', 'http://localhost:8080'],
    ['http://127.0.0.5/sign-in?token=lyc_x', 'http://127.0.0.5'],
    ['http://[::1]:8080/sign-in?token=lyc_x', 'http://[::1]:8080'],
  ])('accepts %s', (link, origin) => {
    expect(extractServerOrigin(link)).toBe(origin)
  })

  it.each([
    'javascript:alert(1)?token=lyc_x',
    'ftp://lib.example/sign-in?token=lyc_x',
    'file:///sign-in?token=lyc_x',
    'data:text/plain,?token=lyc_x',
    'https://evil@lib.example/sign-in?token=lyc_x',
    'https:///?token=',
    'https://lib.example/sign-in',
    'lyc_bare',
    'ABCD2345',
    'http://192.168.1.10/sign-in?token=lyc_x',
  ])('refuses %s', (input) => {
    expect(extractServerOrigin(input)).toBeNull()
  })

  it('flags plain http to another machine, and shows the real host', () => {
    expect(parseInviteServer('http://192.168.1.10/sign-in?token=lyc_x')?.insecure).toBe(true)
    expect(parseInviteServer('http://127.0.0.1.evil.test/?token=lyc_x')?.insecure).toBe(true)
    expect(parseInviteServer('https://lib.еxample/?token=lyc_x')?.host).toContain('xn--')
  })
})
