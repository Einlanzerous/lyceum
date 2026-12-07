package main

import (
	"archive/zip"
	"bytes"
	"context"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/magos/lyceum/internal/store"
)

func blurbEPUB(t *testing.T, extra string) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	write := func(name, contents string) {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write([]byte(contents)); err != nil {
			t.Fatal(err)
		}
	}
	write("META-INF/container.xml", `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`)
	write("content.opf", `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="b">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>T</dc:title><dc:creator>A</dc:creator><dc:identifier id="b">urn:uuid:x</dc:identifier>`+extra+`
  </metadata>
  <manifest/><spine/>
</package>`)
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestBackfillMetadata(t *testing.T) {
	st, _ := testServiceTokenStore(t)
	ctx := context.Background()
	if _, err := st.Pool().Exec(ctx, `TRUNCATE books RESTART IDENTITY CASCADE`); err != nil {
		t.Fatal(err)
	}

	add := func(name string, epubData []byte) store.Book {
		t.Helper()
		p := filepath.Join(t.TempDir(), name+".epub")
		if err := os.WriteFile(p, epubData, 0o644); err != nil {
			t.Fatal(err)
		}
		b, err := st.InsertBook(ctx, store.Book{Title: name, FilePath: p, FileHash: "hash-" + name})
		if err != nil {
			t.Fatal(err)
		}
		return b
	}
	with := add("with", blurbEPUB(t, `<dc:description>&lt;p&gt;A blurb.&lt;/p&gt;</dc:description><dc:date>2020-09-15</dc:date>`))
	without := add("without", blurbEPUB(t, ``))
	broken := add("broken", []byte("not a zip"))

	// Dry run writes nothing.
	res, err := backfillMetadata(ctx, st, false, true, io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	if res.updated != 1 || res.skipped != 1 || res.failed != 1 {
		t.Fatalf("dry run = %+v, want 1 updated, 1 skipped, 1 failed", res)
	}
	if b, _ := st.GetBook(ctx, with.ID); b.Description != "" || b.PublishedYear != 0 {
		t.Fatalf("dry run wrote: %+v", b)
	}

	var log bytes.Buffer
	res, err = backfillMetadata(ctx, st, false, false, &log)
	if err != nil {
		t.Fatal(err)
	}
	if res.updated != 1 {
		t.Fatalf("run = %+v, want 1 updated", res)
	}
	if !strings.Contains(log.String(), "broken") {
		t.Errorf("a book that fails to parse should be reported, log = %q", log.String())
	}
	got, _ := st.GetBook(ctx, with.ID)
	if got.Description != "A blurb." || got.PublishedYear != 2020 {
		t.Fatalf("with = %q / %d, want \"A blurb.\" / 2020", got.Description, got.PublishedYear)
	}
	if b, _ := st.GetBook(ctx, without.ID); b.Description != "" || b.PublishedYear != 0 {
		t.Fatalf("without: %+v", b)
	}
	_ = broken

	// Repeatable: nothing left to fill, and the filled book is not re-read.
	res, err = backfillMetadata(ctx, st, false, false, io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	if res.updated != 0 {
		t.Fatalf("second run updated %d, want 0", res.updated)
	}

	// --all re-reads a filled book and picks up an EPUB changed on disk.
	if err := os.WriteFile(with.FilePath, blurbEPUB(t, `<dc:date>1999</dc:date>`), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := backfillMetadata(ctx, st, true, false, io.Discard); err != nil {
		t.Fatal(err)
	}
	got, _ = st.GetBook(ctx, with.ID)
	if got.Description != "" || got.PublishedYear != 1999 {
		t.Fatalf("--all = %q / %d, want \"\" / 1999", got.Description, got.PublishedYear)
	}
}
