// epub.js integration as a Vue composable. Owns the Book + Rendition lifecycle,
// exposes reactive UI state (loading/error/progress/nav bounds + chapter/page +
// title/author + TOC), and applies the app theme + font size to the rendered
// document. The rendering it drives runs in a real iframe and is not unit-
// testable under jsdom — see the reader smoke verification.
//
// The relocate callback and initial-CFI hooks let the reader view capture and
// restore reading position without reaching into epub.js internals.

import { onMounted, ref, shallowRef, watch, type Ref } from 'vue'
import ePub, { type Book, type Rendition } from 'epubjs'
import type { Contents, Location } from 'epubjs'
import { EpubCFI } from 'epubjs'
import type { NavItem } from 'epubjs'
import { apiFetch } from '@/api/http'
import { clampProgress } from '@/api/progress'
import { useTheme } from '@/theme'
import { FONT_SIZE_DEFAULT, readerCss, stepFontSize } from './theme'
import { useReadingFont } from './readingFont'
import { useLineSpacing } from './lineSpacing'
import { resolveFontFamily } from './font'
import { createAnchorTracker } from './anchor'

/** Position information emitted on every relocate, for syncing. */
export interface RelocateInfo {
  cfi: string
  progress: number
}

export interface TocEntry {
  label: string
  href: string
}

export interface UseReaderOptions {
  /** Resolves the CFI to open at (e.g. a synced position); null = start. */
  initialCfi?: () => string | null | Promise<string | null>
  /** Called after every relocate (page turn, jump) with the new position. */
  onRelocate?: (info: RelocateInfo) => void
  /** The px size the 100% step of the size ladder stands for (default 16). */
  baseFontPx?: Ref<number>
  /** Text size as a ladder percentage; owned by the caller when the layout depends on it. */
  fontSize?: Ref<number>
  /** Two pages side by side (LYCM-152). */
  spread?: Ref<boolean>
  /** The gutter between the pages, in px, while spread. */
  spreadGap?: Ref<number>
}

export interface ReaderControls {
  loading: Ref<boolean>
  error: Ref<string | null>
  progress: Ref<number>
  cfi: Ref<string>
  atStart: Ref<boolean>
  atEnd: Ref<boolean>
  fontSize: Ref<number>
  /** True while a layout change is being re-laid out (the view is hidden). */
  settling: Ref<boolean>
  title: Ref<string>
  author: Ref<string>
  chapter: Ref<string>
  page: Ref<number>
  totalPages: Ref<number>
  toc: Ref<TocEntry[]>
  next(): void
  prev(): void
  increaseFont(): void
  decreaseFont(): void
  /** Jump to a TOC href. */
  goTo(href: string): void
  /** Current position, or null before the first render. For unload flush. */
  currentPosition(): RelocateInfo | null
  destroy(): void
}

const STYLE_ELEMENT_ID = 'lyceum-reader-style'
const LOCATION_GRANULARITY = 1600

function flattenToc(items: NavItem[]): TocEntry[] {
  const out: TocEntry[] = []
  for (const item of items) {
    out.push({ label: (item.label ?? '').trim(), href: item.href })
    if (item.subitems?.length) out.push(...flattenToc(item.subitems))
  }
  return out
}

