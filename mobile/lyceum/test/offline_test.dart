// With no signal the app must say it cannot reach the server, not spin
// (LYCM-172). "Airplane mode" is a transport that fails at once; "no signal" is
// one that never answers.
import 'dart:async';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:lyceum/api/api_providers.dart';
import 'package:lyceum/app.dart';
import 'package:lyceum/auth/session_store.dart';
import 'package:lyceum/features/reader/loopback_server.dart';
import 'package:lyceum/features/reader/reader_providers.dart';
import 'package:lyceum/features/reader/reader_screen.dart';
import 'package:lyceum/offline/offline_providers.dart';
import 'package:lyceum/offline/offline_store.dart';
import 'package:lyceum/prefs/prefs.dart';
import 'package:lyceum/theme/lyceum_colors.dart';
import 'package:lyceum/theme/lyceum_theme.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:webview_flutter_platform_interface/webview_flutter_platform_interface.dart';

import 'auth/auth_controller_test_support.dart';
import 'library/library_harness.dart';
import 'offline/fake_server.dart';

const _cantReach = "Can't reach the library";

Future<http.Response> _airplane(http.Request req) async =>
    throw http.ClientException('Failed host lookup', req.url);

Future<http.Response> _noSignal(http.Request req) =>
    Completer<http.Response>().future;

/// The server as it answers once the phone is back in range.
Future<http.Response> _online(http.Request req) async => switch (req.url.path) {
  '/healthz' => http.Response('ok', 200),
  '/auth/me' => http.Response(
    '{"id":1,"email":"a@b.c","display_name":"Ada","is_owner":true}',
    200,
  ),
  _ => http.Response('[]', 200),
};

Future<void> _pump(
  WidgetTester tester,
  Widget child,
  Future<http.Response> Function(http.Request) handler,
) async {
  SharedPreferences.setMockInitialValues({
    'lyceum.server_url': 'http://lib.test',
  });
  final prefs = await SharedPreferences.getInstance();
  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        prefsProvider.overrideWithValue(prefs),
        tokenStoreProvider.overrideWithValue(FakeTokenStore('lyc_live')),
        initialSessionTokenProvider.overrideWithValue('lyc_live'),
        httpClientProvider.overrideWithValue(MockClient(handler)),
      ],
      child: child,
    ),
  );
}

/// Lets fake time pass a second at a time, so chained timers all get to fire.
Future<void> _wait(WidgetTester tester, int seconds) async {
  for (var i = 0; i < seconds; i++) {
    await tester.pump(const Duration(seconds: 1));
  }
}

/// Lets a chain of answers through without time passing to speak of. The end of
/// an `await for` waits on a future outside the fake clock, hence the real turns.
Future<void> _settle(WidgetTester tester) async {
  for (var i = 0; i < 20; i++) {
    await tester.pump(const Duration(milliseconds: 1));
    await tester.runAsync(() => Future<void>.delayed(Duration.zero));
  }
}

Future<void> _drain(WidgetTester tester) async {
  await tester.pumpWidget(const SizedBox());
  await tester.pump(const Duration(minutes: 5));
}

Widget _reader() => MaterialApp(
  debugShowCheckedModeBanner: false,
  theme: buildLyceumTheme(LyceumPalette.dark),
  home: const ReaderScreen(bookId: 1),
);

