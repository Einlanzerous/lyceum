# Reader smoke (e2e)

epub.js renders into a real iframe and is not meaningfully testable under
jsdom/vitest, so the rendering path (LYCM-204/205/206) is covered here with a
Playwright smoke driving the **system Chrome** (`channel: 'chrome'`) and, as the
primary browser, Playwright's bundled Firefox (`bunx playwright install firefox`,
then `--project=firefox`).

## Run

The repo's `testdata` EPUBs are single-page, so the specs need a multi-page
book — `make-fixture.mjs` generates one. The backend content-addresses uploads,
so pass a unique tag to get a book with **no stored position** (full navigation
range, clean restore assertions).

```sh
# 1. Backend on an alternate port (8080 may be taken):
LYCEUM_ADDR=:8099 LYCEUM_DATA_DIR=$(mktemp -d) make -C .. run &   # from web/

# 2. Dev server proxying the API to that backend, on a fixed port:
LYCEUM_BACKEND=http://localhost:8099 bun run dev -- --port 5180 --strictPort &

# 3. Generate + upload a fresh multi-page book, capture its id:
bun e2e/make-fixture.mjs /tmp/sample.epub "run-$(date +%s)"
ID=$(curl -sF file=@/tmp/sample.epub http://localhost:8099/upload | jq .id)

# 4. Run the specs against it:
E2E_BOOK_ID=$ID bun run test:e2e
```

Override `PLAYWRIGHT_BASE_URL` / `E2E_BOOK_ID` to point at a different stack.
The specs share one book's reading position and run serially (`workers: 1`).

## Unfolded Fold reader (`fold.spec.ts`)

Exercises the Android-WebView layouts (wide single column, two-page spread, the
Aa layout setting) by presenting the Fold's CSS viewports (690x829 unfolded,
344x882 folded) with the Android System WebView user agent, Firefox only.
The 'fold anchoring' cases need a book whose words are all unique:

```sh
bun e2e/make-fixture.mjs /tmp/words.epub "words-$(date +%s)" words
E2E_WORDS_BOOK_ID=$(curl -sF file=@/tmp/words.epub http://localhost:8099/upload | jq .id) \
  E2E_BOOK_ID=$ID bun run test:e2e --project=firefox
```

## The Android app's bundled reader (`bundled.spec.ts`)

Checks that a position saved by the reader page the app ships opens the same
page in the web reader, and the reverse (LYCM-178). `reader_host.dart` runs the
app's store, download, queue and loopback server without a phone:

```sh
make build-web-embedded                      # from the repo root
READY=$(mktemp -u)
(cd mobile/lyceum && LYCEUM_E2E_SERVER=http://localhost:8099 \
  LYCEUM_E2E_BOOK_ID=$E2E_WORDS_BOOK_ID LYCEUM_E2E_READY=$READY \
  flutter test test/e2e/reader_host.dart) &
# once $READY exists:
E2E_BUNDLED_READY=$READY E2E_WORDS_BOOK_ID=$E2E_WORDS_BOOK_ID \
  bun run test:e2e bundled --project=firefox
rm $READY                                    # stops the host
```

Upload a fresh `words` book for each run: the spec starts from its first page.

## The desktop app with no server (`offline.spec.ts`)

Runs the native build in a browser, on its own origin, with a small proxy in
front of the backend that can go down or cut a transfer short (LYCM-180). The
backend has to allow that origin:

```sh
LYCEUM_CORS_ORIGINS=http://localhost:5188 LYCEUM_ADDR=:8099 ... make -C .. run &
bunx vite build --mode native --outDir /tmp/lyceum-native
bunx vite preview --outDir /tmp/lyceum-native --port 5188 --strictPort &
E2E_NATIVE_URL=http://localhost:5188 E2E_BACKEND=http://localhost:8099 \
  E2E_WORDS_BOOK_ID=$E2E_WORDS_BOOK_ID bun run test:e2e offline
```

Upload a fresh `words` book for each run, and approve it (`curl -X POST
http://localhost:8099/books/$ID/approve`): the spec starts from the shelf, and the
ingest check holds the fixture for review.
