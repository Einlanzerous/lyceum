package store

import (
	"context"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"testing"
)

type rcEnv struct {
	t   *testing.T
	s   *Store
	ctx context.Context
	n   int
}

func newRC(t *testing.T) *rcEnv {
	return &rcEnv{t: t, s: newStore(t), ctx: context.Background()}
}

func (e *rcEnv) book(title, author, state string) Book {
	e.t.Helper()
	e.n++
	b := sampleBook(fmt.Sprintf("rc-hash-%d", e.n))
	b.Title, b.Author, b.ReviewState = title, author, state
	if state == ReviewPending {
		b.ReviewFlags = []string{"possible_duplicate"}
	}
	got, err := e.s.InsertBook(e.ctx, b)
	if err != nil {
		e.t.Fatalf("InsertBook: %v", err)
	}
	return got
}

func (e *rcEnv) wanted(isbn, title, author, work string) Inventory {
	e.t.Helper()
	inv, err := e.s.UpsertInventory(e.ctx, Inventory{ISBN: isbn, Title: title, Author: author, WorkID: work})
	if err != nil {
		e.t.Fatalf("UpsertInventory: %v", err)
	}
	if _, err := e.s.SetInventoryState(e.ctx, isbn, StateWanted); err != nil {
		e.t.Fatalf("SetInventoryState: %v", err)
	}
	return inv
}

func (e *rcEnv) series(isbn, series string, idx float64) {
	e.t.Helper()
	if _, err := e.s.SetInventorySeries(e.ctx, isbn, series, idx); err != nil {
		e.t.Fatalf("SetInventorySeries: %v", err)
	}
}

// own opens the book's own inventory row directly, as ingest does when it
// cannot join an existing entry (LinkBookToInventory would join by title).
func (e *rcEnv) own(isbn, title, author, work string, bookID int64) Inventory {
	e.t.Helper()
	inv := e.wanted(isbn, title, author, work)
	if _, err := e.s.pool.Exec(e.ctx,
		`UPDATE inventory SET book_id = $2, acquisition_state = 'ingested' WHERE id = $1`, inv.ID, bookID); err != nil {
		e.t.Fatalf("own: %v", err)
	}
	return inv
}

// snapshot captures the three tables reconcile may touch.
func (e *rcEnv) snapshot() string {
	e.t.Helper()
	var out []string
	for _, q := range []string{
		`SELECT id::text||'|'||isbn||'|'||COALESCE(title,'')||'|'||COALESCE(work_id,'')||'|'||acquisition_state||'|'||COALESCE(book_id::text,'')||'|'||COALESCE(series,'')||'|'||COALESCE(series_index::text,'') FROM inventory ORDER BY id`,
		`SELECT inventory_id::text||'|'||isbn13 FROM inventory_isbns ORDER BY isbn13`,
		`SELECT id::text||'|'||title||'|'||COALESCE(series,'')||'|'||COALESCE(series_index::text,'')||'|'||review_state FROM books ORDER BY id`,
	} {
		rows, err := e.s.pool.Query(e.ctx, q)
		if err != nil {
			e.t.Fatalf("snapshot: %v", err)
		}
		for rows.Next() {
			var l string
			_ = rows.Scan(&l)
			out = append(out, l)
		}
		rows.Close()
	}
	return strings.Join(out, "\n")
}

func (e *rcEnv) plan() map[int64]ReconcileResult {
	e.t.Helper()
	plan, err := e.s.PlanReconcileWanted(e.ctx)
	if err != nil {
		e.t.Fatalf("PlanReconcileWanted: %v", err)
	}
	m := map[int64]ReconcileResult{}
	for _, r := range plan {
		m[r.Wanted.ID] = r
	}
	return m
}

func (e *rcEnv) applyAll() []ReconcileResult {
	e.t.Helper()
	var out []ReconcileResult
	for _, r := range e.plan() {
		if r.Verdict != VerdictLink {
			continue
		}
		got, err := e.s.ReconcileWantedRow(e.ctx, r.Wanted.ID, r.Book.ID)
		if err != nil {
			e.t.Fatalf("ReconcileWantedRow: %v", err)
		}
		out = append(out, got)
	}
	return out
}

