package web

import (
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

const immutable = "public, max-age=31536000, immutable"

var (
	script = strings.Repeat("console.log('a page of a book');\n", 200)
	index  = "<!doctype html>" + strings.Repeat("<p>shelf</p>", 50)
	bundle = fstest.MapFS{
		"index.html":              {Data: []byte(index)},
		"manifest.webmanifest":    {Data: []byte(`{"icons":[` + strings.Repeat(" ", 200) + `]}`)},
		"favicon.ico":             {Data: []byte("\x00icon")},
		"assets/reader-Ab12.js":   {Data: []byte(script)},
		"assets/tiny-Cd34.js":     {Data: []byte("1")},
		"assets/serif-Ef56.woff2": {Data: []byte("wOF2" + strings.Repeat("x", 500))},
	}
)

func get(t *testing.T, h http.Handler, method, target string, headers map[string]string) (*http.Response, string) {
	t.Helper()
	req := httptest.NewRequest(method, target, nil)
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	res := rec.Result()
	var body io.Reader = res.Body
	if res.Header.Get("Content-Encoding") == "gzip" && method != http.MethodHead {
		zr, err := gzip.NewReader(res.Body)
		if err != nil {
			t.Fatalf("%s: not gzip: %v", target, err)
		}
		body = zr
	}
	b, err := io.ReadAll(body)
	if err != nil {
		t.Fatal(err)
	}
	return res, string(b)
}

func TestHandlerHeaders(t *testing.T) {
	h := newHandler(bundle)
	for _, tc := range []struct {
		target, accept          string
		cache, encoding, prefix string
	}{
		{"/assets/reader-Ab12.js", "gzip, deflate, br", immutable, "gzip", "text/javascript"},
		{"/assets/reader-Ab12.js", "", immutable, "", "text/javascript"},
		{"/assets/reader-Ab12.js", "br", immutable, "", "text/javascript"},
		{"/assets/reader-Ab12.js", "gzip;q=0, *", immutable, "", "text/javascript"},
		{"/assets/tiny-Cd34.js", "gzip", immutable, "", "text/javascript"},
		{"/assets/serif-Ef56.woff2", "gzip", immutable, "", ""},
		{"/", "gzip", "no-cache", "gzip", "text/html"},
		{"/", "", "no-cache", "", "text/html"},
		{"/reader/1", "gzip", "no-cache", "gzip", "text/html"},
		// A chunk from an older build gets the page, which must not be kept as it.
		{"/assets/reader-Old0.js", "gzip", "no-cache", "gzip", "text/html"},
		{"/manifest.webmanifest", "gzip", "", "gzip", "application/manifest+json"},
		{"/favicon.ico", "gzip", "", "", ""},
		// Not a file, so not immutable.
		{"/assets/", "gzip", "", "", ""},
	} {
		t.Run(tc.target+" "+tc.accept, func(t *testing.T) {
			res, body := get(t, h, http.MethodGet, tc.target, map[string]string{"Accept-Encoding": tc.accept})
			if res.StatusCode != http.StatusOK {
				t.Fatalf("status = %d", res.StatusCode)
			}
			if got := res.Header.Get("Cache-Control"); got != tc.cache {
				t.Errorf("Cache-Control = %q, want %q", got, tc.cache)
			}
			if got := res.Header.Get("Content-Encoding"); got != tc.encoding {
				t.Errorf("Content-Encoding = %q, want %q", got, tc.encoding)
			}
			if got := res.Header.Get("Content-Type"); !strings.HasPrefix(got, tc.prefix) {
				t.Errorf("Content-Type = %q, want %q", got, tc.prefix)
			}
			if isText(res.Header.Get("Content-Type")) && tc.target != "/assets/" &&
				res.Header.Get("Vary") != "Accept-Encoding" {
				t.Errorf("Vary = %q", res.Header.Get("Vary"))
			}
			want := index
			if f, ok := bundle[strings.TrimPrefix(tc.target, "/")]; ok {
				want = string(f.Data)
			}
			if tc.target != "/assets/" && body != want {
				t.Errorf("body is %d bytes, want %d", len(body), len(want))
			}
		})
	}
}

func TestHandlerRangeAndHead(t *testing.T) {
	h := newHandler(bundle)
	const target = "/assets/reader-Ab12.js"

	res, body := get(t, h, http.MethodGet, target, map[string]string{"Accept-Encoding": "gzip", "Range": "bytes=0-6"})
	if res.StatusCode != http.StatusPartialContent || body != script[:7] || res.Header.Get("Content-Encoding") != "" {
		t.Errorf("range: %d %q %q", res.StatusCode, body, res.Header.Get("Content-Encoding"))
	}

	res, body = get(t, h, http.MethodHead, target, map[string]string{"Accept-Encoding": "gzip"})
	if res.StatusCode != http.StatusOK || body != "" || res.Header.Get("Content-Encoding") != "gzip" {
		t.Errorf("head: %d, %d bytes, %q", res.StatusCode, len(body), res.Header.Get("Content-Encoding"))
	}
}

func TestHandlerNotBuilt(t *testing.T) {
	res, body := get(t, newHandler(fstest.MapFS{}), http.MethodGet, "/", nil)
	if res.StatusCode != http.StatusInternalServerError || !strings.Contains(body, "web UI not built") {
		t.Errorf("got %d %q", res.StatusCode, body)
	}
}
