package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"os"
	"strings"
	"time"

	"github.com/magos/lyceum/internal/store"
)

// runReconcileWanted joins `wanted` inventory rows to books already on the
// shelf (LYCM-160).
//
//	lyceum reconcile-wanted            # dry run: verdicts only, writes nothing
//	lyceum reconcile-wanted --apply    # perform the links
//
// A title wanted twice over (a scan, then a Bindery grab that landed under
// another ISBN) leaves a wanted row beside a book whose own inventory row was
// opened at ingest. This links the two when exactly one published book has the
// same normalised title and author and no other wanted row claims it, folding
// the book's own rows into the wanted one. That deletes rows, so the dry run
// names each one with its ISBNs, work_id and series. When the own row looks
// like a different book, or carries a different work_id, nothing is written for
// that row and the verdict says why.
//
// Config (DB, data dir) comes from the same env as the server.
func runReconcileWanted(args []string) {
	fs := flag.NewFlagSet("reconcile-wanted", flag.ExitOnError)
	apply := fs.Bool("apply", false, "perform the links (default: dry run, nothing is written)")
	_ = fs.Parse(args)
	if fs.NArg() > 0 {
		log.Fatalf("reconcile-wanted: unexpected argument %q", fs.Arg(0))
	}

	cfg := loadBackfillConfig()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()

	pool, err := store.Connect(ctx, cfg.databaseURL)
	if err != nil {
		log.Fatalf("reconcile-wanted: connect: %v", err)
	}
	defer pool.Close()

	if err := reconcileWanted(ctx, store.New(pool, cfg.dataDir), *apply, os.Stdout); err != nil {
		log.Fatalf("reconcile-wanted: %v", err)
	}
}

// reconcileWanted plans, prints and (with apply) performs the links.
func reconcileWanted(ctx context.Context, s *store.Store, apply bool, w io.Writer) error {
	plan, err := s.PlanReconcileWanted(ctx)
	if err != nil {
		return fmt.Errorf("plan: %w", err)
	}
	if apply {
		for i, r := range plan {
			if r.Verdict != store.VerdictLink {
				continue
			}
			// The store re-checks everything under row locks; the plan only
			// says which pair to try.
			got, err := s.ReconcileWantedRow(ctx, r.Wanted.ID, r.Book.ID)
			switch {
			case errors.Is(err, store.ErrReconcileStale):
				plan[i].Verdict = store.VerdictBlocked
				plan[i].Reason = "row or book changed since planning; not linked"
				plan[i].Fold = nil
			case err != nil:
				return fmt.Errorf("row %d: %w", r.Wanted.ID, err)
			default:
				plan[i] = got
			}
		}
	}
	printReconcile(w, plan, apply)
	return nil
}

func printReconcile(w io.Writer, plan []store.ReconcileResult, apply bool) {
	counts := map[string]int{}
	applied := 0
	for _, r := range plan {
		counts[r.Verdict]++
		if r.Applied {
			applied++
		}
		fmt.Fprintf(w, "row %d  %-9s  %s — %s: %s\n", r.Wanted.ID, strings.ToUpper(r.Verdict),
			r.Wanted.Title, r.Wanted.Author, r.Reason)
		verb := "would delete"
		if r.Applied {
			verb = "deleted"
		}
		for _, f := range r.Fold {
			fmt.Fprintf(w, "    %s row %d: isbns=%s work_id=%s series=%s title=%q author=%q\n",
				verb, f.ID, dashIfEmpty(strings.Join(f.ISBNs, ",")), dashIfEmpty(f.WorkID), seriesText(f), f.Title, f.Author)
		}
		for _, n := range r.SeriesNotes {
			fmt.Fprintf(w, "    series: %s\n", n)
		}
	}
	fmt.Fprintf(w, "\n%d wanted row(s): %d link, %d blocked, %d ambiguous, %d no match.\n",
		len(plan), counts[store.VerdictLink], counts[store.VerdictBlocked],
		counts[store.VerdictAmbiguous], counts[store.VerdictNoMatch])
	if apply {
		fmt.Fprintf(w, "Applied %d link(s).\n", applied)
	} else {
		fmt.Fprintln(w, "Dry run: nothing was changed. Re-run with --apply to perform the links.")
	}
}

func dashIfEmpty(s string) string {
	if s == "" {
		return "-"
	}
	return s
}

func seriesText(r store.ReconcileRow) string {
	if r.Series == "" {
		return "-"
	}
	return fmt.Sprintf("%q#%v", r.Series, r.SeriesIndex)
}
