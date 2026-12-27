import { fileURLToPath, URL } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'

// The Go backend (Phase 1) exposes no CORS middleware, so in development we proxy
// the API routes to it and the app only ever calls same-origin relative URLs.
// In production LYCM-207 serves this built bundle from the same Go server, so the
// same relative URLs resolve directly — no proxy needed there.
const BACKEND = process.env.LYCEUM_BACKEND ?? 'http://localhost:8080'
const apiRoutes = ['/upload', '/library', '/sync', '/books']

// `--mode embedded` builds the same web-target SPA into the Flutter app's assets,
// where the app serves it to its reader WebView over loopback (LYCM-178).
const EMBEDDED_DIR = fileURLToPath(new URL('../mobile/lyceum/assets/reader', import.meta.url))

// The build empties its output folder. pubspec.yaml lists these folders, and
// Flutter fails on a listed folder that is missing, so the committed
// placeholders have to come back with every build.
function keepPlaceholders(): Plugin {
  return {
    name: 'lyceum-keep-placeholders',
    generateBundle() {
      for (const fileName of ['.gitkeep', 'assets/.gitkeep', 'icons/.gitkeep'])
        this.emitFile({ type: 'asset', fileName, source: '' })
    },
  }
}

export default defineConfig(({ mode }) => ({
  plugins: [vue(), ...(mode === 'embedded' ? [keepPlaceholders()] : [])],
  define: {
    // Build target (LYCM-300), surfaced as import.meta.env.VITE_LYCEUM_TARGET.
    // The native (Wails) shell builds with `bun run build:native`
    // (`vite build --mode native`); api/base.ts reads this to decide whether
    // API URLs are same-origin relative (web) or prefixed with the
    // user-configured remote backend (native). `--mode` keeps it cross-platform
    // with no extra dependency. Default: web.
    'import.meta.env.VITE_LYCEUM_TARGET': JSON.stringify(mode === 'native' ? 'native' : 'web'),
    // The app's own version (LYCM-300), baked from the release version in CI;
    // update/useUpdate.ts compares it against the latest GitHub release to show
    // the update banner. '' for dev/unversioned builds → update check disabled.
    'import.meta.env.VITE_APP_VERSION': JSON.stringify(process.env.VITE_APP_VERSION ?? ''),
    // Optional build-time default backend URL (LYCM-300). A "my library" native
    // build for friends & family bakes the home server here so first run is
    // zero-config; base.ts falls back to it when no URL is saved. Read from the
    // build env so CI/local builds can set it without a source edit; '' (the
    // generic self-hoster build and the web build) means "prompt on first run".
    'import.meta.env.VITE_LYCEUM_DEFAULT_SERVER': JSON.stringify(
      // Never in the app's bundle: a store build names no server (LYCM-104).
      mode === 'embedded' ? '' : (process.env.VITE_LYCEUM_DEFAULT_SERVER ?? ''),
    ),
  },
  build: {
    ...(mode === 'embedded' ? { outDir: EMBEDDED_DIR, emptyOutDir: true } : {}),
    // Firefox is the primary browser: es2022 plus Firefox 160 (the floor, see
    // CLAUDE.md "Browser target") and the Chrome/Safari that Baseline Widely
    // available implies. Anything newer is progressive enhancement.
    target: ['es2022', 'firefox160', 'chrome120', 'safari17'],
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    proxy: Object.fromEntries(
      apiRoutes.map((route) => [route, { target: BACKEND, changeOrigin: true }]),
    ),
  },
}))
