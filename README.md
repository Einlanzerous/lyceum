# Lyceum

A cross-platform, DRM-free ebook reader and syncing ecosystem.

- **Backend** — Go + Postgres. EPUB ingestion/parsing, library management, reading-position sync via EPUB CFI.
- **Web reader** — TypeScript + [`epub.js`](https://github.com/futurepress/epub.js), bidirectional sync with the backend.
- **Wrappers** — Wails (Windows native desktop).
- **Mobile** — native Flutter Android app (`mobile/`).
- **Ecosystem** — "Send to Kindle" SMTP delivery; API hooks for **Project Eidolon** (reading location + raw chapter text for local TTS streaming).

Tracked in Switchyard under project key **`LYCM`**.

## Layout

```
cmd/lyceum/      # server entrypoint (Phase 1)
internal/store/  # Postgres schema + repository (LYCM-102/103)
internal/epub/   # EPUB metadata parser + CFI utils (LYCM-104/108)
internal/api/    # REST handlers: /upload /library /sync (LYCM-105/106/107)
migrations/      # embedded SQL migrations (LYCM-102)
web/             # TypeScript + epub.js reader (Phase 2)
wrappers/        # native desktop shell: Wails (Windows) (Phase 3)
mobile/          # native Flutter Android app (LYCM-700)
docs/            # architecture + eidolon-api contract
```

## Database

Lyceum uses the shared construct-server Postgres 16 (`postgres` container,
`127.0.0.1:5432`). The `lyceum` and `lyceum_test` databases and the
`lyceum_user` role are provisioned by `~/construct-server/db/init-db.sh`.

Connection is via `DATABASE_URL` (a libpq/pgx DSN). Copy `.env.example` to
`.env` and fill in the password (kept out of git):

```sh
cp .env.example .env     # then set the lyceum_user password
```

| Var                  | Purpose                                        |
|----------------------|------------------------------------------------|
| `DATABASE_URL`       | App connection (the `lyceum` database)         |
| `TEST_DATABASE_URL`  | Store/API tests (the `lyceum_test` database)   |

## Quickstart

The frontend toolchain is [Bun](https://bun.sh) (LYCM-71). Install the version
pinned in `web/package.json`'s `packageManager` field — CI and the production
image build with exactly that one, and a newer bun's module resolution has been
seen to break `vue-tsc` on `.vue` imports:

```sh
curl -fsSL https://bun.sh/install | bash -s "bun-v1.3.14"
```

```sh
cp .env.example .env           # then set the lyceum_user password
make dev                       # backend (:8080, auto-migrates) + Vite reader (HMR)
```

`make dev` runs both processes together and proxies the reader's API calls to
the backend; open the Vite URL it prints (default http://localhost:5173) and
Ctrl-C stops both. Backend only:

```sh
go build ./...                 # compile
set -a; . ./.env; set +a       # load DATABASE_URL
make run                       # boots HTTP server with /healthz
curl localhost:8080/healthz
```

## Native desktop wrapper (LYCM-300)

Phase 3 packages the *same* web reader as a native Windows `.exe` (Wails) that
reaches a remote Lyceum server and syncs just like the browser. See
[`wrappers/`](wrappers/) for the full picture; the short version:

- The shell embeds the SPA built with `bun run build:native`. In that mode the
  frontend prefixes every API call with a **server URL the user configures on
  first run** (Settings → Connection) instead of using same-origin relative
  URLs. The web build is unchanged.
- The backend allows the shell's cross-origin calls via a CORS allowlist
  (`internal/api/cors.go`). The built-in Wails origin works out of the box;
  `LYCEUM_CORS_ORIGINS` extends it.

```sh
make wails-windows     # → wrappers/wails/build/bin/Lyceum.exe   (needs the Wails CLI)
```

Android is a separate native Flutter app under [`mobile/`](mobile/lyceum)
(LYCM-700), not a web-shell wrapper. It is a **client for a server you run**: a
store install starts with no address at all and is pointed at a library by
scanning an invite, one scan settling both the address and the sign-in
(LYCM-101/104). Onboarding, from both ends, is
[`docs/mobile-onboarding.md`](docs/mobile-onboarding.md).

## Accounts (LYCM-801)

Lyceum supports a household: several people share one shelf but keep their own
reading positions, so one person finishing a book doesn't show everyone else as
finished. There are no passwords — sign-in is by one-time invite.

**Enforcement is off by default** (`LYCEUM_AUTH=false`). While it is off the
reader core is open and every request is served as the owner, exactly as before
accounts existed. That default is for the single-user self-host; a household
turns it on, and both clients ship a sign-in screen to meet it.

**A server with a household on it refuses to start with enforcement off**
(LYCM-116). Since every request would be served as the owner, a second account is
proof the setting is missing rather than meant: the server exits naming
`LYCEUM_AUTH` instead of merging several people's reading into one identity where
nothing errors. A single-user install holds only the seeded owner, so it never
trips the guard and still starts with no configuration at all.

- **The owner** is the account that adopts all pre-accounts reading history, and
  the only one who can invite or remove people. Set `LYCEUM_OWNER_EMAIL` /
  `LYCEUM_OWNER_NAME`; the row itself is seeded by migration 0011.
- **First boot** prints a one-time sign-in invite for the owner. Redeem it once
  (`POST /auth/session`) to get the long-lived session token the client carries as
  `Authorization: Bearer`. `lyceum mint-token` issues another if it's lost.
- **Adding someone** — `POST /admin/users {email, display_name}` returns *their*
  one-time invite. (This is also the hook Purser provisions through.) Invites
  expire after 7 days. The `/admin` routes are refused entirely while
  `LYCEUM_AUTH=false`, since a server that can't tell who is asking shouldn't be
  minting credentials — use `lyceum mint-token` on the host to bootstrap.
- **Adding your own device** — `POST /auth/invite` mints a key for whoever is
  asking, so a phone or tablet can be paired from Settings → Your devices without
  the owner doing it for them. It needs no ownership (the session asking already
  has everything the new one will), but it shares the `/admin` refusal while
  `LYCEUM_AUTH=false`, for the same reason.
- **Two ways to present a session** — `Authorization: Bearer <token>` for native
  clients, or the `lyceum_session` cookie that sign-in also sets. The cookie is
  not optional garnish: the shelf loads covers with plain `<img src>` tags, which
  cannot carry a header.
- **Cloudflare Access SSO (LYCM-803)** — when Lyceum sits behind Cloudflare
  Access, set `CF_ACCESS_TEAM_DOMAIN` and `CF_ACCESS_AUD` (both public
  identifiers from the Zero Trust dashboard). The browser SPA then trades its
  edge-verified identity for a session on load, so a household member behind the
  gate signs in with no second step. The verified email must match an existing
  account — unknown emails are refused, **never auto-provisioned**.
- **The phone does not go through that gate.** A bearer token cannot open an SSO
  login wall, so the Android app reaches the API on a separate public origin that
  authenticates by invite (LYCM-101). Name it in `LYCEUM_MOBILE_BASE_URL` and
  every minted invite carries a sign-in URL built from it — the owner then mints
  invites from the gated hostname they administer from and the QR still points
  somewhere a phone can reach (LYCM-102).

Two token namespaces exist and are never interchangeable: **session tokens** (in
the database, guard the reader core, belong to people) and the **service tokens**
below (database rows, scoped, issued with `lyceum service-token`, belong to programs). A service token cannot
read a library; a session cannot drive a Kindle delivery.

| Route | |
|---|---|
| `POST /auth/session` | redeem an invite → `{user, session_token}` |
| `DELETE /auth/session` | sign out this device only |
| `GET` / `PATCH /auth/me` | current account; rename yourself |
| `GET /auth/sessions` | your signed-in devices |
| `DELETE /auth/sessions/{id}` | revoke one of *your own* devices |
| `POST /auth/invite` | a one-time key for **yourself** — add a device |
| `POST` / `GET /admin/users` | invite a member (returns a one-time token) / list |
| `POST /admin/users/{id}/invite` | re-invite (a second device, or a lost token) |
| `DELETE /admin/users/{id}` | remove a member (the owner can't be removed) |

Reading positions are keyed `(book, user, device)`, so two people can read the
same book on the same shared tablet without colliding.

## Ecosystem & Agent Integration (LYCM-400)

Phase 4 adds two integrations on top of the core, both gated by service
tokens: hashed database rows, one scope each (`eidolon:read` / `delivery:send`),
issued and revoked on the server with `lyceum service-token mint|revoke|list`
(revocation takes effect on the next request; every issue and revoke is written
to `audit_log`). A third scope, `admin:read`, reaches only the count-only
`GET /admin/users/active` ([docs/active-users-api.md](docs/active-users-api.md)).
See [`.env.example`](.env.example) for every knob.

- **Send to Kindle** (LYCM-401/402) — configure an SMTP relay
  (`LYCEUM_SMTP_*`) and a `LYCEUM_KINDLE_ADDR`; deliveries run off an in-process
  async queue.
  - `POST /books/{id}/send-to-kindle` *(scope `delivery:send`)* — body
    `{"to_addr": "..."}` optional, falls back to the configured address. Returns
    `202` with a queued delivery record.
  - `GET /books/{id}/deliveries` *(scope `delivery:send`)* — delivery history /
    status (`queued` → `sent` | `failed`).
  - With `LYCEUM_KINDLE_AUTO_SEND=true`, every uploaded book is auto-delivered.
- **Project Eidolon hooks** (LYCM-403/404) — read-only reading-location and
  TTS-ready chapter text under `/eidolon/*` *(scope `eidolon:read`)*. Contract:
  [`docs/eidolon-api.md`](docs/eidolon-api.md).

## Acquisition & inventory (LYCM-601)

Lyceum tracks **ownership** of a title separately from having its EPUB. The
`inventory` table is keyed by canonical ISBN-13 and carries an
`acquisition_state` (`owned` → `wanted` → `acquiring` → `ingested`) plus a
nullable link to the ingested `books` row — so a physical book you own can be
recorded before any digital file exists.

- **Capture** *(feeds LYCM-602 barcode scanning)*
  - `POST /inventory` — body `{"isbn": "...", "title"?, "author"?, "find_digital"?}`.
    Accepts any ISBN-10/13 form (hyphenated, `urn:isbn:`, ISBN-10), normalizes to
    ISBN-13, and records the title as `owned`. With `find_digital: true` it hands
    the ISBN to the acquisition pipeline and marks it `wanted` (a title already
    `ingested` is left untouched). Returns the inventory entry.
  - `GET /inventory` — all entries, most-recently-updated first.
- **Folder ingest** — set `LYCEUM_BOOKS_WATCH_DIR` to the acquisition stack's
  book library (`/data/media/books` in
  [`argosy-acquisition`](../../construct-server/services/argosy-acquisition)).
  A poller picks up new EPUBs and runs the *same* core as `POST /upload`
  (validate → SHA-256 dedup → store), then stamps the ISBN from the EPUB's
  `dc:identifier` onto inventory and flips it to `ingested`. Upload and folder
  ingest share one code path (`ingestEPUB`), so dedup holds across both.
- **Folder-mismatch hold (`path_mismatch`)** — a file laid out as
  `<watch dir>/<Author>/<Title (Year)>/<file>` whose EPUB author **and** title
  both disagree with those folders is held in the review queue with the
  `path_mismatch` flag (shown as "Doesn't match folder") instead of publishing.
  That is how a wrong book ends up filed under a wanted title, for example a
  two-book pack grabbed for one of them. Only when both sides disagree: fewer
  than half of the title folder's words appear in the EPUB title, and the
  author folder and EPUB creator share no name of two or more letters.
  Subtitles, apostrophes, accents, initials, inverted authors, a trailing `()`
  or `(year)` on the folder, missing metadata and folder and metadata in
  different scripts never trigger it, and neither do uploads or other layouts.
  It follows `LYCEUM_INGEST_QC` (off means no hold) and covers newly ingested
  files, not re-stamped ones. **Rejecting a held watched-folder book tombstones
  its path as well as its content**, so the watcher skips whatever lands at that
  path next: a corrected file filed under the same name has to be uploaded in
  Lyceum (or the path changed).
- **Acquire** — the `argosy-acquisition` **Bindery** container grabs DRM-free
  EPUBs for owned titles and imports them to `/data/media/books`, where the
  watcher ingests them. The `ISBN → request a grab` step is behind an `Acquirer`
  seam. Set both `LYCEUM_BINDERY_BASE_URL` and `LYCEUM_BINDERY_API_KEY` and the
  live Bindery client is wired in at boot (the log prints `bindery acquirer
  enabled`). Bindery creates the authors it adds this way with **no quality
  profile**, and a profile-less author takes the first format that turns up
  (`.mobi`/`.azw3` omnibus releases the EPUB-only watcher then refuses). So
  the acquirer adds without `searchOnAdd`, gives a profile-less author one —
  by default the first profile whose cutoff is `epub` (Bindery's stock
  "E-Book"), or the id or name in `LYCEUM_BINDERY_QUALITY_PROFILE` — and only
  then triggers Bindery's search, so the release decision sees the profile.
  Authors that already carry a profile are left alone. Leave *either* unset
  and the seam falls back to a logging no-op:
  `find_digital` requests still move the inventory row to `wanted`, but nothing
  is ever grabbed — so a deploy that forgets the vars looks healthy while
  acquiring nothing. The boot log calls this out (`no-op acquirer`); watch for
  it. The Bindery side lives in
  [`argosy-acquisition`](../../construct-server/services/argosy-acquisition).

### Reconciling wanted titles with books already on the shelf (`reconcile-wanted`)

A title can sit in `inventory` as `wanted` while its EPUB is already on the
shelf under another ISBN: ingest could not join them and opened a row of its
own for the book. `lyceum reconcile-wanted` links such a pair. It uses the same
environment as the server and, by default, is a **dry run**: it writes nothing
and prints one verdict with a reason for every `wanted` row that has no book.

- **link**: exactly one *published* book has the same normalized title and
  author (the dedup rules: case, accents, punctuation, a leading article,
  "Surname, Given") and no other wanted row matches that book.
- **no match**: no published book matches. A held book that matches is never
  linked; approve it in review first.
- **ambiguous**: two or more books match, or two wanted rows match one book.
- **blocked**: the book already owns an inventory row that differs from the
  wanted row in normalized title or author, or carries a different `work_id`.
  The verdict names both rows and nothing is written.

Folding a link **deletes the book's own inventory rows**, so for each link the
dry run lists every row it would delete with its ISBNs, `work_id`, series and
index. The ISBNs move to the wanted row, which also takes the deleted row's
`work_id` and series intent when it has none, and the series intent is applied
to a book that has no series. If both rows carry a series intent and they
differ, the wanted row's wins and the output prints the one that is dropped.

    lyceum reconcile-wanted           # dry run
    lyceum reconcile-wanted --apply   # perform the links

Back up the database before `--apply`. `--apply` computes its own plan, and
each link runs in one transaction that locks the wanted row, the book and its
own rows and re-checks them, so a row that changed meanwhile is skipped or
blocked rather than folded blind. Compare the `deleted` lines it prints with
the dry run you approved. A second
run changes nothing. There is no fuzzy matching: a title spelled differently,
or a link the verdict calls blocked, is left for a person.

## Roadmap (Switchyard epics)

| Epic     | Phase | Theme                                   |
|----------|-------|-----------------------------------------|
| LYCM-100 | 1     | Core foundation (Go & storage)          |
| LYCM-200 | 2     | Web reader (TypeScript & epub.js)       |
| LYCM-300 | 3     | Cross-platform wrappers (Wails desktop)  |
| LYCM-400 | 4     | Ecosystem & agent integration           |