void main() {
  late _FakeWebViewPlatform webView;

  setUpAll(loadAppFonts);

  setUp(() {
    webView = _FakeWebViewPlatform();
    WebViewPlatform.instance = webView;
  });

  testWidgets('cold start in airplane mode reaches the message', (
    tester,
  ) async {
    await _pump(tester, const LyceumApp(), _airplane);
    await _wait(tester, 2);

    expect(find.text(_cantReach), findsOneWidget);
    expect(find.text('Try again'), findsOneWidget);
    await _drain(tester);
  });

  testWidgets('cold start with no signal reaches the message in 25s', (
    tester,
  ) async {
    await _pump(tester, const LyceumApp(), _noSignal);
    await _wait(tester, 25);

    expect(find.text(_cantReach), findsOneWidget);
    await _drain(tester);
  });

  testWidgets('Try again signs back in once the server answers', (
    tester,
  ) async {
    var handler = _airplane;
    await _pump(tester, const LyceumApp(), (req) => handler(req));
    await _wait(tester, 2);

    handler = _online;
    await tester.tap(find.text('Try again'));
    await _wait(tester, 2);

    expect(find.text(_cantReach), findsNothing);
    // The avatar letter comes from the account the boot could not fetch.
    expect(find.text('A'), findsOneWidget);
    await _drain(tester);
  });

  for (final (name, handler) in [
    ('in airplane mode', _airplane),
    ('with no signal', _noSignal),
  ]) {
    testWidgets('opening a book $name reaches the message', (tester) async {
      await _pump(tester, _reader(), handler);
      await _wait(tester, 13);

      expect(find.text(_cantReach), findsOneWidget);
      expect(find.text('Retry'), findsOneWidget);
      expect(find.text('Library'), findsOneWidget);
      expect(find.text('Finding your place…'), findsNothing);
      await _drain(tester);
    });
  }

  group('the reader', () {
    late Directory root;
    late FakeServer server;
    setUp(() {
      root = tempRoot();
      server = FakeServer();
    });
    tearDown(() => root.deleteSync(recursive: true));

    Future<void> open(WidgetTester tester, {bool built = true}) async {
      SharedPreferences.setMockInitialValues({
        'lyceum.server_url': 'http://lib.test',
      });
      final prefs = await SharedPreferences.getInstance();
      await tester.pumpWidget(
        ProviderScope(
          key: UniqueKey(),
          overrides: [
            prefsProvider.overrideWithValue(prefs),
            tokenStoreProvider.overrideWithValue(FakeTokenStore('tok-ada')),
            initialSessionTokenProvider.overrideWithValue('tok-ada'),
            httpClientProvider.overrideWithValue(server.transport),
            offlineRootProvider.overrideWithValue(root),
            loopbackServerProvider.overrideWithValue(_FakeLoopback()),
            readerBundleProvider.overrideWith(
              (ref) => ReaderBundle(
                files: {if (built) 'index.html'},
                read: (_) async => Uint8List(0),
              ),
            ),
          ],
          child: _reader(),
        ),
      );
      await _settle(tester);
    }

    testWidgets('downloads the book, then loads the page from the device', (
      tester,
    ) async {
      await open(tester);
      expect(webView.urls, ['http://127.0.0.1:41780/reader/1']);
      expect(webView.cookies.single.domain, '127.0.0.1');
      expect(webView.cleared, 1);
      expect(
        OfflineStore.unlocked(root, 'http://lib.test', 'tok-ada')!.hasBook(1),
        isTrue,
      );

      // Next time, with nothing answering at all, it does not even wait.
      server.silent = true;
      server.requests.clear();
      await open(tester);
      expect(webView.loads, 2);
      expect(server.requests.where((r) => r.endsWith('/file')), isEmpty);
      await _drain(tester);
    });

    testWidgets('a book not on the device and no signal: says so', (
      tester,
    ) async {
      await open(tester);
      server.down = true;
      OfflineStore.unlocked(
        root,
        'http://lib.test',
        'tok-ada',
      )!.bookFile(1).deleteSync();
      await open(tester);
      expect(find.text(_cantReach), findsOneWidget);
      expect(webView.loads, 1);

      server.down = false;
      await tester.tap(find.text('Retry'));
      await _settle(tester);
      expect(webView.loads, 2);
      await _drain(tester);
    });

    testWidgets('a deleted book and a damaged one are not a lost signal', (
      tester,
    ) async {
      server.files.remove(1);
      await open(tester);
      expect(find.text("This book won't open"), findsOneWidget);
      expect(find.text('It is no longer in the library.'), findsOneWidget);

      server.files[1] = ([1, 2, 3], '');
      await tester.tap(find.text('Retry'));
      await _settle(tester);
      expect(find.text('The file that arrived is damaged.'), findsOneWidget);
      expect(find.text(_cantReach), findsNothing);
      await _drain(tester);
    });

    testWidgets('a build without its reader page says so', (tester) async {
      await open(tester, built: false);
      expect(find.textContaining('missing its reader page'), findsOneWidget);
      expect(webView.loads, 0);
      await _drain(tester);
    });

    testWidgets('a page load that stalls gives up, and Retry loads it again', (
      tester,
    ) async {
      await open(tester);

      // Progress keeps a slow load alive…
      await _wait(tester, 20);
      webView.delegate!.onProgress!(40);
      await _wait(tester, 20);
      expect(find.text("This book won't open"), findsNothing);

      // …silence does not.
      await _wait(tester, 11);
      expect(find.text("This book won't open"), findsOneWidget);

      await tester.tap(find.text('Retry'));
      await _settle(tester);
      expect(webView.loads, 2);
      webView.delegate!.onPageFinished!('http://127.0.0.1:41780/reader/1');
      await _wait(tester, 40);
      expect(find.text("This book won't open"), findsNothing);
      expect(find.text('Finding your place…'), findsNothing);
      await _drain(tester);
    });

    testWidgets('only its own origin may be navigated to', (tester) async {
      await open(tester);
      Future<NavigationDecision> go(String url) async =>
          webView.delegate!.onNavigation!(
            NavigationRequest(url: url, isMainFrame: false),
          );
      expect(
        await go('http://127.0.0.1:41780/assets/a.js'),
        NavigationDecision.navigate,
      );
      for (final url in [
        'http://127.0.0.1:417800/x',
        'http://127.0.0.1:41780.example.com/x',
        'http://lib.test/reader/1',
      ]) {
        expect(await go(url), NavigationDecision.prevent, reason: url);
      }
      await _drain(tester);
    });
  });
}

