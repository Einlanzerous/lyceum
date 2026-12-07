import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../api/models.dart';
import '../../theme/lyceum_colors.dart';
import '../../theme/lyceum_theme.dart';
import '../review/review_controller.dart';
import 'book_card.dart';
import 'book_selection.dart';
import 'library_controller.dart';
import 'library_filter.dart';
import 'library_screen.dart' show openLibrarySearch;
import 'series_tile.dart';
import 'shelf.dart';
import 'sort_controller.dart';

/// Scroll-storage key shared by the phone shelf and the list pane, so folding
/// or unfolding restores the offset (clamped to what the other layout can
/// scroll) instead of snapping back to the top.
const String kShelfScrollKey = 'library-shelf';

/// Pane sizing. Frame 37 is drawn on a ~720dp mock with a fixed 298dp list and
/// three columns; a real unfolded Fold is ~1088dp. A fixed 298dp left the detail
/// pane ballooning, and a 70% list (the previous call, superseded) left it
/// cramped once it had real content. So the list is sized from its three
/// columns (~[kListTileTarget]dp tiles plus gaps and padding, about 495dp) and
/// the detail pane gets the rest, close to the frame's own proportions.
const double kListPaneMinWidth = 298;
const double kDetailPaneMinWidth = 360;
const double kListTileTarget = 145;

/// Natural list width for three [kListTileTarget] tiles, 12dp gaps, 18dp padding.
const double kListPaneIdealWidth = 3 * kListTileTarget + 2 * 12 + 2 * 18;

/// The list pane's width given [available] (the width right of the rail): the
/// three-column ideal, shrunk to leave the detail pane its minimum, but never
/// under [kListPaneMinWidth]. At ~600-720dp that means the list keeps three
/// (smaller) columns at its minimum and the detail pane takes what remains,
/// which is under its minimum below ~660dp.
double listPaneWidth(double available) {
  final leavingDetail = available - kDetailPaneMinWidth;
  final w = leavingDetail < kListPaneIdealWidth
      ? leavingDetail
      : kListPaneIdealWidth;
  return w < kListPaneMinWidth ? kListPaneMinWidth : w;
}

/// The unfolded library (frame 37): a narrow list pane and a detail pane
/// filling the rest. Tapping a cover selects it; nothing is pushed.
class WideLibrary extends ConsumerWidget {
  const WideLibrary({super.key, required this.books});
  final List<Book> books;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final selected = resolveSelection(books, ref.watch(selectedBookIdProvider));
    return LayoutBuilder(
      builder: (context, box) => Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          SizedBox(
            width: listPaneWidth(box.maxWidth),
            child: _ListPane(books: books, selectedId: selected?.id),
          ),
          Expanded(
            child: selected == null
                ? const _NothingSelected()
                : BookDetailPane(book: selected),
          ),
        ],
      ),
    );
  }
}

class _ListPane extends ConsumerWidget {
  const _ListPane({required this.books, required this.selectedId});
  final List<Book> books;
  final int? selectedId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final sort = ref.watch(sortControllerProvider);
    final pinId = pinnedBookId(books);
    final filter = ref.watch(libraryFilterProvider);
    final shown = filterBooks(books, filter);
    final items = buildShelf(shown, sort, pinBookId: pinId);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _ListHeader(books: books),
        _FilterChips(filter: filter),
        Expanded(
          child: shown.isEmpty
              ? _NoMatches(filter: filter)
              : LayoutBuilder(
                  builder: (context, box) => RefreshIndicator(
                    color: context.lyc.brass,
                    onRefresh: () =>
                        ref.read(libraryControllerProvider.notifier).refresh(),
                    child: CustomScrollView(
                      key: const PageStorageKey<String>(kShelfScrollKey),
                      physics: const AlwaysScrollableScrollPhysics(),
                      slivers: [
                        SliverPadding(
                          padding: const EdgeInsets.fromLTRB(
                            _padding,
                            0,
                            _padding,
                            32,
                          ),
                          sliver: SliverGrid(
                            gridDelegate: listPaneGridDelegate(
                              context,
                              box.maxWidth,
                            ),
                            delegate: SliverChildBuilderDelegate((context, i) {
                              return switch (items[i]) {
                                BookItem(:final book) => BookCard(
                                  book: book,
                                  compact: true,
                                  selected: book.id == selectedId,
                                ),
                                SeriesItem(:final series) => SeriesTile(
                                  series: series,
                                  compact: true,
                                ),
                              };
                            }, childCount: items.length),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
        ),
      ],
    );
  }
}

const double _padding = 18;

/// Exactly three columns, gaps 12 across and 14 down (frame 37), sized from
/// the pane's own width rather than the window's.
SliverGridDelegateWithFixedCrossAxisCount listPaneGridDelegate(
  BuildContext context,
  double paneWidth,
) {
  const colGap = 12.0;
  const cols = 3;
  const rowGap = 14.0;
  const coverAspect = 366 / 600;
  final tileW = (paneWidth - _padding * 2 - colGap * (cols - 1)) / cols;
  // Under the cover: a 6dp gap, a one-line 11px title, and (finished books and
  // series) a 3dp gap and a ~16dp chip / 9.5px line. Scales with system text.
  final scale = MediaQuery.textScalerOf(context).scale(1);
  final footer = 6 + 16 * scale + 3 + 16 * scale + 4;
  return SliverGridDelegateWithFixedCrossAxisCount(
    crossAxisCount: cols,
    crossAxisSpacing: colGap,
    mainAxisSpacing: rowGap,
    childAspectRatio: tileW / (tileW / coverAspect + footer),
  );
}

/// All / Reading / Unread (frame 37): the selected chip is filled, the others
/// outlined. Filters the list pane only; search still looks at the whole shelf.
class _FilterChips extends ConsumerWidget {
  const _FilterChips({required this.filter});
  final LibraryFilter filter;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final lyc = context.lyc;
    return Padding(
      padding: const EdgeInsets.fromLTRB(_padding, 0, _padding, 14),
      child: Row(
        children: [
          for (final f in LibraryFilter.values) ...[
            Semantics(
              button: true,
              selected: f == filter,
              child: GestureDetector(
                onTap: () => ref.read(libraryFilterProvider.notifier).set(f),
                behavior: HitTestBehavior.opaque,
                child: Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 11,
                    vertical: 5,
                  ),
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(LycRadii.pill),
                    color: f == filter ? lyc.text.withValues(alpha: 0.1) : null,
                    border: f == filter
                        ? null
                        : Border.all(color: lyc.borderStrong),
                  ),
                  child: Text(
                    f.label,
                    style: TextStyle(
                      fontSize: 11,
                      fontWeight: f == filter
                          ? FontWeight.w700
                          : FontWeight.w600,
                      color: f == filter ? lyc.text : lyc.muted,
                    ),
                  ),
                ),
              ),
            ),
            if (f != LibraryFilter.values.last) const SizedBox(width: 6),
          ],
        ],
      ),
    );
  }
}