// Criteria 0, 1, 4: the dry run writes nothing and names the deleted rows with
// their ISBNs, work_id and series; apply links; a second run changes nothing.
func TestReconcileDryRunThenApplyFold(t *testing.T) {
	e := newRC(t)
	book := e.book("Age of Ash", "Daniel Abraham", ReviewPublished)
	w := e.wanted("9780316421881", "Age of Ash", "Daniel Abraham", "")
	own := e.own("9780316421874", "Age of Ash", "Daniel Abraham", "/works/OL1W", book.ID)
	e.series(own.ISBN, "The Kithamar", 1)
	if _, err := e.s.pool.Exec(e.ctx, `INSERT INTO inventory_isbns (isbn13, inventory_id) VALUES ('9780316421999', $1)`, own.ID); err != nil {
		t.Fatal(err)
	}
	// A wanted row nothing matches.
	nm := e.wanted("9780000000002", "Unshelved Title", "Nobody", "")

	before := e.snapshot()
	plan := e.plan()
	if after := e.snapshot(); after != before {
		t.Fatalf("dry run changed data:\n%s\n--- vs ---\n%s", before, after)
	}
	r := plan[w.ID]
	if r.Verdict != VerdictLink || r.Reason == "" || r.Book == nil || r.Book.ID != book.ID {
		t.Fatalf("plan for wanted = %+v, want link to book %d with a reason", r, book.ID)
	}
	if len(r.Fold) != 1 || r.Fold[0].ID != own.ID || r.Fold[0].WorkID != "/works/OL1W" ||
		r.Fold[0].Series != "The Kithamar" || r.Fold[0].SeriesIndex != 1 ||
		!reflect.DeepEqual(r.Fold[0].ISBNs, []string{"9780316421874", "9780316421999"}) {
		t.Fatalf("fold = %+v, want own row with isbns, work_id and series named", r.Fold)
	}
	if got := plan[nm.ID]; got.Verdict != VerdictNoMatch || got.Reason == "" {
		t.Fatalf("unmatched = %+v, want no match with a reason", got)
	}

	applied := e.applyAll()
	if len(applied) != 1 || !applied[0].Applied {
		t.Fatalf("applied = %+v", applied)
	}
	inv, err := e.s.GetInventoryByISBN(e.ctx, w.ISBN)
	if err != nil {
		t.Fatal(err)
	}
	if inv.State != StateIngested || inv.BookID == nil || *inv.BookID != book.ID {
		t.Fatalf("wanted row = %+v, want ingested with book", inv)
	}
	// Criterion 4: ISBNs kept, work_id and series carried, series applied to the book.
	if inv.WorkID != "/works/OL1W" || inv.Series != "The Kithamar" || inv.SeriesIndex != 1 {
		t.Fatalf("carried = %q %q %v", inv.WorkID, inv.Series, inv.SeriesIndex)
	}
	for _, code := range []string{"9780316421874", "9780316421999"} {
		got, err := e.s.GetInventoryByAnyISBN(e.ctx, code)
		if err != nil || got.ID != w.ID {
			t.Fatalf("isbn %s -> %+v err=%v, want the wanted row", code, got, err)
		}
	}
	if _, err := e.s.GetInventoryByISBN(e.ctx, own.ISBN); !errors.Is(err, ErrNotFound) {
		t.Fatalf("own row still present: %v", err)
	}
	b, err := e.s.GetBook(e.ctx, book.ID)
	if err != nil || b.Series != "The Kithamar" || b.SeriesIndex != 1 {
		t.Fatalf("book series = %+v err=%v", b, err)
	}

	// A second run changes nothing.
	settled := e.snapshot()
	if again := e.applyAll(); len(again) != 0 {
		t.Fatalf("second run linked %+v", again)
	}
	if e.snapshot() != settled {
		t.Fatal("second run changed data")
	}
}

func TestReconcileLinksWhenBookHasNoOwnRow(t *testing.T) {
	e := newRC(t)
	book := e.book("Persepolis Rising", "James S. A. Corey", ReviewPublished)
	w := e.wanted("9780316332835", "Persepolis Rising", "James S.A. Corey", "")
	if got := e.applyAll(); len(got) != 1 || len(got[0].Fold) != 0 {
		t.Fatalf("applied = %+v", got)
	}
	inv, _ := e.s.GetInventoryByISBN(e.ctx, w.ISBN)
	if inv.State != StateIngested || *inv.BookID != book.ID {
		t.Fatalf("inv = %+v", inv)
	}
}

