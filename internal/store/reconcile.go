package store

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/magos/lyceum/internal/dedup"
)

// Verdicts of a reconcile pass over one wanted inventory row (LYCM-160).
const (
	VerdictLink      = "link"
	VerdictNoMatch   = "no match"
	VerdictAmbiguous = "ambiguous"
	VerdictBlocked   = "blocked"
)

// ReconcileRow is an inventory row as reconcile reports it: enough to recreate
// the row by hand if a fold deletes it.
type ReconcileRow struct {
	ID          int64
	ISBN        string   // primary ISBN
	ISBNs       []string // every ISBN the row knows, sorted
	Title       string
	Author      string
	WorkID      string
	State       string
	Series      string
	SeriesIndex float64
}

// ReconcileBook names a book a wanted row matched.
type ReconcileBook struct {
	ID          int64
	Title       string
	Author      string
	Series      string
	SeriesIndex float64
}

// ReconcileResult is the verdict for one wanted row. For a link it lists the
// rows the fold deletes (Fold) and any series intent the fold does not keep
// (SeriesNotes); for a block, Conflict names the book's own row that differs.
type ReconcileResult struct {
	Wanted      ReconcileRow
	Verdict     string
	Reason      string
	Book        *ReconcileBook
	Fold        []ReconcileRow
	Conflict    *ReconcileRow
	SeriesNotes []string
	Applied     bool
}

// ErrReconcileStale is returned by ReconcileWantedRow when, under the locks,
// the wanted row or the book is no longer what the plan saw.
var ErrReconcileStale = errors.New("store: reconcile: row or book changed since it was planned")

type reconcileBookRow struct {
	ReconcileBook
	State string
}

// PlanReconcileWanted computes a verdict for every `wanted` inventory row that
// has no book. It writes nothing. A row with exactly one matching published
// book (same dedup-normalised title and author) that no other wanted row also
// matches gets the verdict the store would reach for that fold: `link`, or
// `blocked` when the book's own rows disagree with the wanted row. Matching is
// exact; there is no fuzzy fallback.
func (s *Store) PlanReconcileWanted(ctx context.Context) ([]ReconcileResult, error) {
	wanted, err := s.listWantedWithoutBook(ctx)
	if err != nil {
		return nil, err
	}
	books, err := s.listBooksForReconcile(ctx)
	if err != nil {
		return nil, err
	}
	matches := matchWanted(wanted, books)

	out := make([]ReconcileResult, 0, len(wanted))
	for _, w := range wanted {
		m := matches[w.ID]
		if m.verdict != VerdictLink {
			out = append(out, ReconcileResult{Wanted: w, Verdict: m.verdict, Reason: m.reason})
			continue
		}
		res, err := s.reconcileOne(ctx, w.ID, m.bookID, false)
		if err != nil {
			return nil, err
		}
		out = append(out, res)
	}
	return out, nil
}

// ReconcileWantedRow links one wanted row to bookID and folds the rows the
// book already owns into it, in a single transaction.
//
// Under READ COMMITTED a check followed by FulfilInventory would let that
// method's own select see rows nobody checked, so this does not call it.
// Instead it locks the wanted row, the book row and every row the book owns
// (SELECT ... FOR UPDATE), re-checks that the wanted row is still `wanted`
// with no book and that the book is still published and still matches by
// title and author, checks the locked own rows, and moves or deletes only ids
// from that locked set. Anything but a clean link writes nothing and returns
// the blocked/ambiguous verdict; a changed row returns ErrReconcileStale.
func (s *Store) ReconcileWantedRow(ctx context.Context, wantedID, bookID int64) (ReconcileResult, error) {
	return s.reconcileOne(ctx, wantedID, bookID, true)
}

