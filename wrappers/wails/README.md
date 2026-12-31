# Lyceum desktop (Wails / Windows)

The Windows `.exe` shell for the Lyceum reader (LYCM-300). It hosts the **same**
TypeScript SPA as the web build inside a native WebView2 window. It ships no
backend — it is a client that talks to your Lyceum server over HTTP, so on
first launch it asks for your server URL (Settings → Connection).

## How it fits together

- The SPA is built with `bun run build:native` (`web/`), which flips
  `import.meta.env.VITE_LYCEUM_TARGET` to `native`. In that mode
  `web/src/api/base.ts` prefixes every API call with the configured server URL
  instead of using same-origin relative URLs.
- `copy-dist.mjs` copies `web/dist` into `frontend/dist`, which `main.go`
  embeds via `//go:embed all:frontend/dist`.
- Wails serves those assets from `http://wails.localhost`. That origin is in the
  backend's CORS allowlist (`internal/api.DefaultCORSOrigins`), so the
  cross-origin API calls succeed without extra server config.

## Prerequisites (on the build machine)

- Go 1.25+
- The Wails CLI: `go install github.com/wailsapp/wails/v2/cmd/wails@latest`
- Node 20+ (for the frontend build)
- Windows host **or** a Linux host set up for Wails Windows cross-compilation.
  Run `wails doctor` to confirm your toolchain.

## Build

From the repository root:

```sh
make wails-windows          # builds the SPA, copies it in, runs `wails build`
```

or directly in this directory:

```sh
wails build -platform windows/amd64
```

The first build runs `go mod tidy` for this module (resolving Wails) and the
`frontend:build` step in `wails.json` (web build + `copy-dist.mjs`). The output
`.exe` lands in `build/bin/Lyceum.exe`.

### Two flavors: generic vs. "my library"

By default the `.exe` prompts for a server URL on first run — the right build for
other self-hosters, who point it at their own server. To ship a **zero-config**
build for friends & family pointed at *your* server, bake the URL in via
`VITE_LYCEUM_DEFAULT_SERVER` (the build env flows through `copy-dist.mjs` →
`bun run build:native`):

```sh
VITE_LYCEUM_DEFAULT_SERVER=https://library.example.com make wails-windows
```

That build skips the first-run prompt and loads the library immediately; the
address is still editable in Settings → Connection. An unset value (the plain
`make wails-windows` above) leaves the prompt in place. See
[`web/src/api/base.ts`](../../web/src/api/base.ts) for the resolution order
(saved URL → baked default → prompt).

Live development against a running backend:

```sh
wails dev
```

## Connecting and signing in (LYCM-168)

On a server that enforces sign-in, paste the **whole invite link** into the
sign-in screen. The app shows the host it names, and connects only once you
confirm. Links carry a host when the server sets `LYCEUM_MOBILE_BASE_URL`; point
that at the direct `https` hostname, since Cloudflare Access SSO cannot work from
this shell. A bare key or pairing code works once a server is saved in
Settings → Connection.

Changing the server there tries the new one first. Nothing changes if it does not
answer; if it does, this device forgets its session on the old one (the server
still lists it until you revoke it there).

The first launch of a build with the storage marker (`lyceum.storage_v`) drops
any server URL and session an older build saved.

Use `https`. Plain `http` works today because Wails serves the app from
`http://wails.localhost`; a future Wails serving `https://wails.localhost` would
block it as mixed content.

## Reading with no server (LYCM-180)

Opening a book downloads it. The app keeps downloaded books, covers, the shelf, the
account and unsent page turns in the WebView's IndexedDB (`web/src/offline/`), keyed
by server and user, and starts from them when the server does not answer. It follows
the Android app's rules:

- Page turns and read marks are written here first and sent when the server answers:
  at start, when the window comes back, when the network returns, and on a timer.
- A book deleted from the library leaves this device at the next refresh, and a
  replaced file is downloaded again.
- Signing out, or moving to another server, deletes what was kept. An expired session
  keeps it, unopenable, until the same person signs in again.

If IndexedDB does not work, the app logs a warning and reads from the server.

## Native shell (LYCM-305)

- **Menu bar** — File → Exit (Ctrl+Q), View → Reload (Ctrl+R) / Toggle Full
  Screen (F11), Help → repo and releases links. Callbacks are Wails runtime
  calls, not bound methods, so `-skipbindings` builds stay lossless.
- **Window state** — size, position and maximised-ness are saved to
  `%AppData%\Lyceum\window-state.json` on close and restored on launch
  (`winstate/`, Wails-free so it tests on any host). Corrupt or undersized files
  are ignored; delete the file to reset.
- **Background** — the native window background is the SPA's default dark
  `--bg` (`#171717`), so there is no white flash before the first paint. If
  `--bg` changes in `web/src/styles/main.css`, update `BackgroundColour` in
  `main.go` with it.

## Installer & releases

`make wails-windows` produces the bare `Lyceum.exe`. For distribution, build an
**NSIS installer** instead — it installs to Program Files, creates Start-menu and
desktop shortcuts, registers an uninstaller, and bootstraps the WebView2 runtime:

```sh
wails build -platform windows/amd64 -skipbindings -nsis   # needs makensis (NSIS)
# → build/bin/Lyceum-amd64-installer.exe
```

The installer is defined by [`build/windows/installer/project.nsi`](build/windows/installer/project.nsi)
(tracked, customizable); `wails_tools.nsh` next to it is regenerated on every
build and git-ignored. The version shown in Add/Remove Programs comes from
`wails.json` → `info.productVersion`.

CI does this automatically via **Release Please**
([`.github/workflows/release.yml`](../../.github/workflows/release.yml)): merges
to `main` build up a release PR (version bump + `CHANGELOG.md` from the
conventional commits); merging that PR creates the tag + GitHub Release, and the
`windows-installer` job then stamps the version, builds the installer on a
Windows runner (NSIS preinstalled), and attaches it + the portable `.exe` to the
Release. No hand-cut tags — cutting a release is just merging the bot's PR.

### In-app update check

The native shell checks GitHub for a newer release on startup and shows a
dismissible "Lyceum X.Y.Z is available — Download" banner linking to the release
([`web/src/update/useUpdate.ts`](../../web/src/update/useUpdate.ts) +
`UpdateBanner.vue`). It's a notify-and-open nudge, not a silent background
updater — that wants signed packages first. The check compares the release
against the version baked in at build time (`VITE_APP_VERSION`, set from the
release version by the CI installer job); dev/unversioned builds skip it. The
web build never shows it.

### Code signing (opt-in)

Unsigned installers trip SmartScreen, which non-technical users won't click
through — sign before sharing beyond yourself. The release workflow signs the
installer automatically **when** the repo has these secrets (skipped otherwise):

- `WINDOWS_PFX_BASE64` — base64 of your code-signing `.pfx`
- `WINDOWS_PFX_PASSWORD` — its password

To also sign the inner `Lyceum.exe`, split the build (build the `.exe` → sign it
→ run `makensis` on `project.nsi`), or wire the commented `!finalize` /
`!uninstfinalize` `signtool` hooks in `project.nsi`.

## Notes

- This is a separate Go module (`github.com/magos/lyceum/wrappers/wails`) so the
  heavy Wails/WebView2 dependency tree never touches the backend module. The
  root `go build ./...` does not descend here.
- End users need the Microsoft **WebView2** runtime, which is preinstalled on
  current Windows 10/11. Use `wails build -webview2 embed` to bundle it if you
  must target machines without it.