class _FakeLoopback extends LoopbackServer {
  @override
  Future<String> open(ReaderBundle bundle, ReaderSession session) async =>
      'http://127.0.0.1:41780';
}

// --- A WebView that records what it was asked to do and answers nothing ------

class _FakeWebViewPlatform extends WebViewPlatform {
  final urls = <String>[];
  final cookies = <WebViewCookie>[];
  int cleared = 0;
  int get loads => urls.length;
  _FakeDelegate? delegate;

  @override
  PlatformWebViewCookieManager createPlatformCookieManager(
    PlatformWebViewCookieManagerCreationParams params,
  ) => _FakeCookies(this, params);

  @override
  PlatformWebViewController createPlatformWebViewController(
    PlatformWebViewControllerCreationParams params,
  ) => _FakeController(this, params);

  @override
  PlatformNavigationDelegate createPlatformNavigationDelegate(
    PlatformNavigationDelegateCreationParams params,
  ) => delegate = _FakeDelegate(params);

  @override
  PlatformWebViewWidget createPlatformWebViewWidget(
    PlatformWebViewWidgetCreationParams params,
  ) => _FakeWidget(params);
}

class _FakeController extends PlatformWebViewController {
  _FakeController(this.platform, super.params) : super.implementation();
  final _FakeWebViewPlatform platform;

  @override
  Future<void> setJavaScriptMode(JavaScriptMode javaScriptMode) async {}

  @override
  Future<void> setOnConsoleMessage(
    void Function(JavaScriptConsoleMessage) onConsoleMessage,
  ) async {}

  @override
  Future<void> setBackgroundColor(Color color) async {}

  @override
  Future<void> setPlatformNavigationDelegate(
    PlatformNavigationDelegate handler,
  ) async {}

  @override
  Future<void> addJavaScriptChannel(JavaScriptChannelParams params) async {}

  @override
  Future<void> loadRequest(LoadRequestParams params) async =>
      platform.urls.add('${params.uri}');

  @override
  Future<void> clearLocalStorage() async => platform.cleared++;

  @override
  Future<void> runJavaScript(String javaScript) async {}
}

class _FakeCookies extends PlatformWebViewCookieManager {
  _FakeCookies(this.platform, super.params) : super.implementation();
  final _FakeWebViewPlatform platform;

  @override
  Future<bool> clearCookies() async => false;

  @override
  Future<void> setCookie(WebViewCookie cookie) async =>
      platform.cookies.add(cookie);
}

class _FakeDelegate extends PlatformNavigationDelegate {
  _FakeDelegate(super.params) : super.implementation();
  PageEventCallback? onPageFinished;
  ProgressCallback? onProgress;
  WebResourceErrorCallback? onError;
  NavigationRequestCallback? onNavigation;

  @override
  Future<void> setOnPageStarted(PageEventCallback onPageStarted) async {}

  @override
  Future<void> setOnPageFinished(PageEventCallback callback) async =>
      onPageFinished = callback;

  @override
  Future<void> setOnProgress(ProgressCallback callback) async =>
      onProgress = callback;

  @override
  Future<void> setOnWebResourceError(WebResourceErrorCallback callback) async =>
      onError = callback;

  @override
  Future<void> setOnNavigationRequest(
    NavigationRequestCallback callback,
  ) async => onNavigation = callback;
}

class _FakeWidget extends PlatformWebViewWidget {
  _FakeWidget(super.params) : super.implementation();

  @override
  Widget build(BuildContext context) => const SizedBox.expand();
}
