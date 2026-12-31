// Settings' devices, the household and the review queue must say the server cannot
// be reached, not stay loading (LYCM-175). Riverpod's default retry is left on
// here on purpose: it is what kept them loading.
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:lyceum/api/api_providers.dart';
import 'package:lyceum/auth/session_store.dart';
import 'package:lyceum/features/household/household_screen.dart';
import 'package:lyceum/features/library/library_controller.dart';
import 'package:lyceum/features/review/review_controller.dart';
import 'package:lyceum/features/review/review_screen.dart';
import 'package:lyceum/features/settings/account_section.dart';
import 'package:lyceum/prefs/prefs.dart';
import 'package:lyceum/theme/lyceum_colors.dart';
import 'package:lyceum/theme/lyceum_theme.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'auth/auth_controller_test_support.dart';

typedef _Handler = Future<http.Response> Function(http.Request);

Future<http.Response> _fails(http.Request req) async =>
    throw http.ClientException('Failed host lookup', req.url);

Future<http.Response> _neverAnswers(http.Request req) =>
    Completer<http.Response>().future;

Future<http.Response> _online(http.Request req) async =>
    http.Response('[]', 200);

Future<ProviderContainer> _container(_Handler handler) async {
  SharedPreferences.setMockInitialValues({
    'lyceum.server_url': 'http://lib.test',
  });
  final prefs = await SharedPreferences.getInstance();
  return ProviderContainer(
    overrides: [
      prefsProvider.overrideWithValue(prefs),
      tokenStoreProvider.overrideWithValue(FakeTokenStore('lyc_live')),
      initialSessionTokenProvider.overrideWithValue('lyc_live'),
      httpClientProvider.overrideWithValue(MockClient(handler)),
    ],
  );
}

Future<void> _show(
  WidgetTester tester,
  ProviderContainer container,
  Widget screen,
) => tester.pumpWidget(
  UncontrolledProviderScope(
    container: container,
    child: MaterialApp(
      theme: buildLyceumTheme(LyceumPalette.dark),
      home: Scaffold(body: screen),
    ),
  ),
);

/// Lets fake time pass a second at a time, so chained timers all get to fire.
Future<void> _wait(WidgetTester tester, int seconds) async {
  for (var i = 0; i < seconds; i++) {
    await tester.pump(const Duration(seconds: 1));
  }
}

void main() {
  final screens = <String, (Widget, String, Finder Function())>{
    'devices': (
      const DevicesSection(),
      'Loading…',
      () => find.textContaining(RegExp('Failed host lookup|TimeoutException')),
    ),
    'household': (
      const HouseholdScreen(),
      'Loading the household…',
      () => find.textContaining(RegExp('Failed host lookup|TimeoutException')),
    ),
    'review': (
      const ReviewScreen(),
      'Loading…',
      () => find.text('Could not load the review queue.'),
    ),
  };

  for (final MapEntry(key: name, value: (screen, loading, error))
      in screens.entries) {
    for (final (how, handler, seconds) in [
      ('fails', _fails, 1),
      // The client gives up after 12 s.
      ('never answers', _neverAnswers, 13),
    ]) {
      testWidgets('$name: a server that $how is reported', (tester) async {
        final container = await _container(handler);
        addTearDown(container.dispose);
        await _show(tester, container, screen);
        await _wait(tester, seconds);

        expect(find.text(loading), findsNothing);
        expect(error(), findsOneWidget);

        // And it stays: nothing goes back to loading behind the reader.
        await _wait(tester, 5);
        expect(error(), findsOneWidget);
      });
    }
  }

  for (final name in ['devices', 'household']) {
    testWidgets('$name: opening it again asks again after a failure', (
      tester,
    ) async {
      final (screen, _, error) = screens[name]!;
      var handler = _fails;
      final container = await _container((req) => handler(req));
      addTearDown(container.dispose);
      await _show(tester, container, screen);
      await _wait(tester, 1);
      expect(error(), findsOneWidget);

      await _show(tester, container, const SizedBox());
      handler = _online;
      await _show(tester, container, screen);
      await _wait(tester, 1);
      expect(error(), findsNothing);
    });
  }

  test('a shelf that loads brings back a review queue that failed', () async {
    var handler = _fails;
    final container = await _container((req) => handler(req));
    addTearDown(container.dispose);
    container.listen(reviewControllerProvider, (_, _) {});
    container.listen(libraryControllerProvider, (_, _) {});
    await pumpEventQueue();
    expect(container.read(reviewControllerProvider).hasError, isTrue);

    handler = _online;
    await container.read(libraryControllerProvider.notifier).refresh();
    await pumpEventQueue();
    expect(container.read(reviewControllerProvider).value, isEmpty);
  });
}
