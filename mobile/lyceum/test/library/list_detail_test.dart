import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:lyceum/api/models.dart';
import 'package:lyceum/features/library/book_card.dart';
import 'package:lyceum/features/library/book_selection.dart';
import 'package:lyceum/features/library/wide_library.dart';
import 'package:lyceum/widgets/nav_rail.dart';

import 'library_harness.dart';

/// LYCM-146: unfolded, the library is a 298dp list pane beside a detail pane;
/// tapping a cover selects it instead of pushing the reader.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUpAll(loadAppFonts);

  Finder detail() => find.byType(BookDetailPane);
  Finder detailText(String t) =>
      find.descendant(of: detail(), matching: find.text(t));
  Finder card(String title) =>
      find.byWidgetPredicate((w) => w is BookCard && w.book.title == title);
  double listWidth(WidgetTester t) => t
      .getSize(
        find
            .descendant(
              of: find.byType(WideLibrary),
              matching: find.byType(SizedBox),
            )
            .first,
      )
      .width;
  bool selected(WidgetTester t, String title) =>
      t.widget<BookCard>(card(title).first).selected;

  group('unfolded', () {
    libraryTest('rail, 298dp list pane and a detail pane', (tester) async {
      await pumpLibrary(tester, size: foldSize);
      await screenshot(tester, '146-unfolded');
      expect(find.byType(LyceumNavRail), findsOneWidget);
      expect(tester.getSize(find.byType(WideLibrary)).width, 673 - 68);
      expect(listWidth(tester), listPaneWidth(673 - 68));
      expect(detail(), findsOneWidget);
      // The phone header is gone.
      expect(find.text('All Books'), findsNothing);
    });

    test('list pane is ~70% with minimums', () {
      // 600dp-ish: list minimum wins; detail takes the rest.
      expect(listPaneWidth(532), 298);
      expect(listPaneWidth(605), closeTo(305, 0.01)); // 673 - 68, detail 300
      expect(listPaneWidth(652), closeTo(352, 0.01)); // 720 - 68
      expect(listPaneWidth(832), closeTo(532, 0.01)); // 900 - 68
      expect(listPaneWidth(1020), closeTo(714, 0.01)); // 1088 - 68
      for (final w in [605.0, 652.0, 832.0, 1020.0]) {
        expect(w - listPaneWidth(w), greaterThanOrEqualTo(kDetailPaneMinWidth));
      }
    });

    libraryTest('panes at 600, 673, 720, 900 and 1088dp', (tester) async {
      for (final w in [600.0, 673.0, 720.0, 900.0, 1088.0]) {
        await pumpLibrary(tester, size: Size(w, 821));
        expect(find.byType(LyceumNavRail), findsOneWidget, reason: '$w');
        final list = listWidth(tester);
        expect(list, listPaneWidth(w - 68), reason: '$w');
        expect(list, greaterThanOrEqualTo(kListPaneMinWidth), reason: '$w');
        expect(detail(), findsOneWidget, reason: '$w');
        if (w >= 673) {
          expect(
            tester.getSize(detail()).width,
            greaterThanOrEqualTo(kDetailPaneMinWidth - 1),
            reason: '$w',
          );
        }
      }
    });

    libraryTest('the cover grid adds columns in a wide list pane', (
      tester,
    ) async {
      int columns(WidgetTester t) => {
        for (final c in t.widgetList<BookCard>(find.byType(BookCard)).indexed)
          t.getTopLeft(find.byType(BookCard).at(c.$1)).dx.round(),
      }.length;
      await pumpLibrary(tester, size: foldSize);
      expect(columns(tester), 3);
      await pumpLibrary(tester, size: const Size(1088, 821));
      await screenshot(tester, '146-unfolded-1088');
      expect(columns(tester), greaterThan(3));
      // Tiles stay near the folded phone grid's size, not three huge covers.
      final w = tester.getSize(find.byType(BookCard).first).width;
      expect(w, inInclusiveRange(120, 190));
    });

    libraryTest('the list pane is three columns', (tester) async {
      await pumpLibrary(tester, size: foldSize);
      final xs = {
        for (final t in ['Piranesi', 'Dune', 'Solaris', 'Pale Fire'])
          tester.getTopLeft(card(t).first).dx.round(),
      };
      expect(xs.length, 3);
    });

    libraryTest('defaults to the current read, as the frame shows', (
      tester,
    ) async {
      await pumpLibrary(tester, size: foldSize);
      expect(detailText('Piranesi'), findsWidgets);
      expect(detailText('54%'), findsOneWidget);
      expect(detailText('Continue'), findsOneWidget);
      expect(selected(tester, 'Piranesi'), isTrue);
    });

    libraryTest('tapping a cover fills the pane with no navigation', (
      tester,
    ) async {
      await pumpLibrary(tester, size: foldSize);
      await tester.tap(card('Solaris'));
      await tester.pumpAndSettle();

      expect(find.textContaining('ROUTE'), findsNothing);
      expect(detailText('Solaris'), findsWidgets);
      expect(detailText('Stanislaw Lem'), findsWidgets);
      expect(detailText('Start reading'), findsOneWidget);
      expect(selected(tester, 'Solaris'), isTrue);
      expect(selected(tester, 'Piranesi'), isFalse);

      await tester.tap(card('Dune'));
      await tester.pumpAndSettle();
      expect(detailText('Open'), findsOneWidget);
      expect(detailText('✓ Read'), findsOneWidget);
      expect(selected(tester, 'Dune'), isTrue);
      expect(selected(tester, 'Solaris'), isFalse);
      await screenshot(tester, '146-selected-finished');
    });

    libraryTest('Continue opens the reader; back keeps the pick and shows '
        'fresh progress', (tester) async {
      var progress = 0.54;
      await pumpLibrary(
        tester,
        size: foldSize,
        handler: (req) async {
          if (req.url.path == '/library') {
            final rows = [
              for (final b in fixtureBooks)
                {...b, if (b['id'] == 1) 'progress': progress},
            ];
            return http.Response(
              jsonEncode(rows),
              200,
              headers: {'content-type': 'application/json'},
            );
          }
          if (req.url.path == '/ingest/review') return http.Response('[]', 200);
          return http.Response('nf', 404);
        },
      );
      await tester.tap(card('Pale Fire'));
      await tester.pumpAndSettle();
      await tester.tap(card('Piranesi'));
      await tester.pumpAndSettle();
      expect(detailText('54%'), findsOneWidget);

      await tester.tap(find.widgetWithText(FilledButton, 'Continue'));
      await tester.pumpAndSettle();
      // Full-bleed: the stub reader route replaces the whole screen.
      expect(find.text('ROUTE /reader/1'), findsOneWidget);
      expect(find.byType(LyceumNavRail), findsNothing);
      expect(find.byType(WideLibrary), findsNothing);

      progress = 0.61;
      final nav = Navigator.of(tester.element(find.text('ROUTE /reader/1')));
      nav.pop();
      await tester.pumpAndSettle();
      expect(find.byType(WideLibrary), findsOneWidget);
      expect(selected(tester, 'Piranesi'), isTrue);
      expect(detailText('61%'), findsOneWidget);
    });

    libraryTest('folding and unfolding keeps the selected book', (
      tester,
    ) async {
      await pumpLibrary(tester, size: foldSize);
      await tester.tap(card('Solaris'));
      await tester.pumpAndSettle();

      tester.view.physicalSize = coverSize;
      await tester.pumpAndSettle();
      expect(find.byType(WideLibrary), findsNothing);
      expect(find.byType(BookCard), findsWidgets);

      tester.view.physicalSize = foldSize;
      await tester.pumpAndSettle();
      expect(detailText('Solaris'), findsWidgets);
      expect(selected(tester, 'Solaris'), isTrue);
    });

    libraryTest('the menu keeps sort, search, scan and review reachable', (
      tester,
    ) async {
      await pumpLibrary(tester, size: foldSize);
      await tester.tap(find.byTooltip('Sort, search and more'));
      await tester.pumpAndSettle();
      expect(find.text('Search'), findsOneWidget);
      expect(find.textContaining('Sort by'), findsWidgets);
      expect(find.text('Scan invite'), findsOneWidget);
      await tester.tap(find.text('Scan invite'));
      await tester.pumpAndSettle();
      expect(find.text('ROUTE /scan'), findsOneWidget);
    });
  });

  group('folded', () {
    libraryTest('tapping a cover still opens the reader', (tester) async {
      await pumpLibrary(tester, size: coverSize);
      expect(find.byType(WideLibrary), findsNothing);
      await tester.tap(find.byType(BookCard).first);
      await tester.pumpAndSettle();
      expect(find.textContaining('ROUTE /reader/'), findsOneWidget);
    });
  });

  group('selection rules', () {
    const a = Book(id: 1, title: 'A', author: '', coverUrl: '');
    const b = Book(
      id: 2,
      title: 'B',
      author: '',
      coverUrl: '',
      progress: 0.3,
      readAt: '2026-12-01T00:00:00Z',
    );

    test('explicit pick wins, then the current read, then nothing', () {
      expect(resolveSelection([a, b], 1)?.id, 1);
      expect(resolveSelection([a, b], null)?.id, 2);
      expect(resolveSelection([a, b], 99)?.id, 2);
      expect(resolveSelection([a], null), isNull);
    });

    test('button label follows reading state', () {
      expect(BookDetailPane.actionLabel(a), 'Start reading');
      expect(BookDetailPane.actionLabel(b), 'Continue');
      expect(BookDetailPane.actionLabel(b.copyWith(finished: true)), 'Open');
    });
  });
}
