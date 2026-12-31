package web

import (
	"bytes"
	"compress/gzip"
	"io/fs"
	"mime"
	"net/http"
	"path"
	"strconv"
	"strings"
	"sync"
)

// textFiles sends the bundle's text files compressed (LYCM-173). Each file is
// compressed once, on first request, and kept: the bundle cannot change while the
// binary runs.
type textFiles struct {
	root   fs.FS
	zipped sync.Map // name -> func() []byte
}

// serve answers with the gzipped file. It reports false, having written nothing,
// when the plain file should be sent instead: not text, not smaller compressed, or
// a client that did not ask for gzip or wants a byte range.
func (t *textFiles) serve(w http.ResponseWriter, r *http.Request, name string) bool {
	contentType := mime.TypeByExtension(path.Ext(name))
	if !isText(contentType) {
		return false
	}
	// Set for the plain answer too: a shared cache must not hand one client's
	// encoding to another.
	w.Header().Add("Vary", "Accept-Encoding")
	if r.Header.Get("Range") != "" || !acceptsGzip(r.Header.Values("Accept-Encoding")) {
		return false
	}
	body := t.gzipped(name)
	if body == nil {
		return false
	}
	h := w.Header()
	h.Set("Content-Type", contentType)
	h.Set("Content-Encoding", "gzip")
	h.Set("Content-Length", strconv.Itoa(len(body)))
	w.WriteHeader(http.StatusOK)
	if r.Method != http.MethodHead {
		_, _ = w.Write(body)
	}
	return true
}

// gzipped returns the compressed file, or nil if it cannot be read or does not
// get smaller.
func (t *textFiles) gzipped(name string) []byte {
	once, _ := t.zipped.LoadOrStore(name, sync.OnceValue(func() []byte {
		plain, err := fs.ReadFile(t.root, name)
		if err != nil {
			return nil
		}
		var buf bytes.Buffer
		zw, err := gzip.NewWriterLevel(&buf, gzip.BestCompression)
		if err != nil {
			return nil
		}
		if _, err := zw.Write(plain); err != nil {
			return nil
		}
		if err := zw.Close(); err != nil || buf.Len() >= len(plain) {
			return nil
		}
		return buf.Bytes()
	}))
	return once.(func() []byte)()
}

func isText(contentType string) bool {
	mediaType, _, _ := strings.Cut(contentType, ";")
	switch mediaType {
	case "application/javascript", "application/json", "application/manifest+json", "image/svg+xml":
		return true
	}
	return strings.HasPrefix(mediaType, "text/")
}

// acceptsGzip reads Accept-Encoding: gzip by name or by "*", unless its weight is
// zero. The name wins over the wildcard.
func acceptsGzip(headers []string) bool {
	wildcard := false
	for _, item := range strings.Split(strings.Join(headers, ","), ",") {
		coding, params, _ := strings.Cut(item, ";")
		wanted := true
		if key, weight, ok := strings.Cut(params, "="); ok && strings.EqualFold(strings.TrimSpace(key), "q") {
			q, err := strconv.ParseFloat(strings.TrimSpace(weight), 64)
			wanted = err == nil && q > 0
		}
		switch strings.ToLower(strings.TrimSpace(coding)) {
		case "gzip":
			return wanted
		case "*":
			wildcard = wanted
		}
	}
	return wildcard
}