func (s *Store) reconcileOne(ctx context.Context, wantedID, bookID int64, apply bool) (ReconcileResult, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return ReconcileResult{}, fmt.Errorf("store: reconcile: begin: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	res, err := reconcileTx(ctx, tx, wantedID, bookID, apply)
	if err != nil {
		return ReconcileResult{}, err
	}
	if apply && res.Applied {
		if err := tx.Commit(ctx); err != nil {
			return ReconcileResult{}, fmt.Errorf("store: reconcile: commit: %w", err)
		}
	}
	return res, nil
}

func reconcileTx(ctx context.Context, tx pgx.Tx, wantedID, bookID int64, apply bool) (ReconcileResult, error) {
	// Lock the wanted row first, then the book, then the book's own rows.
	wanted, err := lockInventoryRow(ctx, tx, wantedID)
	if errors.Is(err, pgx.ErrNoRows) {
		return ReconcileResult{}, ErrReconcileStale
	}
	if err != nil {
		return ReconcileResult{}, err
	}
	res := ReconcileResult{Wanted: wanted.row}
	if wanted.row.State != StateWanted || wanted.bookID != nil {
		return ReconcileResult{}, ErrReconcileStale
	}

	var book reconcileBookRow
	var state string
	err = tx.QueryRow(ctx,
		`SELECT id, title, COALESCE(author, ''), COALESCE(series, ''), COALESCE(series_index, 0),
		        COALESCE(review_state, 'published')
		   FROM books WHERE id = $1 FOR UPDATE`, bookID).
		Scan(&book.ID, &book.Title, &book.Author, &book.Series, &book.SeriesIndex, &state)
	if errors.Is(err, pgx.ErrNoRows) {
		return ReconcileResult{}, ErrReconcileStale
	}
	if err != nil {
		return ReconcileResult{}, fmt.Errorf("store: reconcile: lock book: %w", err)
	}
	if state != ReviewPublished ||
		dedup.NormalizeTitle(book.Title) != dedup.NormalizeTitle(wanted.row.Title) ||
		dedup.NormalizeAuthor(book.Author) != dedup.NormalizeAuthor(wanted.row.Author) {
		return ReconcileResult{}, ErrReconcileStale
	}
	res.Book = &book.ReconcileBook

	// A second published book with the same title and author makes the join a
	// guess, however the plan saw it.
	twins, err := otherPublishedMatches(ctx, tx, book.ReconcileBook)
	if err != nil {
		return ReconcileResult{}, err
	}
	if len(twins) > 0 {
		res.Verdict = VerdictAmbiguous
		res.Reason = fmt.Sprintf("books %s also match the title and author", joinIDs(twins))
		return res, nil
	}

	// Another wanted row for the same book makes the join a guess.
	others, err := wantedMatchingInTx(ctx, tx, wanted.row, wantedID)
	if err != nil {
		return ReconcileResult{}, err
	}
	if len(others) > 0 {
		res.Verdict = VerdictAmbiguous
		res.Reason = fmt.Sprintf("wanted row(s) %s also match book %d", joinIDs(others), book.ID)
		return res, nil
	}

	owned, err := lockOwnRows(ctx, tx, bookID, wantedID)
	if err != nil {
		return ReconcileResult{}, err
	}

	wTitle, wAuthor := dedup.NormalizeTitle(wanted.row.Title), dedup.NormalizeAuthor(wanted.row.Author)
	workID := wanted.row.WorkID
	for i := range owned {
		o := owned[i]
		var why []string
		if dedup.NormalizeTitle(o.Title) != wTitle {
			why = append(why, fmt.Sprintf("title %q differs from wanted %q", o.Title, wanted.row.Title))
		}
		if dedup.NormalizeAuthor(o.Author) != wAuthor {
			why = append(why, fmt.Sprintf("author %q differs from wanted %q", o.Author, wanted.row.Author))
		}
		if o.WorkID != "" && workID != "" && o.WorkID != workID {
			why = append(why, fmt.Sprintf("work_id %q differs from %q", o.WorkID, workID))
		}
		if len(why) > 0 {
			res.Verdict = VerdictBlocked
			res.Reason = fmt.Sprintf("book %d's own row %d (%s) conflicts with wanted row %d: %s; nothing written",
				book.ID, o.ID, o.Title, wanted.row.ID, strings.Join(why, "; "))
			c := o
			res.Conflict = &c
			return res, nil
		}
		if workID == "" {
			workID = o.WorkID
		}
	}

	// Series intent: the target's own wins; otherwise the first own row's.
	series, seriesIdx := wanted.row.Series, wanted.row.SeriesIndex
	for _, o := range owned {
		if o.Series == "" {
			continue
		}
		switch {
		case series == "":
			series, seriesIdx = o.Series, o.SeriesIndex
		case !sameSeries(series, seriesIdx, o.Series, o.SeriesIndex):
			res.SeriesNotes = append(res.SeriesNotes, fmt.Sprintf(
				"row %d's series intent %q #%v is not kept (wanted row %d's %q #%v wins)",
				o.ID, o.Series, o.SeriesIndex, wanted.row.ID, series, seriesIdx))
		}
	}
	applySeries := false
	switch {
	case series == "":
	case book.Series == "":
		applySeries = true
	case !sameSeries(series, seriesIdx, book.Series, book.SeriesIndex):
		res.SeriesNotes = append(res.SeriesNotes, fmt.Sprintf(
			"series intent %q #%v is not applied (book %d already has series %q #%v)",
			series, seriesIdx, book.ID, book.Series, book.SeriesIndex))
	}

	res.Verdict = VerdictLink
	res.Reason = fmt.Sprintf("book %d %q matches", book.ID, book.Title)
	res.Fold = owned
	if !apply {
		return res, nil
	}

	for _, o := range owned {
		// Each isbn13 maps to exactly one row, so re-pointing cannot collide.
		if _, err := tx.Exec(ctx,
			`UPDATE inventory_isbns SET inventory_id = $2 WHERE inventory_id = $1`, o.ID, wantedID); err != nil {
			return ReconcileResult{}, fmt.Errorf("store: reconcile: move isbns: %w", err)
		}
		if err := registerISBN(ctx, tx, o.ISBN, wantedID); err != nil {
			return ReconcileResult{}, err
		}
		if _, err := tx.Exec(ctx, `DELETE FROM inventory WHERE id = $1`, o.ID); err != nil {
			return ReconcileResult{}, fmt.Errorf("store: reconcile: drop own row: %w", err)
		}
	}
	if _, err := tx.Exec(ctx,
		`UPDATE inventory SET book_id = $2, acquisition_state = $3,
		        work_id = COALESCE(NULLIF(work_id, ''), $4),
		        series = $5, series_index = $6, updated_at = now()
		  WHERE id = $1`,
		wantedID, bookID, StateIngested, nullString(workID), nullString(series), nullFloat(seriesIdx)); err != nil {
		return ReconcileResult{}, fmt.Errorf("store: reconcile: link: %w", err)
	}
	if applySeries {
		if _, err := tx.Exec(ctx,
			`UPDATE books SET series = $2, series_index = $3 WHERE id = $1`,
			bookID, series, nullFloat(seriesIdx)); err != nil {
			return ReconcileResult{}, fmt.Errorf("store: reconcile: book series: %w", err)
		}
	}
	res.Applied = true
	return res, nil
}

func sameSeries(a string, ai float64, b string, bi float64) bool {
	return strings.EqualFold(strings.TrimSpace(a), strings.TrimSpace(b)) && ai == bi
}

type lockedRow struct {
	row    ReconcileRow
	bookID *int64
}

func lockInventoryRow(ctx context.Context, tx pgx.Tx, id int64) (lockedRow, error) {
	var l lockedRow
	err := tx.QueryRow(ctx,
		`SELECT id, isbn, COALESCE(title, ''), COALESCE(author, ''), COALESCE(work_id, ''),
		        acquisition_state, book_id, COALESCE(series, ''), COALESCE(series_index, 0)
		   FROM inventory WHERE id = $1 FOR UPDATE`, id).
		Scan(&l.row.ID, &l.row.ISBN, &l.row.Title, &l.row.Author, &l.row.WorkID,
			&l.row.State, &l.bookID, &l.row.Series, &l.row.SeriesIndex)
	if err != nil {
		return lockedRow{}, err
	}
	l.row.ISBNs, err = rowISBNs(ctx, tx, l.row.ID, l.row.ISBN)
	return l, err
}

// lockOwnRows locks and returns the rows owned by bookID other than skipID.
func lockOwnRows(ctx context.Context, tx pgx.Tx, bookID, skipID int64) ([]ReconcileRow, error) {
	rows, err := tx.Query(ctx,
		`SELECT id, isbn, COALESCE(title, ''), COALESCE(author, ''), COALESCE(work_id, ''),
		        acquisition_state, COALESCE(series, ''), COALESCE(series_index, 0)
		   FROM inventory WHERE book_id = $1 AND id <> $2 ORDER BY id FOR UPDATE`, bookID, skipID)
	if err != nil {
		return nil, fmt.Errorf("store: reconcile: lock own rows: %w", err)
	}
	var owned []ReconcileRow
	for rows.Next() {
		var r ReconcileRow
		if err := rows.Scan(&r.ID, &r.ISBN, &r.Title, &r.Author, &r.WorkID, &r.State, &r.Series, &r.SeriesIndex); err != nil {
			rows.Close()
			return nil, fmt.Errorf("store: reconcile: scan own row: %w", err)
		}
		owned = append(owned, r)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("store: reconcile: lock own rows: %w", err)
	}
	for i := range owned {
		owned[i].ISBNs, err = rowISBNs(ctx, tx, owned[i].ID, owned[i].ISBN)
		if err != nil {
			return nil, err
		}
	}
	return owned, nil
}

func rowISBNs(ctx context.Context, tx pgx.Tx, id int64, primary string) ([]string, error) {
	rows, err := tx.Query(ctx, `SELECT isbn13 FROM inventory_isbns WHERE inventory_id = $1`, id)
	if err != nil {
		return nil, fmt.Errorf("store: reconcile: isbns: %w", err)
	}
	defer rows.Close()
	set := map[string]bool{}
	if primary != "" {
		set[primary] = true
	}
	for rows.Next() {
		var c string
		if err := rows.Scan(&c); err != nil {
			return nil, fmt.Errorf("store: reconcile: scan isbn: %w", err)
		}
		set[c] = true
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("store: reconcile: isbns: %w", err)
	}
	out := make([]string, 0, len(set))
	for c := range set {
		out = append(out, c)
	}
	sort.Strings(out)
	return out, nil
}

// wantedMatchingInTx returns other wanted, book-less rows whose normalised
// title and author equal w's, locking them so the check holds until commit.
func wantedMatchingInTx(ctx context.Context, tx pgx.Tx, w ReconcileRow, selfID int64) ([]int64, error) {
	rows, err := tx.Query(ctx,
		`SELECT id, COALESCE(title, ''), COALESCE(author, '') FROM inventory
		  WHERE acquisition_state = 'wanted' AND book_id IS NULL AND id <> $1 ORDER BY id FOR UPDATE`, selfID)
	if err != nil {
		return nil, fmt.Errorf("store: reconcile: other wanted rows: %w", err)
	}
	defer rows.Close()
	wt, wa := dedup.NormalizeTitle(w.Title), dedup.NormalizeAuthor(w.Author)
	var ids []int64
	for rows.Next() {
		var id int64
		var t, a string
		if err := rows.Scan(&id, &t, &a); err != nil {
			return nil, fmt.Errorf("store: reconcile: scan other wanted row: %w", err)
		}
		if dedup.NormalizeTitle(t) == wt && dedup.NormalizeAuthor(a) == wa {
			ids = append(ids, id)
		}
	}
	return ids, rows.Err()
}

func (s *Store) listWantedWithoutBook(ctx context.Context) ([]ReconcileRow, error) {
	rows, err := s.pool.Query(ctx,
		`SELECT i.id, i.isbn, COALESCE(i.title, ''), COALESCE(i.author, ''), COALESCE(i.work_id, ''),
		        i.acquisition_state, COALESCE(i.series, ''), COALESCE(i.series_index, 0),
		        COALESCE((SELECT array_agg(isbn13 ORDER BY isbn13) FROM inventory_isbns WHERE inventory_id = i.id), '{}')
		   FROM inventory i WHERE i.acquisition_state = 'wanted' AND i.book_id IS NULL ORDER BY i.id`)
	if err != nil {
		return nil, fmt.Errorf("store: reconcile: list wanted: %w", err)
	}
	defer rows.Close()
	var out []ReconcileRow
	for rows.Next() {
		var r ReconcileRow
		if err := rows.Scan(&r.ID, &r.ISBN, &r.Title, &r.Author, &r.WorkID, &r.State, &r.Series, &r.SeriesIndex, &r.ISBNs); err != nil {
			return nil, fmt.Errorf("store: reconcile: scan wanted: %w", err)
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func (s *Store) listBooksForReconcile(ctx context.Context) ([]reconcileBookRow, error) {
	rows, err := s.pool.Query(ctx,
		`SELECT id, title, COALESCE(author, ''), COALESCE(series, ''), COALESCE(series_index, 0),
		        COALESCE(review_state, 'published') FROM books ORDER BY id`)
	if err != nil {
		return nil, fmt.Errorf("store: reconcile: list books: %w", err)
	}
	defer rows.Close()
	var out []reconcileBookRow
	for rows.Next() {
		var b reconcileBookRow
		if err := rows.Scan(&b.ID, &b.Title, &b.Author, &b.Series, &b.SeriesIndex, &b.State); err != nil {
			return nil, fmt.Errorf("store: reconcile: scan book: %w", err)
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

type wantedMatch struct {
	verdict string
	reason  string
	bookID  int64
}

// matchWanted decides, from titles and authors alone, which wanted rows have
// exactly one candidate book that no other wanted row also claims.
func matchWanted(wanted []ReconcileRow, books []reconcileBookRow) map[int64]wantedMatch {
	type key struct{ t, a string }
	byKey := map[key][]reconcileBookRow{}
	for _, b := range books {
		k := key{dedup.NormalizeTitle(b.Title), dedup.NormalizeAuthor(b.Author)}
		if k.t != "" && k.a != "" {
			byKey[k] = append(byKey[k], b)
		}
	}
	claims := map[int64][]int64{} // book id -> wanted ids with that single candidate
	out := map[int64]wantedMatch{}
	for _, w := range wanted {
		k := key{dedup.NormalizeTitle(w.Title), dedup.NormalizeAuthor(w.Author)}
		if k.t == "" || k.a == "" {
			out[w.ID] = wantedMatch{verdict: VerdictNoMatch, reason: "wanted row has no title or no author to match on"}
			continue
		}
		var pub, held []int64
		var pubBooks []reconcileBookRow
		for _, b := range byKey[k] {
			if b.State == ReviewPublished {
				pub = append(pub, b.ID)
				pubBooks = append(pubBooks, b)
			} else {
				held = append(held, b.ID)
			}
		}
		switch {
		case len(pub) == 0 && len(held) > 0:
			out[w.ID] = wantedMatch{verdict: VerdictNoMatch,
				reason: fmt.Sprintf("no published book matches; held book(s) %s match and are never linked", joinIDs(held))}
		case len(pub) == 0:
			out[w.ID] = wantedMatch{verdict: VerdictNoMatch, reason: "no book with the same normalised title and author"}
		case len(pub) > 1:
			out[w.ID] = wantedMatch{verdict: VerdictAmbiguous,
				reason: fmt.Sprintf("books %s all match the title and author", joinIDs(pub))}
		default:
			out[w.ID] = wantedMatch{verdict: VerdictLink, bookID: pubBooks[0].ID}
			claims[pubBooks[0].ID] = append(claims[pubBooks[0].ID], w.ID)
		}
	}
	for bookID, ids := range claims {
		if len(ids) < 2 {
			continue
		}
		for _, id := range ids {
			out[id] = wantedMatch{verdict: VerdictAmbiguous,
				reason: fmt.Sprintf("wanted rows %s all match book %d", joinIDs(ids), bookID)}
		}
	}
	return out
}

func joinIDs(ids []int64) string {
	s := make([]string, len(ids))
	for i, id := range ids {
		s[i] = fmt.Sprint(id)
	}
	return strings.Join(s, ", ")
}

// otherPublishedMatches returns the ids of other published books whose
// normalised title and author equal b's.
func otherPublishedMatches(ctx context.Context, tx pgx.Tx, b ReconcileBook) ([]int64, error) {
	rows, err := tx.Query(ctx,
		`SELECT id, title, COALESCE(author, '') FROM books
		  WHERE COALESCE(review_state, 'published') = 'published' AND id <> $1 ORDER BY id`, b.ID)
	if err != nil {
		return nil, fmt.Errorf("store: reconcile: other books: %w", err)
	}
	defer rows.Close()
	bt, ba := dedup.NormalizeTitle(b.Title), dedup.NormalizeAuthor(b.Author)
	var ids []int64
	for rows.Next() {
		var id int64
		var t, a string
		if err := rows.Scan(&id, &t, &a); err != nil {
			return nil, fmt.Errorf("store: reconcile: scan other book: %w", err)
		}
		if dedup.NormalizeTitle(t) == bt && dedup.NormalizeAuthor(a) == ba {
			ids = append(ids, id)
		}
	}
	return ids, rows.Err()
}
