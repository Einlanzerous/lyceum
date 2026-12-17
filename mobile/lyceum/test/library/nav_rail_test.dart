import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lyceum/widgets/nav_rail.dart';

import 'library_harness.dart';

/// LYCM-145: at 600dp and wider the library gets a left nav rail; below that it
/// is the phone layout, untouched.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUpAll(loadAppFonts);

  libraryTest('no rail below 600dp, and the top bar keeps mark and avatar', (
    tester,
  ) async {
    await pumpLibrary(tester, size: justUnderBreakpoint);
    expect(find.byType(LyceumNavRail), findsNothing);
    expect(find.text('LYCEUM'), findsOneWidget);
    expect(find.text('Library'), findsNothing);
  });

  libraryTest('phone and folded cover sizes are the phone layout', (
    tester,
  ) async {
    for (final size in [phoneSize, coverSize]) {
      await pumpLibrary(tester, size: size);
      if (size == coverSize) await screenshot(tester, '145-folded');
      expect(find.byType(LyceumNavRail), findsNothing, reason: '$size');
      expect(find.text('LYCEUM'), findsOneWidget, reason: '$size');
    }
  });

  libraryTest('the rail appears exactly at 600dp', (tester) async {
    await pumpLibrary(tester, size: atBreakpoint);
    expect(find.byType(LyceumNavRail), findsOneWidget);
    expect(tester.getSize(find.byType(LyceumNavRail)).width, 68);
  });

  libraryTest('unfolded: rail has mark, Library destination and avatar', (
    tester,
  ) async {
    await pumpLibrary(tester, size: foldSize);
    await screenshot(tester, '145-unfolded');
    final rail = find.byType(LyceumNavRail);
    expect(rail, findsOneWidget);
    expect(
      find.descendant(of: rail, matching: find.text('Library')),
      findsOneWidget,
    );
    // Reading and Incoming have no screen: not shipped as dead destinations.
    expect(
      find.descendant(of: rail, matching: find.text('Reading')),
      findsNothing,
    );
    expect(find.text('Incoming'), findsNothing);
    // The wordmark moves out of the top bar; the avatar lives in the rail.
    expect(find.text('LYCEUM'), findsNothing);
    expect(find.descendant(of: rail, matching: find.text('R')), findsOneWidget);
  });

  libraryTest('the rail avatar opens settings', (tester) async {
    await pumpLibrary(tester, size: foldSize);
    await tester.tap(
      find.descendant(of: find.byType(LyceumNavRail), matching: find.text('R')),
    );
    await tester.pumpAndSettle();
    expect(find.text('ROUTE /settings'), findsOneWidget);
  });

  libraryTest('fold / unfold keeps the shelf scroll position', (tester) async {
    final many = [
      for (var i = 1; i <= 40; i++)
        {'id': i, 'title': 'Book $i', 'author': 'Author $i'},
    ];
    await pumpLibrary(tester, size: coverSize, books: many);
    final scrollable = find.byType(Scrollable).first;
    ScrollPosition pos() => tester.state<ScrollableState>(scrollable).position;
    pos().jumpTo(600);
    await tester.pump();
    expect(pos().pixels, 600);

    // Unfold: rail inserted, same shelf element.
    tester.view.physicalSize = foldSize;
    await tester.pumpAndSettle();
    expect(find.byType(LyceumNavRail), findsOneWidget);
    expect(pos().pixels, greaterThan(0));

    // Fold again.
    tester.view.physicalSize = coverSize;
    await tester.pumpAndSettle();
    expect(find.byType(LyceumNavRail), findsNothing);
    expect(pos().pixels, greaterThan(0));
  });
}
