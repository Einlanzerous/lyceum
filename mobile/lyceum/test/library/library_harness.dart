import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:lyceum/api/api_providers.dart';
import 'package:lyceum/api/server_store.dart';
import 'package:lyceum/auth/session_store.dart';
import 'package:lyceum/features/library/library_screen.dart';
import 'package:lyceum/prefs/prefs.dart';
import 'package:lyceum/theme/lyceum_colors.dart';
import 'package:lyceum/theme/lyceum_theme.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../auth/auth_controller_test_support.dart';

/// Window sizes in dp used across the fold tests. `fold` is an unfolded
/// Galaxy Z Fold inner screen, `cover` its folded cover screen.
const phoneSize = Size(390, 844);
const coverSize = Size(360, 780);
const foldSize = Size(673, 841);
const justUnderBreakpoint = Size(599, 800);
const atBreakpoint = Size(600, 800);

/// Fixture shelf: one in-progress, one finished, one untouched, one finished
/// with partial progress (the case that must not count as "reading").
final fixtureBooks = [
  {
    'id': 1,
    'title': 'Piranesi',
    'author': 'Susanna Clarke',
    'progress': 0.54,
    'read_at': '2026-12-01T10:00:00Z',
    'published_year': 2020,
    'description':
        'A man lives alone in a house of endless halls and tides, keeping careful journals of everything he finds.',
  },
  {'id': 2, 'title': 'Dune', 'author': 'Frank Herbert', 'finished': true},
  {'id': 3, 'title': 'Solaris', 'author': 'Stanislaw Lem'},
  {
    'id': 4,
    'title': 'Pale Fire',
    'author': 'Vladimir Nabokov',
    'progress': 0.13,
    'finished': true,
  },
  {'id': 5, 'title': 'Infinite Jest', 'author': 'David Foster Wallace'},
];

bool _fontsLoaded = false;

/// Registers the bundled fonts. `flutter test` otherwise renders everything in
/// the square Ahem test font, whose wide glyphs overflow rows that fit on a
/// device and make screenshots meaningless.
Future<void> loadAppFonts() async {
  if (_fontsLoaded) return;
  for (final (family, file) in [
    ('Archivo', 'assets/fonts/Archivo-Variable.ttf'),
    ('HankenGrotesk', 'assets/fonts/HankenGrotesk-Variable.ttf'),
  ]) {
    final bytes = await File(file).readAsBytes();
    final loader = FontLoader(family)
      ..addFont(Future.value(ByteData.sublistView(bytes)));
    await loader.load();
  }
  // The icon font ships with the SDK, not the app; screenshots only.
  final sdk =
      Platform.environment['FLUTTER_ROOT'] ??
      File(Platform.resolvedExecutable).parent.parent.parent.parent.path;
  for (final candidate in [
    '$sdk/bin/cache/artifacts/material_fonts/MaterialIcons-Regular.otf',
    '${Platform.environment['HOME']}/dev-tools/flutter/bin/cache/artifacts/material_fonts/MaterialIcons-Regular.otf',
  ]) {
    final f = File(candidate);
    if (f.existsSync()) {
      final loader = FontLoader('MaterialIcons')
        ..addFont(Future.value(ByteData.sublistView(f.readAsBytesSync())));
      await loader.load();
      break;
    }
  }
  _fontsLoaded = true;
}

/// Pumps [LibraryScreen] under a router whose other routes are stubs that show
/// their own path, so a test can see what a tap navigated to.
Future<ProviderContainer> pumpLibrary(
  WidgetTester tester, {
  required Size size,
  List<Map<String, Object?>>? books,
  Future<http.Response> Function(http.Request)? handler,
}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);

  SharedPreferences.setMockInitialValues({});
  final sp = await SharedPreferences.getInstance();
  final payload = jsonEncode(books ?? fixtureBooks);
  final container = ProviderContainer(
    overrides: [
      prefsProvider.overrideWithValue(sp),
      tokenStoreProvider.overrideWithValue(FakeTokenStore('lyc_live')),
      initialSessionTokenProvider.overrideWithValue('lyc_live'),
      httpClientProvider.overrideWithValue(
        MockClient((req) async {
          if (handler != null) return handler(req);
          if (req.url.path == '/library') {
            return http.Response(
              payload,
              200,
              headers: {'content-type': 'application/json'},
            );
          }
          if (req.url.path == '/ingest/review') {
            return http.Response(
              '[]',
              200,
              headers: {'content-type': 'application/json'},
            );
          }
          return http.Response('not found', 404);
        }),
      ),
      serverUrlProvider.overrideWith(FixedServerUrl.new),
    ],
  );
  addTearDown(container.dispose);

  final router = GoRouter(
    routes: [
      GoRoute(path: '/', builder: (_, _) => const LibraryScreen()),
      GoRoute(
        path: '/:rest(.*)',
        builder: (_, state) =>
            Scaffold(body: Center(child: Text('ROUTE ${state.uri}'))),
      ),
    ],
  );
  addTearDown(router.dispose);

  await tester.pumpWidget(
    UncontrolledProviderScope(
      container: container,
      child: RepaintBoundary(
        key: shotKey,
        child: MaterialApp.router(
          debugShowCheckedModeBanner: false,
          theme: buildLyceumTheme(LyceumPalette.dark),
          routerConfig: router,
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
  return container;
}

/// A widget test that drains the HTTP client's request timeout before the
/// framework's pending-timer check runs.
void libraryTest(
  String description,
  Future<void> Function(WidgetTester tester) body,
) {
  testWidgets(description, (tester) async {
    await body(tester);
    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(minutes: 5));
  });
}

final shotKey = GlobalKey();

/// Writes the current frame to `$SHOTS_DIR/<name>.png` when SHOTS_DIR is set;
/// otherwise does nothing. Used for the PR screenshots.
Future<void> screenshot(WidgetTester tester, String name) async {
  final dir = Platform.environment['SHOTS_DIR'];
  if (dir == null) return;
  await tester.runAsync(() async {
    final boundary =
        shotKey.currentContext!.findRenderObject()! as RenderRepaintBoundary;
    final image = await boundary.toImage(pixelRatio: 2);
    final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
    await File('$dir/$name.png').writeAsBytes(bytes!.buffer.asUint8List());
  });
}