export function useReader(
  container: Ref<HTMLElement | null>,
  bookId: number,
  options: UseReaderOptions = {},
): ReaderControls {
  const { theme } = useTheme()
  const { font } = useReadingFont()
  const { lineSpacing } = useLineSpacing()

  const loading = ref(true)
  /**
   * True from the moment the layout changes until the anchor is back on screen.
   * While epub.js re-lays the section out, the old columns sit in the new,
   * wider container (a full page in the middle, half pages at each edge), so the
   * view hides itself until the new layout has settled.
   */
  const settling = ref(false)
  const error = ref<string | null>(null)
  const progress = ref(0)
  const cfi = ref('')
  const atStart = ref(true)
  const atEnd = ref(false)
  const fontSize = options.fontSize ?? ref(FONT_SIZE_DEFAULT)
  const title = ref('')
  const author = ref('')
  const chapter = ref('')
  const page = ref(0)
  const totalPages = ref(0)
  const toc = ref<TocEntry[]>([])

  const book = shallowRef<Book | null>(null)
  const rendition = shallowRef<Rendition | null>(null)
  let lastPosition: RelocateInfo | null = null
  // Which relocations are the reader's own and which are a re-layout (LYCM-154).
  const anchors = createAnchorTracker()

  // Theme, size, spacing and typeface all ride in one stylesheet we own and
  // rewrite in place, rather than epub.js's themes API. Its overrides land as
  // inline styles on `body` alone, which a publisher's own rules on `p`/`div`
  // defeat outright (LYCM-110), and its registered themes can only *add* rules
  // to a content document — never withdraw one, which "Publisher" needs when it
  // takes the typeface override back off.
  function styleOptions() {
    return {
      theme: theme.value,
      fontSizePct: fontSize.value,
      lineSpacing: lineSpacing.value,
      fontFamily: resolveFontFamily(font.value),
      basePx: options.baseFontPx?.value,
    }
  }

  /** Write (or rewrite) our stylesheet into one rendered content document. */
  function injectStyles(doc: Document): void {
    const head = doc.head ?? doc.documentElement
    if (!head) return
    let el = doc.getElementById(STYLE_ELEMENT_ID) as HTMLStyleElement | null
    if (!el) {
      el = doc.createElement('style')
      el.id = STYLE_ELEMENT_ID
      head.appendChild(el)
    }
    el.textContent = readerCss(styleOptions())
  }

  /** Re-style every section currently rendered, after a preference change. */
  function applyStyles(): void {
    const r = rendition.value
    if (!r) return
    // getContents() returns one Contents per rendered section; the bundled type
    // defs declare a single Contents, hence the cast.
    const contents = r.getContents() as unknown as Contents[]
    for (const c of contents) if (c.document) injectStyles(c.document)
  }

  function recomputePage(): void {
    const b = book.value
    // cfi.value tracks the current position on every relocate, including the
    // initial resume jump — unlike lastPosition, which stays null until we have
    // real (non-zero) progress. Keying off it lets the page number settle as
    // soon as the locations index exists.
    if (!b || totalPages.value <= 0 || !cfi.value) return
    const pct = b.locations.percentageFromCfi(cfi.value)
    page.value = Math.min(totalPages.value, Math.max(1, Math.round(pct * totalPages.value)))
  }

  function chapterFor(href: string): string {
    const nav = book.value?.navigation
    if (!nav) return ''
    const direct = nav.get(href)
    if (direct?.label) return direct.label.trim()
    // Fall back to a prefix match against the flattened TOC (hrefs may carry
    // fragments the spine href doesn't).
    const base = href.split('#')[0]
    const hit = toc.value.find((t) => t.href.split('#')[0] === base)
    return hit?.label ?? ''
  }

  function onRelocated(loc: Location): void {
    atStart.value = loc.atStart
    atEnd.value = loc.atEnd
    // A re-layout (fold, unfold, Spread/Single, text size) lands on the page
    // that merely contains the anchor, which starts earlier. Reading it back as
    // the position would walk the book backwards a little on every reflow, so
    // only the reader's own movement updates or saves the position.
    if (!anchors.relocated(loc.start.cfi)) return
    const pct = loc.start.percentage
    if (typeof pct === 'number' && pct > 0) progress.value = clampProgress(pct)
    cfi.value = loc.start.cfi
    chapter.value = chapterFor(loc.start.href)
    recomputePage()
    // Guard against persisting a spurious progress=0 position: epub.js reports
    // percentage 0 before it finishes paginating, which would otherwise save a
    // "start of book" position that clobbers real progress. Only persist once we
    // have real progress, or when genuinely at the very start of the book.
    if (progress.value > 0 || loc.atStart) {
      lastPosition = { cfi: loc.start.cfi, progress: progress.value }
      options.onRelocate?.(lastPosition)
    }
  }

  function onKeyup(event: KeyboardEvent): void {
    if (event.key === 'ArrowRight') next()
    else if (event.key === 'ArrowLeft') prev()
  }

  async function load(): Promise<void> {
    const host = container.value
    if (!host) {
      error.value = 'reader container not ready'
      loading.value = false
      return
    }
    try {
      // Through apiFetch, not bare fetch: the EPUB is a gated route now (LYCM-801)
      // and the Wails shell calls it cross-origin, where only the bearer header
      // travels. epub.js never touches the network — it is handed the bytes.
      const res = await apiFetch(`/books/${bookId}/file`)
      if (!res.ok) throw new Error(`could not load book (${res.status})`)
      const buffer = await res.arrayBuffer()

      const b = ePub(buffer)
      book.value = b
      const r = b.renderTo(host, {
        width: '100%',
        height: '100%',
        flow: 'paginated',
        // Single column unless the unfolded Fold asks for a spread (LYCM-152).
        // epub.js ignores 'always' below minSpreadWidth (800 by default), so
        // lower it: the Fold unfolds to ~690 CSS px. The gap becomes the
        // gutter, and the body padding it implies (half each side) the outer
        // margins; no line can cross a column boundary, so none crosses the crease.
        spread: options.spread?.value ? 'always' : 'none',
        minSpreadWidth: 1,
        ...(options.spread?.value ? { gap: options.spreadGap?.value } : {}),
        allowScriptedContent: false,
      })
      rendition.value = r

      // Swipe-to-turn. The book text is rendered inside epub.js's own iframe,
      // so touches there never bubble to the outer reader surface. Register a
      // content hook to attach the swipe listener to each content document as
      // it's rendered (covers desktop/tablet touch; on phones the tap-zone
      // overlay handles it — see ReaderView).
      r.hooks.content.register((contents: Contents) => {
        const doc = contents.document
        // Every section is a fresh document, so it needs the stylesheet as it
        // is rendered — this is what carries the theme across page turns.
        injectStyles(doc)
        let sx = 0
        let sy = 0
        doc.addEventListener(
          'touchstart',
          (e: TouchEvent) => {
            sx = e.changedTouches[0]?.clientX ?? 0
            sy = e.changedTouches[0]?.clientY ?? 0
          },
          { passive: true },
        )
        doc.addEventListener(
          'touchend',
          (e: TouchEvent) => {
            const dx = (e.changedTouches[0]?.clientX ?? 0) - sx
            const dy = (e.changedTouches[0]?.clientY ?? 0) - sy
            if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
              if (dx < 0) next()
              else prev()
            }
          },
          { passive: true },
        )
      })

      r.on('relocated', onRelocated)
      r.on('keyup', onKeyup)
      // epub.js redisplays `location.start.cfi` after a resize, which is the
      // page start, not the position. Point it at the anchor instead so the
      // first visible word stays on screen however often the window changes.
      r.on('resized', () => {
        const at = anchors.anchor
        const loc = r.location as unknown as { start?: { cfi: string } } | undefined
        if (at && loc?.start) loc.start.cfi = at
        verifyLayoutSoon()
      })

      // Metadata + TOC for the chrome (best-effort, non-fatal).
      b.loaded.metadata
        .then((md) => {
          title.value = (md.title ?? '').trim()
          author.value = (md.creator ?? '').trim()
        })
        .catch(() => {})
      b.loaded.navigation
        .then((nav) => {
          toc.value = flattenToc(nav.toc ?? [])
          if (lastPosition?.cfi) chapter.value = chapterFor(cfi.value)
        })
        .catch(() => {})

      const startCfi = options.initialCfi ? await options.initialCfi() : null
      // Opening a big book can take a while; its first relocation is not a reflow.
      anchors.userNavigating(60_000)
      await r.display(startCfi ?? undefined)
      loading.value = false

      // Locations index → real page numbers + accurate progress.
      b.ready
        .then(() => b.locations.generate(LOCATION_GRANULARITY))
        .then(() => {
          totalPages.value = b.locations.length()
          // Correct the progress bar once locations exist. On a mid-book resume
          // the initial relocate reports percentage 0 (pre-pagination), so the
          // bar sits at 0% until this runs. Key off cfi.value (always set by the
          // resume jump) rather than lastPosition, which is still null here
          // because that spurious 0 never cleared the persist guard.
          if (cfi.value) {
            progress.value = clampProgress(b.locations.percentageFromCfi(cfi.value))
            recomputePage()
          }
        })
        .catch(() => {})
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'failed to open book'
      loading.value = false
    }
  }

  /** Re-lay-out after the spread flag or gutter changes, staying on the same place. */
  function applyLayout(): void {
    const r = rendition.value
    if (!r) return
    settling.value = true
    const wantSpread = !!options.spread?.value
    const gap = wantSpread ? options.spreadGap?.value : undefined
    // The manager reads its own copy of the settings object; set both.
    const settings = r.settings as unknown as { gap?: number }
    settings.gap = gap
    const manager = (r as unknown as { manager?: unknown }).manager as
      { settings?: { gap?: number } } | undefined
    if (manager?.settings) manager.settings.gap = gap
    r.spread(wantSpread ? 'always' : 'none', 1)
    // The rendered section keeps the columns it was laid out with; drop it so
    // the redisplay below rebuilds it under the new layout (what epub.js's own
    // resize does before it redisplays).
    r.clear()
    redisplayAnchor()
  }

  let settleToken = 0

  /** The parts of epub.js's default manager that decide where columns go. */
  interface ManagerInternals {
    layout?: { delta: number; divisor: number }
    container?: HTMLElement
    _stageSize?: unknown
    updateLayout(): void
    resize(): void
    views?: { first(): { iframe?: HTMLIFrameElement } | undefined }
  }
  const managerOf = (): ManagerInternals | undefined =>
    (rendition.value as unknown as { manager?: ManagerInternals } | null)?.manager

  /**
   * epub.js only lays out again on a *window* resize. A layout switch changes
   * the reading surface by CSS alone, so nothing tells it the container moved:
   * its columns, delta and scroll offsets stay computed for the old width. Ask
   * it to measure the surface as it is now (forgetting the cached size, which
   * would otherwise make a resize a no-op).
   */
  function remeasure(): void {
    const m = managerOf()
    if (!m) return
    m._stageSize = undefined
    m.updateLayout()
  }

  /**
   * Does what is on screen match the layout the reader asked for? Checked from
   * the DOM and the manager, with no device sizes in it: the manager's page
   * step must be the container's width and its column count the wanted one; the
   * scroll offset must sit on a page boundary; and the rendered section must be
   * a whole number of pages wide. A mismatch is the stale-layout state: columns
   * from another mode sitting at an offset that is not a page.
   */
  function geometryMatches(): boolean {
    const m = managerOf()
    if (!m?.layout || !m.container) return true
    const width = m.container.clientWidth
    if (width <= 0) return false
    if (m.layout.divisor !== (options.spread?.value ? 2 : 1)) return false
    if (Math.abs(m.layout.delta - width) > 1.5) return false
    const rest = m.container.scrollLeft % width
    if (Math.min(rest, width - rest) > 2) return false
    const frame = m.views?.first()?.iframe
    if (frame) {
      const pages = frame.getBoundingClientRect().width / width
      if (Math.abs(pages - Math.round(pages)) * width > 3) return false
    }
    return true
  }

  /** Is the CFI inside the span the reader is currently showing? */
  function anchorOnScreen(at: string): boolean {
    const r = rendition.value
    if (!r) return true
    try {
      const shown = r.currentLocation() as unknown as
        { start?: { cfi: string }; end?: { cfi: string } } | undefined
      if (!shown?.start || !shown.end) return false
      const cfiMath = new EpubCFI()
      return cfiMath.compare(at, shown.start.cfi) >= 0 && cfiMath.compare(at, shown.end.cfi) <= 0
    } catch {
      return false
    }
  }

  /** Resolves once the rendered section's size has stopped changing (bounded). */
  async function contentSettled(): Promise<void> {
    const doc = managerOf()?.views?.first()?.iframe?.contentDocument
    if (!doc) return
    try {
      await doc.fonts?.ready
    } catch {
      /* no font loading API: size stability below still applies */
    }
    let last = -1
    for (let i = 0; i < 12; i++) {
      const size = doc.documentElement.scrollWidth
      if (size === last) return
      last = size
      await new Promise((resolve) => setTimeout(resolve, 80))
    }
  }

  const SETTLE_ATTEMPTS = 8

  /**
   * After a re-layout, put the anchored position back on screen and prove the
   * layout is the one asked for. epub.js lays a section out asynchronously, and
   * `currentLocation()` re-measures the container itself, so "the anchor is in
   * the visible span" can hold while the columns are still the old mode's. Each
   * attempt therefore re-measures, displays, and only finishes when the anchor
   * is in view *and* the geometry matches; a mismatch drops the view and tries
   * again, and from the fourth attempt forces a full epub.js resize. Bounded;
   * the latest request wins.
   */
  function redisplayAnchor(): void {
    const token = ++settleToken
    const attempt = async (n: number): Promise<void> => {
      await new Promise((resolve) => setTimeout(resolve, n === 0 ? 150 : 250))
      const r = rendition.value
      const at = anchors.anchor
      if (!r || !at || token !== settleToken) return
      if (n >= 3) {
        const m = managerOf()
        if (m) {
          m._stageSize = undefined
          m.resize()
        }
      } else {
        remeasure()
      }
      if (n > 0) r.clear()
      await r.display(at)
      // The section is still being laid out (fonts, styles, its own resize
      // observers): a display and a check taken on that moving geometry agree
      // with each other and are both wrong once it lands. Wait for it to hold
      // still, then place the anchor again on the geometry that stays.
      await contentSettled()
      if (token !== settleToken) return
      remeasure()
      await r.display(at)
      if (token !== settleToken) return
      remeasure()
      if (n < SETTLE_ATTEMPTS && !(anchorOnScreen(at) && geometryMatches())) {
        settling.value = true // never leave a wrong layout showing
        await attempt(n + 1)
      }
    }
    // Whatever happens, the latest request ends the settling state; a request
    // that was superseded leaves it to the one that replaced it.
    void attempt(0)
      .catch(() => {})
      .finally(() => {
        if (token === settleToken) settling.value = false
      })
  }

  /**
   * A window resize (which epub.js does handle, and the OS can send in bursts as
   * system bars or a hinge change) can land in the middle of a layout switch or
   * on a half-updated container. Check once it has quieted down; if the layout is
   * wrong, run the full settle.
   */
  let verifyTimer: ReturnType<typeof setTimeout> | undefined
  function verifyLayoutSoon(): void {
    clearTimeout(verifyTimer)
    verifyTimer = setTimeout(() => {
      if (!rendition.value || settling.value) return
      remeasure()
      if (!geometryMatches()) {
        settling.value = true
        redisplayAnchor()
      }
    }, 500)
  }

  function next(): void {
    anchors.userNavigating()
    void rendition.value?.next()
  }
  function prev(): void {
    anchors.userNavigating()
    void rendition.value?.prev()
  }
  function increaseFont(): void {
    fontSize.value = stepFontSize(fontSize.value, 1)
    applyStyles()
    redisplayAnchor()
  }
  function decreaseFont(): void {
    fontSize.value = stepFontSize(fontSize.value, -1)
    applyStyles()
    redisplayAnchor()
  }
  function goTo(href: string): void {
    anchors.userNavigating()
    void rendition.value?.display(href)
  }
  function currentPosition(): RelocateInfo | null {
    return lastPosition
  }

  function destroy(): void {
    clearTimeout(verifyTimer)
    const r = rendition.value
    if (r) {
      r.off('relocated', onRelocated)
      r.off('keyup', onKeyup)
      r.destroy()
    }
    book.value?.destroy()
    rendition.value = null
    book.value = null
  }

  // Re-style the rendered sections whenever a reading preference changes — the
  // app theme, or the typeface / line spacing chosen here or in Settings.
  watch([theme, font, lineSpacing, () => options.baseFontPx?.value], () => {
    applyStyles()
    redisplayAnchor()
  })
  watch([() => options.spread?.value, () => options.spreadGap?.value], applyLayout)

  onMounted(() => void load())

  return {
    loading,
    error,
    progress,
    cfi,
    atStart,
    atEnd,
    fontSize,
    settling,
    title,
    author,
    chapter,
    page,
    totalPages,
    toc,
    next,
    prev,
    increaseFont,
    decreaseFont,
    goTo,
    currentPosition,
    destroy,
  }
}
