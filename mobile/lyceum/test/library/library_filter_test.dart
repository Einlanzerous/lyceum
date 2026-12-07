import 'package:flutter_test/flutter_test.dart';
import 'package:lyceum/api/models.dart';
import 'package:lyceum/features/library/book_card.dart';
import 'package:lyceum/features/library/library_filter.dart';
import 'package:lyceum/features/library/wide_library.dart';

import 'library_harness.dart';

Book book(
  int id, {
  double? progress,
  bool finished = false,
  String? series,
  double? index,
}) => Book(
  id: id,
  title: 'B$id',
  author: 'A',
  coverUrl: '',
  progress: progress,
  finished: finished,
  series: series,
  seriesIndex: index,
);

/// LYCM-147: All / Reading / Unread chips on the unfolded list pane.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUpAll(loadAppFonts);

  group('filters', () {
    final untouched = book(1);
    final partway = book(2, progress: 0.4);
    final marked = book(3, finished: true);
    final markedPartway = book(4, progress: 0.13, finished: true);
    final atEnd = book(5, progress: 1);
    final all = [untouched, partway, marked, markedPartway, atEnd];

    List<int> ids(LibraryFilter f) => [
      for (final b in filterBooks(all, f)) b.id,
    ];

    test('All keeps everything', () {
      expect(ids(LibraryFilter.all), [1, 2, 3, 4, 5]);
    });

    test('Reading is started and not finished', () {
      expect(ids(LibraryFilter.reading), [2]);
    });

    test('Unread is never started and not marked read', () {
      expect(ids(LibraryFilter.unread), [1]);
    });

    test('a finished book with partial progress is in neither chip', () {
      expect(LibraryFilter.reading.matches(markedPartway), isFalse);
      expect(LibraryFilter.unread.matches(markedPartway), isFalse);
      expect(LibraryFilter.all.matches(markedPartway), isTrue);
    });

    test('progress of zero is not started', () {
      expect(LibraryFilter.unread.matches(book(6, progress: 0)), isTrue);
      expect(LibraryFilter.reading.matches(book(6, progress: 0)), isFalse);
    });
  });

  group('chips in the list pane', () {
    Finder chip(String t) =>
        find.descendant(of: find.byType(WideLibrary), matching: find.text(t));
    Finder cards() => find.descendant(
      of: find.byType(WideLibrary),
      matching: find.byType(BookCard),
    );
    List<String> titles(WidgetTester t) => [
      for (final c in t.widgetList<BookCard>(cards())) c.book.title,
    ];

    libraryTest('three chips, All filled by default', (tester) async {
      await pumpLibrary(tester, size: foldSize);
      await screenshot(tester, '147-unfolded');
      expect(chip('All'), findsOneWidget);
      expect(chip('Reading'), findsOneWidget);
      expect(chip('Unread'), findsOneWidget);
      expect(titles(tester).length, 5);
    });

    libraryTest('Reading and Unread filter the grid', (tester) async {
      await pumpLibrary(tester, size: foldSize);
      await tester.tap(chip('Reading'));
      await tester.pumpAndSettle();
      // Piranesi only: Pale Fire is finished with partial progress.
      expect(titles(tester), ['Piranesi']);

      await tester.tap(chip('Unread'));
      await tester.pumpAndSettle();
      expect(titles(tester).toSet(), {'Solaris', 'Infinite Jest'});

      await tester.tap(chip('All'));
      await tester.pumpAndSettle();
      expect(titles(tester).length, 5);
    });

    libraryTest('a filter with no results says so and offers a way back', (
      tester,
    ) async {
      await pumpLibrary(
        tester,
        size: foldSize,
        books: [
          {'id': 2, 'title': 'Dune', 'author': 'F', 'finished': true},
        ],
      );
      await tester.tap(chip('Reading'));
      await tester.pumpAndSettle();
      expect(find.text('No books in progress'), findsOneWidget);
      await screenshot(tester, '147-empty');

      await tester.tap(find.text('Show all'));
      await tester.pumpAndSettle();
      expect(find.text('No books in progress'), findsNothing);
      expect(titles(tester), ['Dune']);
    });

    libraryTest('folded layout has no chips', (tester) async {
      await pumpLibrary(tester, size: coverSize);
      expect(find.text('Reading'), findsNothing);
      expect(find.text('Unread'), findsNothing);
    });
  });
}