/// A chip that matches nothing: say so, and offer the way back.
class _NoMatches extends ConsumerWidget {
  const _NoMatches({required this.filter});
  final LibraryFilter filter;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final lyc = context.lyc;
    final what = filter == LibraryFilter.reading
        ? 'No books in progress'
        : 'No unread books';
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(_padding),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              what,
              textAlign: TextAlign.center,
              style: TextStyle(
                fontSize: 13.5,
                fontWeight: FontWeight.w700,
                color: lyc.text,
              ),
            ),
            const SizedBox(height: 6),
            TextButton(
              onPressed: () => ref
                  .read(libraryFilterProvider.notifier)
                  .set(LibraryFilter.all),
              child: Text('Show all', style: TextStyle(color: lyc.brass)),
            ),
          ],
        ),
      ),
    );
  }
}

/// "Library" and the actions the phone top bar and header carry (sort, search,
/// scan, review), folded into one menu: the 298dp pane has no room for the row
/// of pills (epic open question 3). The grid/list toggle is not offered here:
/// the pane is always the three-column grid the frame draws.
class _ListHeader extends ConsumerWidget {
  const _ListHeader({required this.books});
  final List<Book> books;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final lyc = context.lyc;
    final sort = ref.watch(sortControllerProvider);
    final pending = ref.watch(pendingReviewCountProvider);
    return Padding(
      padding: const EdgeInsets.fromLTRB(_padding, 16, 10, 12),
      child: Row(
        children: [
          Expanded(
            child: Text(
              'Library',
              style: TextStyle(
                fontFamily: kDisplayFont,
                fontSize: 22,
                fontWeight: FontWeight.w800,
                color: lyc.text,
              ),
            ),
          ),
          PopupMenuButton<String>(
            tooltip: 'Sort, search and more',
            icon: Icon(Icons.more_vert_rounded, color: lyc.muted),
            onSelected: (v) {
              final sorter = ref.read(sortControllerProvider.notifier);
              if (v == 'dir') {
                sorter.toggleDirection();
              } else if (v == 'search') {
                openLibrarySearch(context, ref, books, sort);
              } else if (v == 'scan') {
                context.push('/scan');
              } else if (v == 'review') {
                context.push('/review');
              } else if (v.startsWith('sort:')) {
                sorter.setKey(SortKey.values.byName(v.substring(5)));
              }
            },
            itemBuilder: (context) => [
              PopupMenuItem(
                value: 'search',
                child: _MenuRow(Icons.search_rounded, 'Search'),
              ),
              const PopupMenuDivider(),
              for (final key in SortKey.values)
                PopupMenuItem(
                  value: 'sort:${key.name}',
                  child: _MenuRow(
                    key == sort.key ? Icons.check_rounded : null,
                    'Sort by ${key.label.toLowerCase()}',
                  ),
                ),
              PopupMenuItem(
                value: 'dir',
                child: _MenuRow(
                  sort.ascending
                      ? Icons.arrow_upward_rounded
                      : Icons.arrow_downward_rounded,
                  sort.ascending ? 'Ascending' : 'Descending',
                ),
              ),
              const PopupMenuDivider(),
              if (pending > 0)
                PopupMenuItem(
                  value: 'review',
                  child: _MenuRow(
                    Icons.rate_review_outlined,
                    'Review ($pending waiting)',
                  ),
                ),
              PopupMenuItem(
                value: 'scan',
                child: _MenuRow(Icons.qr_code_scanner, 'Scan invite'),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _MenuRow extends StatelessWidget {
  const _MenuRow(this.icon, this.label);
  final IconData? icon;
  final String label;
  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        SizedBox(
          width: 26,
          child: icon == null
              ? null
              : Icon(icon, size: 18, color: context.lyc.brass),
        ),
        Text(label),
      ],
    );
  }
}

/// The right pane: the selected book's cover, title, author, progress and the
/// Continue button (frame 37). Only fields the app already has; year,
/// description, page and time left, and the household line follow in their own
/// tickets.
class BookDetailPane extends ConsumerWidget {
  const BookDetailPane({super.key, required this.book});
  final Book book;

  /// The frame labels the button "Continue". It only means that once there is
  /// something to continue from; the other two labels are an assumption, as the
  /// frame draws no unread or finished state (epic open question 4).
  static String actionLabel(Book b) {
    if (b.finished) return 'Open';
    return b.progress == null ? 'Start reading' : 'Continue';
  }

  /// "Author · Year", or whichever half exists: no dangling separator, and no
  /// placeholder when both are missing.
  static String authorLine(Book b) => [
    if (b.author.isNotEmpty) b.author,
    if (b.publishedYear != null) '${b.publishedYear}',
  ].join(' · ');

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final lyc = context.lyc;
    return Container(
      decoration: BoxDecoration(
        color: lyc.surface,
        border: Border(left: BorderSide(color: lyc.border)),
      ),
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(22),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                SizedBox(
                  width: 92,
                  height: 92 / (366 / 600),
                  child: BookCoverArt(book: book),
                ),
                const SizedBox(width: 14),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        book.title,
                        style: TextStyle(
                          fontFamily: kDisplayFont,
                          fontSize: 20,
                          height: 1.15,
                          fontWeight: FontWeight.w800,
                          color: lyc.text,
                        ),
                      ),
                      if (authorLine(book).isNotEmpty) ...[
                        const SizedBox(height: 4),
                        Text(
                          authorLine(book),
                          style: TextStyle(
                            fontSize: 12.5,
                            fontWeight: FontWeight.w500,
                            color: lyc.muted,
                          ),
                        ),
                      ],
                      const SizedBox(height: 10),
                      _ProgressLine(book: book),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: 16),
            FilledButton(
              onPressed: () => _continue(context, ref),
              style: FilledButton.styleFrom(
                backgroundColor: lyc.brass,
                foregroundColor: lyc.onBrass,
                padding: const EdgeInsets.symmetric(vertical: 14),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(11),
                ),
              ),
              child: Text(
                actionLabel(book),
                style: const TextStyle(
                  fontSize: 13.5,
                  fontWeight: FontWeight.w800,
                ),
              ),
            ),
            // Below the button, in a scrolling column: a long blurb scrolls and
            // never pushes Continue off screen.
            if (book.description != null) ...[
              const SizedBox(height: 16),
              Text(
                book.description!,
                style: TextStyle(fontSize: 12.5, height: 1.6, color: lyc.muted),
              ),
            ],
          ],
        ),
      ),
    );
  }

  /// Opens the reader full-bleed (it is its own route, so the rail and panes
  /// are gone), and on the way back refreshes the shelf so the pane shows the
  /// progress just made. The selection itself lives in a provider and is
  /// untouched.
  Future<void> _continue(BuildContext context, WidgetRef ref) async {
    final library = ref.read(libraryControllerProvider.notifier);
    await context.push('/reader/${book.id}');
    await library.reload();
  }
}

class _ProgressLine extends StatelessWidget {
  const _ProgressLine({required this.book});
  final Book book;

  @override
  Widget build(BuildContext context) {
    final lyc = context.lyc;
    final (text, color) = book.finished
        ? ('✓ Read', lyc.success)
        : book.progress != null
        ? ('${(book.progress! * 100).round()}%', lyc.brassBright)
        : ('Not started', lyc.dim);
    return Text(
      text,
      style: TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: color),
    );
  }
}

/// Shown when the shelf has books but none is resolvable as the selection (no
/// pick yet and no current read to default to).
class _NothingSelected extends StatelessWidget {
  const _NothingSelected();

  @override
  Widget build(BuildContext context) {
    final lyc = context.lyc;
    return Container(
      decoration: BoxDecoration(
        color: lyc.surface,
        border: Border(left: BorderSide(color: lyc.border)),
      ),
      alignment: Alignment.center,
      padding: const EdgeInsets.all(32),
      child: Text(
        'Pick a book to see it here',
        style: TextStyle(fontSize: 13.5, color: lyc.dim),
      ),
    );
  }
}
