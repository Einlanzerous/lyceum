package api

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
)

// epubWithBlurb builds a minimal EPUB whose OPF carries extraMeta (a
// dc:description, a dc:date), for the description/year round trip (LYCM-148).
func epubWithBlurb(t *testing.T, title, identifier, extraMeta string) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	write := func(name, contents string) {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatalf("zip create %s: %v", name, err)
		}
		if _, err := w.Write([]byte(contents)); err != nil {
			t.Fatalf("zip write %s: %v", name, err)
		}
	}
	write("mimetype", "application/epub+zip")
	write("META-INF/container.xml", `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`)
	write("OEBPS/content.opf", `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>`+title+`</dc:title>
    <dc:creator>Susanna Clarke</dc:creator>
    <dc:language>en</dc:language>
    <dc:identifier id="bookid">`+identifier+`</dc:identifier>
    `+extraMeta+`
  </metadata>
  <manifest><item id="c1" href="chapter1.xhtml" media-type="application/xhtml+xml"/></manifest>
  <spine><itemref idref="c1"/></spine>
</package>`)
	write("OEBPS/chapter1.xhtml", `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><body><p>text</p></body></html>`)
	if err := zw.Close(); err != nil {
		t.Fatalf("zip close: %v", err)
	}
	return buf.Bytes()
}

func TestLibraryCarriesDescriptionAndYear(t *testing.T) {
	s := testStore(t)
	srv := newServer(t, s)

	withHTML := uploadEPUB(t, srv, epubWithBlurb(t, "Piranesi", "urn:uuid:blurb-1",
		`<dc:description>&lt;p&gt;A man lives alone in a house of &lt;i&gt;endless&lt;/i&gt; halls &amp;amp; tides.&lt;/p&gt;</dc:description>
		 <dc:date>2020-09-15T00:00:00Z</dc:date>`))
	bare := uploadEPUB(t, srv, epubWithBlurb(t, "Bare Book", "urn:uuid:blurb-2", ``))

	got := libraryBookByID(t, srv, withHTML.ID)
	if want := "A man lives alone in a house of endless halls & tides."; got.Description != want {
		t.Errorf("description = %q, want %q", got.Description, want)
	}
	if got.PublishedYear != 2020 {
		t.Errorf("published_year = %d, want 2020", got.PublishedYear)
	}
	if strings.ContainsAny(got.Description, "<>") {
		t.Errorf("description still holds markup: %q", got.Description)
	}

	// A book with neither value omits both keys: no placeholder for the client
	// to render.
	resp, err := http.Get(srv.URL + "/library")
	if err != nil {
		t.Fatalf("GET /library: %v", err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(resp.Body)
	var rows []map[string]any
	if err := json.Unmarshal(raw, &rows); err != nil {
		t.Fatalf("decode: %v", err)
	}
	for _, row := range rows {
		if int64(row["id"].(float64)) != bare.ID {
			continue
		}
		if _, ok := row["description"]; ok {
			t.Errorf("bare book has a description key: %v", row["description"])
		}
		if _, ok := row["published_year"]; ok {
			t.Errorf("bare book has a published_year key: %v", row["published_year"])
		}
		return
	}
	t.Fatalf("bare book %d missing from library", bare.ID)
}
