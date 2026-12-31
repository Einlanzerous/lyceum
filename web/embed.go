// Package web embeds the built Vite SPA (the dist/ directory) so the Go binary
// can serve the reader same-origin with the JSON API — the production model
// chosen in LYCM-207. This eliminates any CORS surface: in dev the Vite proxy
// gives the same single-origin behaviour (LYCM-201), and in prod this handler
// does.
//
// The embed pattern always resolves because a placeholder dist/.gitkeep is
// checked in (the `all:` prefix includes dotfiles); a real bundle is produced
// by `make build-web` (bun run build) before `go build`. When only the
// placeholder is present, Handler serves a clear "not built" message rather
// than a stale page.
package web

import (
	"embed"
	"io/fs"
	"mime"
	"net/http"
	"path"
	"strings"
)

//go:embed all:dist
var distFS embed.FS

// Go's built-in MIME table lacks the PWA manifest, and the runtime image cannot be
// relied on to supply one.
func init() {
	if err := mime.AddExtensionType(".webmanifest", "application/manifest+json"); err != nil {
		panic("web: register webmanifest type: " + err.Error())
	}
}

// dist returns the embedded bundle rooted at dist/.
func dist() fs.FS {
	sub, err := fs.Sub(distFS, "dist")
	if err != nil {
		// Only possible if the embed directive and this path disagree, which is
		// a compile-time-adjacent programming error, not a runtime condition.
		panic("web: dist subtree missing: " + err.Error())
	}
	return sub
}

// Handler serves the embedded SPA. Existing files (index.html, hashed assets)
// are served directly; any other path falls back to index.html so client-side
// routing handles deep links like /reader/1 on reload. It is meant to be
// registered as the catch-all "/" route, with the specific API routes taking
// precedence via the ServeMux.
func Handler() http.Handler {
	return newHandler(dist())
}

func newHandler(root fs.FS) http.Handler {
	fileServer := http.FileServer(http.FS(root))
	texts := &textFiles{root: root}

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		clean := path.Clean(strings.TrimPrefix(r.URL.Path, "/"))
		if clean == "." || clean == "" {
			serveIndex(w, r, texts)
			return
		}
		// Serve the file if it exists in the bundle; otherwise SPA-fallback.
		info, err := fs.Stat(root, clean)
		if err != nil {
			serveIndex(w, r, texts)
			return
		}
		// Vite puts a content hash in every name under assets/, so what is behind
		// one never changes. The other files keep their names from build to build.
		if info.Mode().IsRegular() && strings.HasPrefix(clean, "assets/") {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		}
		// FileServer still answers for index.html, which it redirects to "/".
		if info.Mode().IsRegular() && clean != "index.html" && texts.serve(w, r, clean) {
			return
		}
		fileServer.ServeHTTP(w, r)
	})
}

// serveIndex writes index.html as the SPA entry document. It is marked
// no-cache: the document is tiny and must always reflect the current asset
// hashes, while the hashed assets themselves are safely cacheable.
func serveIndex(w http.ResponseWriter, r *http.Request, texts *textFiles) {
	if _, err := fs.Stat(texts.root, "index.html"); err != nil {
		http.Error(w, "web UI not built", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Cache-Control", "no-cache")
	if !texts.serve(w, r, "index.html") {
		http.ServeFileFS(w, r, texts.root, "index.html")
	}
}