// Criterion 2: held books, several books, and several wanted rows are never linked.
func TestReconcileNeverLinksHeldAmbiguousOrContested(t *testing.T) {
	e := newRC(t)
	e.book("Held Title", "Held Author", ReviewPending)
	h := e.wanted("9780000000011", "Held Title", "Held Author", "")

	e.book("Twice", "Dup Author", ReviewPublished)
	e.book("Twice", "Dup Author", ReviewPublished)
	m := e.wanted("9780000000028", "Twice", "Dup Author", "")

	e.book("One Book", "Solo", ReviewPublished)
	c1 := e.wanted("9780000000035", "One Book", "Solo", "")
	c2 := e.wanted("9780000000042", "One Book", "Solo", "")

	before := e.snapshot()
	plan := e.plan()
	if plan[h.ID].Verdict != VerdictNoMatch || !strings.Contains(plan[h.ID].Reason, "held") {
		t.Fatalf("held = %+v", plan[h.ID])
	}
	if plan[m.ID].Verdict != VerdictAmbiguous {
		t.Fatalf("two books = %+v", plan[m.ID])
	}
	for _, id := range []int64{c1.ID, c2.ID} {
		if plan[id].Verdict != VerdictAmbiguous {
			t.Fatalf("contested row %d = %+v", id, plan[id])
		}
	}
	if got := e.applyAll(); len(got) != 0 {
		t.Fatalf("applied %+v", got)
	}
	if e.snapshot() != before {
		t.Fatal("apply changed data for never-link cases")
	}
	// Even asked directly, the store refuses to link a contested pair.
	r, err := e.s.ReconcileWantedRow(e.ctx, c1.ID, mustBookID(t, e, "One Book"))
	if err != nil || r.Verdict != VerdictAmbiguous || r.Applied {
		t.Fatalf("direct contested = %+v err=%v", r, err)
	}
	if e.snapshot() != before {
		t.Fatal("direct call changed data")
	}
	// A held book is refused as stale, not linked.
	var heldID int64
	_ = e.s.pool.QueryRow(e.ctx, `SELECT id FROM books WHERE title='Held Title'`).Scan(&heldID)
	if _, err := e.s.ReconcileWantedRow(e.ctx, h.ID, heldID); !errors.Is(err, ErrReconcileStale) {
		t.Fatalf("held direct = %v, want ErrReconcileStale", err)
	}
}

func mustBookID(t *testing.T, e *rcEnv, title string) int64 {
	t.Helper()
	var id int64
	if err := e.s.pool.QueryRow(e.ctx, `SELECT id FROM books WHERE title=$1 ORDER BY id LIMIT 1`, title).Scan(&id); err != nil {
		t.Fatal(err)
	}
	return id
}

// Criterion 3, shaped like rows 57/17: the book's own row is a different
// title (a boxed set), so nothing is written and the verdict names both rows.
func TestReconcileBlocksOnDifferentOwnTitle(t *testing.T) {
	e := newRC(t)
	book := e.book("Before They Are Hanged", "Joe Abercrombie", ReviewPublished)
	w := e.wanted("9780316387316", "Before They Are Hanged", "Joe Abercrombie", "")
	own := e.own("9780575099883", "The First Law Trilogy Boxed Set", "Joe Abercrombie", "", book.ID)

	before := e.snapshot()
	r := e.plan()[w.ID]
	if r.Verdict != VerdictBlocked || r.Conflict == nil || r.Conflict.ID != own.ID || len(r.Fold) != 0 {
		t.Fatalf("plan = %+v, want blocked on own row", r)
	}
	for _, want := range []string{fmt.Sprint(w.ID), fmt.Sprint(own.ID), "Boxed Set"} {
		if !strings.Contains(r.Reason, want) {
			t.Fatalf("reason %q lacks %q", r.Reason, want)
		}
	}
	got, err := e.s.ReconcileWantedRow(e.ctx, w.ID, book.ID)
	if err != nil || got.Verdict != VerdictBlocked || got.Applied {
		t.Fatalf("apply = %+v err=%v", got, err)
	}
	if e.snapshot() != before {
		t.Fatal("blocked fold wrote or deleted something")
	}
}

