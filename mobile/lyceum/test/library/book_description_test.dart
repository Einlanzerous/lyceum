import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lyceum/api/models.dart';
import 'package:lyceum/features/library/wide_library.dart';

import 'library_harness.dart';

/// LYCM-148: description and publication year in the unfolded detail pane.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUpAll(loadAppFonts);

  Finder inDetail(String t) =>
      find.descendant(of: find.byType(BookDetailPane), matching: find.text(t));

  group('Book model', () {
    test('reads description and published_year', () {
      final b = Book.fromJson({
        'id': 1,
        'title': 'T',
        'description': '  A blurb.  ',
        'published_year': 2020,
      });
      expect(b.description, 'A blurb.');
      expect(b.publishedYear, 2020);
    });

    test('missing, empty and zero values are null', () {
      for (final json in [
        {'id': 1},
        {'id': 1, 'description': '   ', 'published_year': 0},
        {'id': 1, 'description': null, 'published_year': null},
      ]) {
        final b = Book.fromJson(json);
        expect(b.description, isNull);
        expect(b.publishedYear, isNull);
      }
    });

    test('copyWith keeps them', () {
      final b = Book.fromJson({
        'id': 1,
        'description': 'x',
        'published_year': 1999,
      }).copyWith(finished: true);
      expect(b.description, 'x');
      expect(b.publishedYear, 1999);
    });
  });

  group('author line', () {
    Book b(String author, int? year) => Book(
      id: 1,
      title: 't',
      author: author,
      coverUrl: '',
      publishedYear: year,
    );

    test('Author · Year, or whichever half exists', () {
      expect(
        BookDetailPane.authorLine(b('Susanna Clarke', 2020)),
        'Susanna Clarke · 2020',
      );
      expect(
        BookDetailPane.authorLine(b('Susanna Clarke', null)),
        'Susanna Clarke',
      );
      expect(BookDetailPane.authorLine(b('', 2020)), '2020');
      expect(BookDetailPane.authorLine(b('', null)), '');
    });
  });

  group('detail pane', () {
    libraryTest('shows year and description as drawn', (tester) async {
      await pumpLibrary(tester, size: const Size(1088, 821));
      await screenshot(tester, '148-with-description');
      expect(inDetail('Susanna Clarke · 2020'), findsOneWidget);
      expect(
        inDetail(
          'A man lives alone in a house of endless halls and tides, keeping '
          'careful journals of everything he finds.',
        ),
        findsOneWidget,
      );
    });

    libraryTest('a book with neither shows no placeholder or dangling dot', (
      tester,
    ) async {
      await pumpLibrary(
        tester,
        size: const Size(1088, 821),
        books: [
          {
            'id': 3,
            'title': 'Solaris',
            'author': 'Stanislaw Lem',
            'progress': 0.2,
            'read_at': '2026-12-01T10:00:00Z',
          },
        ],
      );
      await screenshot(tester, '148-without-description');
      expect(inDetail('Stanislaw Lem'), findsWidgets);
      expect(
        find.descendant(
          of: find.byType(BookDetailPane),
          matching: find.textContaining('·'),
        ),
        findsNothing,
      );
      expect(find.byType(FilledButton), findsOneWidget);
    });

    libraryTest('a long description scrolls and Continue stays on screen', (
      tester,
    ) async {
      final long = List.filled(
        150,
        'A very long sentence about halls.',
      ).join(' ');
      await pumpLibrary(
        tester,
        size: const Size(1088, 821),
        books: [
          {
            'id': 1,
            'title': 'Piranesi',
            'author': 'Susanna Clarke',
            'progress': 0.5,
            'read_at': '2026-12-01T10:00:00Z',
            'description': long,
          },
        ],
      );
      final button = find.widgetWithText(FilledButton, 'Continue');
      final onScreen = Offset.zero & const Size(1088, 821);
      expect(onScreen.contains(tester.getCenter(button)), isTrue);
      final scroller = find.descendant(
        of: find.byType(BookDetailPane),
        matching: find.byType(Scrollable),
      );
      final pos = tester.state<ScrollableState>(scroller).position;
      expect(pos.maxScrollExtent, greaterThan(0));
      await screenshot(tester, '148-long-description');
    });
  });
}
