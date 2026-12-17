import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../api/models.dart';
import 'shelf.dart';

/// The unfolded list pane's chips (frame 37, LYCM-147).
enum LibraryFilter {
  all('All'),
  reading('Reading'),
  unread('Unread');

  const LibraryFilter(this.label);
  final String label;

  /// Whether [b] belongs under this chip. Built on [memberStatus], so it agrees
  /// with the rest of the app about what "started" and "finished" mean:
  ///
  /// - **Reading**: started and not finished.
  /// - **Unread**: never started and not marked read.
  ///
  /// A book marked read counts as finished whatever its progress is, so a
  /// finished book that was left part-way through is in neither chip.
  bool matches(Book b) => switch (this) {
    LibraryFilter.all => true,
    LibraryFilter.reading => memberStatus(b) == MemberStatus.inProgress,
    LibraryFilter.unread => memberStatus(b) == MemberStatus.notStarted,
  };
}

/// The books [filter] lets through, in their original order. Applied before the
/// shelf is built, so a series regroups from whichever of its volumes match
/// (one match shows as a loose book).
List<Book> filterBooks(List<Book> books, LibraryFilter filter) =>
    filter == LibraryFilter.all
    ? books
    : [
        for (final b in books)
          if (filter.matches(b)) b,
      ];

class LibraryFilterController extends Notifier<LibraryFilter> {
  @override
  LibraryFilter build() => LibraryFilter.all;

  void set(LibraryFilter filter) => state = filter;
}

/// Session-scoped, like the grid/list toggle. Only the unfolded list pane shows
/// chips; the phone layout never filters.
final libraryFilterProvider =
    NotifierProvider<LibraryFilterController, LibraryFilter>(
      LibraryFilterController.new,
    );