// Criterion 3, shaped like rows 105/103: the book's own row is another title
// by the same author (Half-Blood Prince joined through a bad ISBN), with a
// different work_id.
func TestReconcileBlocksOnWrongBookAndDifferentWorkID(t *testing.T) {
	e := newRC(t)
	book := e.book("Harry Potter and the Goblet of Fire", "J. K. Rowling", ReviewPublished)
	w := e.wanted("9780747546245", "Harry Potter and the Goblet of Fire", "J. K. Rowling", "/works/OL82537W")
	own := e.own("9781781100110", "Harry Potter and the Half-Blood Prince", "J. K. Rowling", "/works/OL82565W", book.ID)

	before := e.snapshot()
	r := e.plan()[w.ID]
	if r.Verdict != VerdictBlocked || r.Conflict == nil || r.Conflict.ID != own.ID ||
		!strings.Contains(r.Reason, "Half-Blood") || !strings.Contains(r.Reason, "work_id") {
		t.Fatalf("plan = %+v", r)
	}
	if got, err := e.s.ReconcileWantedRow(e.ctx, w.ID, book.ID); err != nil || got.Applied {
		t.Fatalf("apply = %+v err=%v", got, err)
	}
	if e.snapshot() != before {
		t.Fatal("blocked fold wrote or deleted something")
	}

	// Same title and author but a different non-empty work_id also blocks.
	e2 := newRC(t)
	b2 := e2.book("Same Name", "Same Author", ReviewPublished)
	w2 := e2.wanted("9780000000059", "Same Name", "Same Author", "/works/A")
	e2.own("9780000000066", "Same Name", "Same Author", "/works/B", b2.ID)
	if r := e2.plan()[w2.ID]; r.Verdict != VerdictBlocked || !strings.Contains(r.Reason, "work_id") {
		t.Fatalf("work_id plan = %+v", r)
	}
}

// One own row that agrees and one that does not blocks the whole fold: the
// agreeing row is not deleted either.
func TestReconcileBlockedFoldDeletesNothing(t *testing.T) {
	e := newRC(t)
	book := e.book("Title A", "Author A", ReviewPublished)
	w := e.wanted("9780000000073", "Title A", "Author A", "")
	good := e.own("9780000000080", "Title A", "Author A", "", book.ID)
	e.own("9780000000097", "Title B", "Author A", "", book.ID)
	before := e.snapshot()
	r, err := e.s.ReconcileWantedRow(e.ctx, w.ID, book.ID)
	if err != nil || r.Verdict != VerdictBlocked {
		t.Fatalf("r=%+v err=%v", r, err)
	}
	if e.snapshot() != before {
		t.Fatalf("something changed; good row %d must survive", good.ID)
	}
}

// Criterion 4: a series intent that differs from the target's is reported, in
// the dry run and on apply, and the target's wins; intent is applied to a
// series-less book only.
func TestReconcileReportsSeriesIntentNotKept(t *testing.T) {
	e := newRC(t)
	book := e.book("Leviathan Falls", "James S. A. Corey", ReviewPublished)
	w := e.wanted("9780316332910", "Leviathan Falls", "James S. A. Corey", "")
	e.series(w.ISBN, "The Expanse", 9)
	own := e.own("9780316332927", "Leviathan Falls", "James S. A. Corey", "", book.ID)
	e.series(own.ISBN, "Expanse Saga", 3)

	dry := e.plan()[w.ID]
	if dry.Verdict != VerdictLink || len(dry.SeriesNotes) != 1 || !strings.Contains(dry.SeriesNotes[0], "Expanse Saga") {
		t.Fatalf("dry = %+v", dry)
	}
	got, err := e.s.ReconcileWantedRow(e.ctx, w.ID, book.ID)
	if err != nil || !got.Applied || len(got.SeriesNotes) != 1 {
		t.Fatalf("apply = %+v err=%v", got, err)
	}
	inv, _ := e.s.GetInventoryByISBN(e.ctx, w.ISBN)
	if inv.Series != "The Expanse" || inv.SeriesIndex != 9 {
		t.Fatalf("target series = %q %v, want its own kept", inv.Series, inv.SeriesIndex)
	}
	if b, _ := e.s.GetBook(e.ctx, book.ID); b.Series != "The Expanse" || b.SeriesIndex != 9 {
		t.Fatalf("book series = %+v", b)
	}
}

func TestReconcileDoesNotOverrideBookSeries(t *testing.T) {
	e := newRC(t)
	b := e.book("Hero of Ages", "Brandon Sanderson", ReviewPublished)
	if _, err := e.s.UpdateBookSeries(e.ctx, b.ID, "Mistborn", 3); err != nil {
		t.Fatal(err)
	}
	w := e.wanted("9780765316882", "The Hero of Ages", "Brandon Sanderson", "")
	e.series(w.ISBN, "Mistborn Era One", 3)
	r := e.plan()[w.ID]
	if r.Verdict != VerdictLink || len(r.SeriesNotes) != 1 || !strings.Contains(r.SeriesNotes[0], "not applied") {
		t.Fatalf("plan = %+v", r)
	}
	e.applyAll()
	if got, _ := e.s.GetBook(e.ctx, b.ID); got.Series != "Mistborn" {
		t.Fatalf("book series = %q, want unchanged", got.Series)
	}
}

