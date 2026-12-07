package api

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/magos/lyceum/internal/ingestqc"
	"github.com/magos/lyceum/internal/store"
)

// writeWatched lays one EPUB out as <root>/<author>/<title folder>/<file>, the
// way the acquisition pipeline files a download.
func writeWatched(t *testing.T, root, author, titleDir string, data []byte) {
	t.Helper()
	dir := filepath.Join(root, author, titleDir)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	writeFile(t, filepath.Join(dir, "book.epub"), data)
}

func booksByTitle(t *testing.T, s *store.Store) map[string]store.Book {
	t.Helper()
	ctx := context.Background()
	published, err := s.ListBooks(ctx)
	if err != nil {
		t.Fatalf("ListBooks: %v", err)
	}
	pending, err := s.ListPendingBooks(ctx)
	if err != nil {
		t.Fatalf("ListPendingBooks: %v", err)
	}
	out := map[string]store.Book{}
	for _, b := range append(published, pending...) {
		out[b.Title] = b
	}
	return out
}

// The LYCM-161 fixture: the Dragon's Path metadata filed under Leviathan Wakes.
// Folder ingest holds it for review with path_mismatch when ingest QC is on, and
// publishes the genuine files either side of it.
func TestWatcherHoldsPathMismatch(t *testing.T) {
	s := testStore(t)
	a := dedupAPI(t, s)
	dir := t.TempDir()

	writeWatched(t, dir, "James S. A. Corey", "Leviathan Wakes ()",
		dedupEPUB(t, "The Dragon's Path", "Daniel Abraham", "", 0, "aaaa", "urn:isbn:9780316080934"))
	// Only the title disagrees: not held.
	writeWatched(t, dir, "James S. A. Corey", "Caliban's War (2012)",
		dedupEPUB(t, "Abaddon's Gate", "James S. A. Corey", "", 0, "bbbb", "urn:isbn:9780316129060"))
	// Both agree.
	writeWatched(t, dir, "Homer", "The Odyssey",
		dedupEPUB(t, "The Odyssey", "Homer", "", 0, "cccc", realISBN))

	NewWatcher(a, dir, 0).scanOnce(context.Background())

	got := booksByTitle(t, s)
	held, ok := got["The Dragon's Path"]
	if !ok {
		t.Fatalf("Dragon's Path not ingested: %v", got)
	}
	if held.ReviewState != store.ReviewPending || !slices.Contains(held.ReviewFlags, ingestqc.FlagPathMismatch) {
		t.Errorf("Dragon's Path state=%q flags=%v, want pending with path_mismatch", held.ReviewState, held.ReviewFlags)
	}
	for _, title := range []string{"Abaddon's Gate", "The Odyssey"} {
		b := got[title]
		if slices.Contains(b.ReviewFlags, ingestqc.FlagPathMismatch) {
			t.Errorf("%s flagged path_mismatch: %v", title, b.ReviewFlags)
		}
	}
	if got["The Odyssey"].ReviewState != store.ReviewPublished {
		t.Errorf("The Odyssey state=%q flags=%v, want published", got["The Odyssey"].ReviewState, got["The Odyssey"].ReviewFlags)
	}
}

// With ingest QC off the same file publishes: path_mismatch follows
// LYCEUM_INGEST_QC like every other hold.
func TestWatcherPathMismatchFollowsIngestQC(t *testing.T) {
	s := testStore(t)
	a := New(s, "", WithIngestQC(false))
	dir := t.TempDir()
	writeWatched(t, dir, "James S. A. Corey", "Leviathan Wakes ()",
		dedupEPUB(t, "The Dragon's Path", "Daniel Abraham", "", 0, "aaaa", "urn:isbn:9780316080934"))

	NewWatcher(a, dir, 0).scanOnce(context.Background())

	b := booksByTitle(t, s)["The Dragon's Path"]
	if b.ReviewState != store.ReviewPublished || len(b.ReviewFlags) != 0 {
		t.Errorf("state=%q flags=%v, want published with no flags", b.ReviewState, b.ReviewFlags)
	}
}

// An upload carries no source path, so it is never compared with folders.
func TestUploadIsNeverPathMismatch(t *testing.T) {
	s := testStore(t)
	a := dedupAPI(t, s)
	b, _, err := a.ingestEPUB(context.Background(),
		dedupEPUB(t, "The Dragon's Path", "Daniel Abraham", "", 0, "aaaa", "urn:isbn:9780316080934"),
		"Leviathan Wakes.epub", "")
	if err != nil {
		t.Fatalf("ingest: %v", err)
	}
	if slices.Contains(b.ReviewFlags, ingestqc.FlagPathMismatch) {
		t.Errorf("upload flags = %v", b.ReviewFlags)
	}
}
