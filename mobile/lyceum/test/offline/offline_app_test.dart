// The whole app against a fake server, with a store on disk (LYCM-177).
import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lyceum/api/api_providers.dart';
import 'package:lyceum/api/server_store.dart';
import 'package:lyceum/app.dart';
import 'package:lyceum/auth/auth_controller.dart';
import 'package:lyceum/auth/session_store.dart';
import 'package:lyceum/features/library/library_controller.dart';
import 'package:lyceum/features/settings/account_section.dart';
import 'package:lyceum/offline/offline_providers.dart';
import 'package:lyceum/offline/offline_store.dart';
import 'package:lyceum/prefs/prefs.dart';
import 'package:lyceum/theme/lyceum_colors.dart';
import 'package:lyceum/theme/lyceum_theme.dart';
import 'package:lyceum/widgets/download_badge.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../auth/auth_controller_test_support.dart';
import '../library/library_harness.dart';
import 'fake_server.dart';

const _url = 'http://lib.test';
const _cantReach = "Can't reach the library";

late Directory root;
late FakeServer server;
late FakeTokenStore tokens;
late ProviderContainer app;

/// A cold start: fresh providers over whatever is on disk and in the keystore.
Future<void> _start(WidgetTester tester) async {
  await tester.pumpWidget(const SizedBox());
  tester.view.physicalSize = const Size(390, 844);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  SharedPreferences.setMockInitialValues({'lyceum.server_url': _url});
  final prefs = await SharedPreferences.getInstance();
  app = ProviderContainer(
    overrides: [
      prefsProvider.overrideWithValue(prefs),
      tokenStoreProvider.overrideWithValue(tokens),
      initialSessionTokenProvider.overrideWithValue(tokens.token),
      httpClientProvider.overrideWithValue(server.transport),
      offlineRootProvider.overrideWithValue(root),
    ],
  );
  await tester.pumpWidget(
    UncontrolledProviderScope(container: app, child: const LyceumApp()),
  );
  await _wait(tester, 2);
}

Future<void> _wait(WidgetTester tester, int seconds) async {
  for (var i = 0; i < seconds; i++) {
    await tester.pump(const Duration(seconds: 1));
  }
}

void _appTest(String name, Future<void> Function(WidgetTester) body) {
  testWidgets(name, (tester) async {
    await body(tester);
    await tester.pumpWidget(const SizedBox());
    app.dispose();
    await tester.pump(const Duration(minutes: 10));
  });
}

OfflineStore? _storeOnDisk(String token) =>
    OfflineStore.unlocked(root, _url, token);