// Criterion 5: a row that becomes owned by the book after planning is not in
// the checked set, and one that changed under the plan is refused.
func TestReconcileWantedRowRechecksUnderLock(t *testing.T) {
	e := newRC(t)
	book := e.book("Locked Title", "Locked Author", ReviewPublished)
	w := e.wanted("9780000000101", "Locked Title", "Locked Author", "")
	plan := e.plan()[w.ID]
	if plan.Verdict != VerdictLink {
		t.Fatalf("plan = %+v", plan)
	}
	// After planning, an intruder row arrives owning the book with a
	// different title. Apply must see it (it reads the rows under lock) and
	// block rather than fold only what the plan saw.
	e.own("9780000000118", "Something Else", "Locked Author", "", book.ID)
	got, err := e.s.ReconcileWantedRow(e.ctx, w.ID, book.ID)
	if err != nil || got.Verdict != VerdictBlocked || got.Applied {
		t.Fatalf("got = %+v err=%v", got, err)
	}
	// And a wanted row that was fulfilled meanwhile is stale.
	if _, err := e.s.pool.Exec(e.ctx, `DELETE FROM inventory WHERE title='Something Else'`); err != nil {
		t.Fatal(err)
	}
	if _, err := e.s.ReconcileWantedRow(e.ctx, w.ID, book.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := e.s.ReconcileWantedRow(e.ctx, w.ID, book.ID); !errors.Is(err, ErrReconcileStale) {
		t.Fatalf("second apply = %v, want ErrReconcileStale", err)
	}
}

// The locks are real: a concurrent writer that adds an own row to the book
// waits for the reconcile transaction, so it cannot slip a row in between the
// check and the delete.
func TestReconcileTxHoldsRowLocks(t *testing.T) {
	e := newRC(t)
	book := e.book("Lock Probe", "Prober", ReviewPublished)
	w := e.wanted("9780000000125", "Lock Probe", "Prober", "")
	own := e.own("9780000000132", "Lock Probe", "Prober", "", book.ID)

	tx, err := e.s.pool.Begin(e.ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(e.ctx) }()
	if _, err := reconcileTx(e.ctx, tx, w.ID, book.ID, true); err != nil {
		t.Fatal(err)
	}
	for _, id := range []int64{w.ID, own.ID} {
		var got int64
		err := e.s.pool.QueryRow(e.ctx, `SELECT id FROM inventory WHERE id=$1 FOR UPDATE NOWAIT`, id).Scan(&got)
		if err == nil || !strings.Contains(err.Error(), "could not obtain lock") {
			// own is deleted inside the tx; its row is invisible-but-locked or gone.
			if id == own.ID && err != nil {
				continue
			}
			t.Fatalf("row %d: err=%v, want it locked by the reconcile tx", id, err)
		}
	}
	var got int64
	err = e.s.pool.QueryRow(e.ctx, `SELECT id FROM books WHERE id=$1 FOR UPDATE NOWAIT`, book.ID).Scan(&got)
	if err == nil || !strings.Contains(err.Error(), "could not obtain lock") {
		t.Fatalf("book row err=%v, want locked", err)
	}
}

// A second published twin that appears after planning makes the join ambiguous
// even when the store is asked directly.
func TestReconcileWantedRowRechecksBookTwins(t *testing.T) {
	e := newRC(t)
	book := e.book("Twin Title", "Twin Author", ReviewPublished)
	w := e.wanted("9780000000149", "Twin Title", "Twin Author", "")
	if e.plan()[w.ID].Verdict != VerdictLink {
		t.Fatal("setup: want link")
	}
	e.book("Twin Title", "Twin Author", ReviewPublished)
	before := e.snapshot()
	got, err := e.s.ReconcileWantedRow(e.ctx, w.ID, book.ID)
	if err != nil || got.Verdict != VerdictAmbiguous || got.Applied {
		t.Fatalf("got = %+v err=%v", got, err)
	}
	if e.snapshot() != before {
		t.Fatal("changed data")
	}
}
