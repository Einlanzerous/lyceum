package main

import (
	"bytes"
	"strings"
	"testing"

	"github.com/magos/lyceum/internal/store"
)

func TestPrintReconcileNamesEveryRowItWouldDelete(t *testing.T) {
	plan := []store.ReconcileResult{
		{
			Wanted: store.ReconcileRow{ID: 46, Title: "Age of Ash", Author: "Daniel Abraham"}, Verdict: store.VerdictLink,
			Reason: "book 27 matches",
			Fold: []store.ReconcileRow{{ID: 50, ISBNs: []string{"9780316421874", "9780316421999"}, WorkID: "/works/OL1W",
				Series: "The Kithamar", SeriesIndex: 1, Title: "Age of Ash", Author: "Daniel Abraham"}},
			SeriesNotes: []string{"row 50's series intent is not kept"},
		},
		{Wanted: store.ReconcileRow{ID: 17}, Verdict: store.VerdictBlocked, Reason: "book 36's own row 57 conflicts"},
		{Wanted: store.ReconcileRow{ID: 70}, Verdict: store.VerdictAmbiguous, Reason: "two books"},
		{Wanted: store.ReconcileRow{ID: 15}, Verdict: store.VerdictNoMatch, Reason: "none"},
	}
	var dry bytes.Buffer
	printReconcile(&dry, plan, false)
	for _, want := range []string{"would delete row 50", "9780316421874,9780316421999", "work_id=/works/OL1W",
		`series="The Kithamar"#1`, "is not kept", "LINK", "BLOCKED", "AMBIGUOUS", "NO MATCH",
		"1 link, 1 blocked, 1 ambiguous, 1 no match", "Dry run: nothing was changed"} {
		if !strings.Contains(dry.String(), want) {
			t.Errorf("dry run output lacks %q:\n%s", want, dry.String())
		}
	}
}