void main() {
  setUpAll(loadAppFonts);
  setUp(() {
    root = tempRoot();
    server = FakeServer();
    tokens = FakeTokenStore('tok-ada');
  });
  tearDown(() => root.deleteSync(recursive: true));

  _appTest('unreachable with a cached shelf: the shelf, still signed in', (
    tester,
  ) async {
    await _start(tester);
    expect(find.text('Piranesi'), findsWidgets);
    expect(_storeOnDisk('tok-ada')!.cachedCoverIds, unorderedEquals([1, 2]));

    server.down = true;
    await _start(tester);

    expect(find.text('Piranesi'), findsWidgets);
    expect(find.text(_cantReach), findsNothing);
    expect(find.text('A'), findsOneWidget);
    expect(app.read(authControllerProvider).isSignedIn, isTrue);
    expect(tokens.token, 'tok-ada');

    // Pull to refresh fails quietly and keeps it.
    await app.read(libraryControllerProvider.notifier).refresh();
    await _wait(tester, 1);
    expect(find.text('Piranesi'), findsWidgets);
  });

  _appTest('no signal at all: the shelf is there without waiting', (
    tester,
  ) async {
    await _start(tester);
    server.silent = true;
    await _start(tester);
    expect(find.text('Piranesi'), findsWidgets);
    await _wait(tester, 30);
    expect(find.text('Piranesi'), findsWidgets);
    expect(tokens.token, 'tok-ada');
  });

  _appTest('unreachable with nothing cached keeps the message', (tester) async {
    server.down = true;
    await _start(tester);
    expect(find.text(_cantReach), findsOneWidget);
    expect(tokens.token, 'tok-ada');
  });

  _appTest('signing out warns only while page turns are unsent', (
    tester,
  ) async {
    const saved = 'Your place in every book is saved on the server.';
    const warning = 'Signing out now may lose your place on unsynced books.';
    await _start(tester);

    Future<void> openSheet() async {
      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: app,
          child: MaterialApp(
            theme: buildLyceumTheme(LyceumPalette.dark),
            home: const Scaffold(
              body: SingleChildScrollView(child: AccountSection()),
            ),
          ),
        ),
      );
      await tester.tap(find.widgetWithText(OutlinedButton, 'Sign out'));
      await _wait(tester, 1);
    }

    Future<void> cancel() async {
      await tester.tap(find.text('Cancel'));
      await _wait(tester, 1);
    }

    await openSheet();
    expect(find.textContaining(saved), findsOneWidget);
    await cancel();

    server.down = true;
    app
        .read(offlineStoreProvider)!
        .recordTurn(1, cfi: 'epubcfi(/6/4!/4/2:0)', progress: 0.4);
    await openSheet();
    expect(find.textContaining(warning), findsOneWidget);
    expect(find.textContaining(saved), findsNothing);
    await cancel();

    server.down = false;
    await app.read(offlineControllerProvider).flush();
    await openSheet();
    expect(find.textContaining(saved), findsOneWidget);
    await cancel();
  });

  _appTest('the server back, the shelf catches up', (tester) async {
    await _start(tester);
    server.down = true;
    await _start(tester);
    server
      ..down = false
      ..books[3] = {'id': 3, 'title': 'Solaris', 'author': 'Lem'};
    await app.read(libraryControllerProvider.notifier).refresh();
    await _wait(tester, 1);
    expect(find.text('Solaris'), findsWidgets);
  });

  _appTest('a real 401 after a cached boot signs out and locks', (
    tester,
  ) async {
    await _start(tester);
    server.tokens.remove('tok-ada');
    await _start(tester);

    expect(app.read(authControllerProvider).status, AuthStatus.signedOut);
    expect(find.text("You've been signed out."), findsOneWidget);
    expect(tokens.token, '');
    expect(_storeOnDisk('tok-ada'), isNull);
    expect(_storeOnDisk(''), isNull);
    // Kept for the same person.
    expect(
      OfflineStore(root: root, serverUrl: _url, userId: 1).readLibrary(),
      hasLength(2),
    );
  });

  _appTest('somebody else never sees the locked shelf', (tester) async {
    await _start(tester);
    OfflineStore.lock(root, _url);
    tokens.token = 'tok-ben';
    server.books.clear();
    await _start(tester);

    expect(app.read(authControllerProvider).user!.id, 2);
    expect(find.text('Piranesi'), findsNothing);
    expect(_storeOnDisk('tok-ben')!.readLibrary(), isEmpty);
  });

  _appTest('a mark made offline is queued, kept and sent on return', (
    tester,
  ) async {
    await _start(tester);
    server.down = true;
    await _start(tester);

    await app.read(libraryControllerProvider.notifier).setFinished(1, true);
    await _wait(tester, 1);
    expect(app.read(libraryControllerProvider).value!.first.finished, isTrue);

    // Survives a restart while still offline.
    await _start(tester);
    expect(app.read(libraryControllerProvider).value!.first.finished, isTrue);

    // The backoff timer finds the server again by itself.
    server.down = false;
    await _wait(tester, 30);
    expect(server.finished['1/1'], isTrue);
    expect(_storeOnDisk('tok-ada')!.hasUnsent, isFalse);
  });

  _appTest('queued turns go on start', (tester) async {
    await _start(tester);
    _storeOnDisk('tok-ada')!.recordTurn(1, cfi: 'epubcfi(/6/4)', progress: 0.3);
    await _start(tester);
    expect(server.puts.single['cfi'], 'epubcfi(/6/4)');
  });

  _appTest('sign-out sends what it can, then deletes', (tester) async {
    await _start(tester);
    final mine = _storeOnDisk('tok-ada')!
      ..recordTurn(1, cfi: 'epubcfi(/6/4)', progress: 0.3);

    await app.read(authControllerProvider.notifier).signOut();
    await _wait(tester, 2);

    expect(
      server.requests.indexOf('PUT /sync'),
      lessThan(server.requests.indexOf('DELETE /auth/session')),
    );
    expect(mine.directory.existsSync(), isFalse);
    expect(tokens.token, '');
  });

  _appTest('sign-out with the server gone still deletes', (tester) async {
    await _start(tester);
    final mine = _storeOnDisk('tok-ada')!
      ..recordTurn(1, cfi: 'epubcfi(/6/4)', progress: 0.3);
    server.down = true;

    Object? failure;
    app.read(authControllerProvider.notifier).signOut().catchError((Object e) {
      failure = e;
    });
    await _wait(tester, 20);

    expect(failure, isNotNull);
    expect(mine.directory.existsSync(), isFalse);
    expect(tokens.token, '');
  });

  _appTest('changing server sends what it can, then deletes', (tester) async {
    await _start(tester);
    final mine = _storeOnDisk('tok-ada')!
      ..recordTurn(1, cfi: 'epubcfi(/6/4)', progress: 0.3);

    app.read(serverUrlProvider.notifier).set('http://other.test');
    await _wait(tester, 5);

    expect(server.puts, hasLength(1));
    expect(mine.directory.existsSync(), isFalse);
  });

  _appTest('a rename that lands after sign-out keeps nothing', (tester) async {
    await _start(tester);
    final mine = _storeOnDisk('tok-ada')!;
    final hold = server.holds['PATCH /auth/me'] = Completer<void>();
    unawaited(app.read(authControllerProvider.notifier).rename('Renamed'));
    await _wait(tester, 1);
    await app.read(authControllerProvider.notifier).signOut();
    hold.complete();
    await _wait(tester, 2);

    expect(mine.directory.existsSync(), isFalse);
    expect(_storeOnDisk(''), isNull);
    expect(app.read(authControllerProvider).status, AuthStatus.signedOut);
  });

  _appTest('the old server\'s shelf never lands on the new one', (
    tester,
  ) async {
    await _start(tester);
    final hold = server.holds['lib.test GET /library'] = Completer<void>();
    unawaited(app.read(libraryControllerProvider.notifier).reload());
    await _wait(tester, 1);

    final before = Map.of(server.books);
    server.books
      ..clear()
      ..[9] = {'id': 9, 'title': 'Solaris', 'author': 'Lem'};
    unawaited(app.read(serverUrlProvider.notifier).set('http://other.test'));
    await _wait(tester, 5);
    server.books.addAll(before);
    hold.complete();
    await _wait(tester, 2);

    final shown = app.read(libraryControllerProvider).value ?? const [];
    expect(shown.map((b) => b.id), [9]);
  });

  _appTest('a book removed from the phone leaves the cache at once', (
    tester,
  ) async {
    await _start(tester);
    await app.read(libraryControllerProvider.notifier).remove(2);
    await _wait(tester, 1);
    final s = _storeOnDisk('tok-ada')!;
    expect(s.readLibrary()!.map((b) => b.id), [1]);
    expect(s.coverFile(2).existsSync(), isFalse);
  });

  group('downloads on the shelf', () {
    final downloaded = find.byIcon(Icons.download_done_rounded);
    final downloading = find.descendant(
      of: find.byType(DownloadBadge),
      matching: find.byType(CircularProgressIndicator),
    );

    Future<void> settle(WidgetTester tester) async {
      for (var i = 0; i < 20; i++) {
        await tester.pump(const Duration(milliseconds: 30));
        await tester.runAsync(() => Future<void>.delayed(Duration.zero));
      }
    }

    Future<void> menu(WidgetTester tester, String item) async {
      await tester.longPress(find.text('Piranesi').first);
      await settle(tester);
      await tester.tap(find.text(item));
      await settle(tester);
    }

    _appTest('download and remove from the menu, the badge following', (
      tester,
    ) async {
      await _start(tester);
      expect(downloaded, findsNothing);

      final hold = server.holds['GET /books/1/file'] = Completer<void>();
      await menu(tester, 'Download');
      expect(downloading, findsOneWidget);

      hold.complete();
      await settle(tester);
      expect(downloading, findsNothing);
      expect(downloaded, findsOneWidget);
      expect(_storeOnDisk('tok-ada')!.downloadedBookIds, [1]);

      await menu(tester, 'Remove download');
      expect(downloaded, findsNothing);
      expect(_storeOnDisk('tok-ada')!.downloadedBookIds, isEmpty);
      expect(find.text('Piranesi'), findsWidgets);
    });

    _appTest('a download that fails says why and leaves no badge', (
      tester,
    ) async {
      await _start(tester);
      server.files[1] = ([1, 2, 3], '');
      await menu(tester, 'Download');
      expect(
        find.text(
          'Could not download “Piranesi”. The file that arrived is damaged.',
        ),
        findsOneWidget,
      );
      expect(downloaded, findsNothing);
      expect(downloading, findsNothing);
    });

    _appTest('inside a series, a failed download uncovers its message', (
      tester,
    ) async {
      server.books[1]!.addAll({'series': 'Halls', 'series_index': 1});
      server.books[2]!.addAll({'series': 'Halls', 'series_index': 2});
      await _start(tester);
      await tester.tap(find.text('Halls').first);
      await _wait(tester, 2);
      final row = find.descendant(
        of: find.byType(DraggableScrollableSheet),
        matching: find.text('Piranesi'),
      );
      await tester.longPress(row);
      await settle(tester);
      await tester.tap(find.text('Download'));
      await settle(tester);
      expect(downloaded, findsOneWidget);
      expect(row, findsOneWidget);

      await tester.longPress(row);
      await settle(tester);
      await tester.tap(find.text('Remove download'));
      await settle(tester);
      expect(downloaded, findsNothing);

      server.down = true;
      await tester.longPress(row);
      await settle(tester);
      await tester.tap(find.text('Download'));
      await settle(tester);
      await _wait(tester, 1);
      expect(row, findsNothing);
      expect(find.textContaining('Could not download'), findsOneWidget);
    });

    _appTest('the badge is there from a cold start with no signal', (
      tester,
    ) async {
      await _start(tester);
      await menu(tester, 'Download');
      server.down = true;
      await _start(tester);
      expect(downloaded, findsOneWidget);
    });
  });
}
