package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"log"
	"os"
	"time"

	"github.com/magos/lyceum/internal/epub"
	"github.com/magos/lyceum/internal/store"
)

// runBackfillMetadata fills in the description and publication year (LYCM-148)
// of books ingested before those columns existed, by re-reading each book's
// stored EPUB:
//
//	lyceum backfill-metadata             # only books with neither stored yet
//	lyceum backfill-metadata --all       # every book, overwriting what is stored
//	lyceum backfill-metadata --dry-run   # report without writing
//
// Repeatable: a book whose EPUB declares neither stays untouched on every run
// and costs one file read. Config (DB, data dir) comes from the server's env.
func runBackfillMetadata(args []string) {
	fs := flag.NewFlagSet("backfill-metadata", flag.ExitOnError)
	dryRun := fs.Bool("dry-run", false, "report what would change without writing")
	all := fs.Bool("all", false, "re-read every book, overwriting a stored description or year")
	_ = fs.Parse(args)

	cfg := loadBackfillConfig()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	defer cancel()

	pool, err := store.Connect(ctx, cfg.databaseURL)
	if err != nil {
		log.Fatalf("backfill-metadata: connect database: %v", err)
	}
	defer pool.Close()

	res, err := backfillMetadata(ctx, store.New(pool, cfg.dataDir), *all, *dryRun, os.Stdout)
	if err != nil {
		log.Fatalf("backfill-metadata: %v", err)
	}
	log.Printf("backfill-metadata: %d updated, %d skipped, %d failed (dry-run=%v)",
		res.updated, res.skipped, res.failed, *dryRun)
}

type backfillResult struct{ updated, skipped, failed int }

// backfillMetadata is the testable core of runBackfillMetadata. It walks the
// shelf and the review queue alike: a held book needs its description for when
// it is approved.
func backfillMetadata(ctx context.Context, st *store.Store, all, dryRun bool, out io.Writer) (backfillResult, error) {
	published, err := st.ListBooks(ctx)
	if err != nil {
		return backfillResult{}, fmt.Errorf("list books: %w", err)
	}
	pending, err := st.ListPendingBooks(ctx)
	if err != nil {
		return backfillResult{}, fmt.Errorf("list pending books: %w", err)
	}

	var res backfillResult
	for _, b := range append(published, pending...) {
		if !all && (b.Description != "" || b.PublishedYear != 0) {
			res.skipped++
			continue
		}
		md, err := epub.ParseFile(b.FilePath)
		if err != nil {
			fmt.Fprintf(out, "book %d (%q): parse epub: %v\n", b.ID, b.Title, err)
			res.failed++
			continue
		}
		if md.Description == b.Description && md.PublishedYear == b.PublishedYear {
			res.skipped++
			continue
		}
		if dryRun {
			fmt.Fprintf(out, "book %d (%q): would set year=%d, %d-char description\n",
				b.ID, b.Title, md.PublishedYear, len([]rune(md.Description)))
			res.updated++
			continue
		}
		if _, err := st.UpdateBookDescription(ctx, b.ID, md.Description, md.PublishedYear); err != nil {
			fmt.Fprintf(out, "book %d (%q): update: %v\n", b.ID, b.Title, err)
			res.failed++
			continue
		}
		res.updated++
	}
	return res, nil
}
