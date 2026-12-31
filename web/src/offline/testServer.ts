// A Lyceum server for the offline tests: `fetch` stubbed with just the routes the
// desktop app uses, behaving as internal/api does (dates, ranges, last-write-wins).

import { vi } from 'vitest'
import type { Book, Position } from '@/api/types'

export const SERVER = 'https://lib.example'
export const USER = { id: 7, email: 'ada@home.lan', display_name: 'Ada', is_owner: true }
export const OLD = 'Mon, 01 Jun 2026 10:00:00 GMT'
export const NEW = 'Tue, 02 Jun 2026 10:00:00 GMT'

/** A minimal zip (one stored entry) padded to about `size` bytes. */
export function epub(size = 200, fill = 1): Uint8Array {
  const body = new Uint8Array(size).fill(fill)
  const out = new Uint8Array(30 + 1 + size + 47 + 22)
  const view = new DataView(out.buffer)
  view.setUint32(0, 0x04034b50, true)
  view.setUint32(18, size, true)
  view.setUint32(22, size, true)
  view.setUint16(26, 1, true)
  out[30] = 0x61
  out.set(body, 31)
  const directory = 31 + size
  view.setUint32(directory, 0x02014b50, true)
  view.setUint16(directory + 28, 1, true)
  out[directory + 46] = 0x61
  const end = directory + 47
  view.setUint32(end, 0x06054b50, true)
  view.setUint16(end + 8, 1, true)
  view.setUint16(end + 10, 1, true)
  view.setUint32(end + 12, 47, true)
  view.setUint32(end + 16, directory, true)
  return out
}

export const book = (id: number, extra: Partial<Book> = {}): Book => ({
  id,
  title: `Book ${id}`,
  author: 'Author',
  cover_url: `/books/${id}/cover`,
  ...extra,
})

export interface Asked {
  method: string
  path: string
  headers: Headers
  body: unknown
}

export class TestServer {
  /** Down: every request fails the way an unreachable host does. */
  down = false
  /** The only token accepted; '' accepts anything (enforcement off). */
  token = ''
  books: Book[] = []
  files = new Map<number, { bytes: Uint8Array; lastModified: string }>()
  covers = new Map<number, { bytes: Uint8Array; lastModified: string }>()
  positions = new Map<number, Position>()
  finished = new Map<number, boolean>()
  asked: Asked[] = []
  /** Answers instead of the routes when it returns a response. */
  intercept: ((asked: Asked) => Response | Promise<Response> | null) | null = null
  /** Cut the next file bodies off after this many bytes, one entry per request. */
  cutAfter: number[] = []

  install(): void {
    vi.stubGlobal('fetch', (url: string, init: RequestInit = {}) => this.answer(url, init))
  }

  count(method: string, path: string): number {
    return this.asked.filter((a) => a.method === method && a.path.split('?')[0] === path).length
  }

  private async answer(url: string, init: RequestInit): Promise<Response> {
    if (this.down) throw new TypeError('Failed to fetch')
    const asked: Asked = {
      method: init.method ?? 'GET',
      path: url.replace(/^https?:\/\/[^/]+/, ''),
      headers: new Headers(init.headers),
      body: typeof init.body === 'string' ? JSON.parse(init.body) : null,
    }
    this.asked.push(asked)
    const special = await this.intercept?.(asked)
    if (special) return special
    if (asked.path === '/healthz') return this.json({})
    if (this.token && asked.headers.get('authorization') !== `Bearer ${this.token}`) {
      return new Response('unauthorized', { status: 401 })
    }
    return this.route(asked)
  }

  private json(body: unknown): Response {
    return new Response(JSON.stringify(body), {
      headers: { 'Content-Type': 'application/json' },
    })
  }

  private route({ method, path, headers, body }: Asked): Response {
    const gone = (): Response => new Response('book not found', { status: 404 })
    if (path === '/auth/me') return this.json(USER)
    if (path === '/auth/session') return new Response(null, { status: 204 })
    if (path === '/library') {
      return this.json(
        this.books.map((b) => ({ ...b, finished: this.finished.get(b.id) ?? b.finished })),
      )
    }
    if (path.startsWith('/sync')) {
      if (method === 'PUT') {
        const sent = body as Position
        if (!this.books.some((b) => b.id === sent.book_id)) return gone()
        const now = this.positions.get(sent.book_id)
        if (!now || sent.updated_at >= now.updated_at) this.positions.set(sent.book_id, sent)
        return this.json(this.positions.get(sent.book_id))
      }
      const at = this.positions.get(Number(new URLSearchParams(path.split('?')[1]).get('book_id')))
      return at ? this.json(at) : new Response('no reading position', { status: 404 })
    }
    const [, id, what] = /^\/books\/(\d+)(?:\/(\w+))?$/.exec(path) ?? []
    const found = this.books.find((b) => b.id === Number(id))
    if (!found) return gone()
    if (what === 'finished') {
      this.finished.set(found.id, (body as { finished: boolean }).finished)
      return new Response(null, { status: 204 })
    }
    if (what === 'file') return this.blob(this.files.get(found.id), 'application/epub+zip', headers)
    if (what === 'cover') return this.blob(this.covers.get(found.id), 'image/png', headers)
    if (method === 'DELETE') {
      this.books = this.books.filter((b) => b !== found)
      return new Response(null, { status: 204 })
    }
    return this.json(found)
  }

  private blob(
    file: { bytes: Uint8Array; lastModified: string } | undefined,
    type: string,
    headers: Headers,
  ): Response {
    if (!file) return new Response('blob missing', { status: 404 })
    const out = new Headers({ 'Content-Type': type, 'Last-Modified': file.lastModified })
    if (headers.get('if-modified-since') === file.lastModified) {
      return new Response(null, { status: 304, headers: out })
    }
    const total = file.bytes.length
    const range = /^bytes=(\d+)-$/.exec(headers.get('range') ?? '')
    let from = 0
    let status = 200
    if (range && headers.get('if-range') === file.lastModified) {
      from = Number(range[1])
      if (from >= total) return new Response(null, { status: 416 })
      status = 206
      out.set('Content-Range', `bytes ${from}-${total - 1}/${total}`)
    }
    out.set('Content-Length', String(total - from))
    const bytes = file.bytes.slice(from)
    const cut = this.cutAfter.shift()
    const body = new ReadableStream<Uint8Array>({
      pull(stream) {
        if (cut === undefined) {
          stream.enqueue(bytes)
          stream.close()
        } else if (cut > 0 && !this.sent) {
          this.sent = true
          stream.enqueue(bytes.slice(0, cut))
        } else {
          stream.error(new TypeError('network error'))
        }
      },
    } as UnderlyingDefaultSource<Uint8Array> & { sent?: boolean })
    return new Response(body, { status, headers: out })
  }
}
