import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:webview_flutter/webview_flutter.dart';

import '../../api/client.dart';
import '../../api/device.dart';
import '../../auth/auth_controller.dart';
import '../../offline/book_downloads.dart';
import '../../offline/offline_providers.dart';
import '../../prefs/prefs.dart';
import '../../prefs/reading_font.dart';
import '../../prefs/theme_controller.dart';
import '../../theme/lyceum_colors.dart';
import '../../widgets/unreachable.dart';
import 'loopback_server.dart';
import 'reader_bridge.dart';
import 'reader_providers.dart';

/// Set once the WebView has been cleared of what the server's own page kept in
/// it, the session token included, before the reader was bundled (LYCM-178).
const _kWebViewCleared = 'lyceum.reader_webview_cleared';

/// Full-screen reader. The web SPA's epub.js reader page, bundled in the app
/// and served to a WebView from the device by [LoopbackServer], so a book reads
/// the same with no signal and its EPUB-CFIs stay identical to the web
/// reader's. Opening a book downloads it. The app's theme and reading font are
/// pushed into the page's localStorage so it matches the native app.
class ReaderScreen extends ConsumerStatefulWidget {
  const ReaderScreen({super.key, required this.bookId});
  final int bookId;

  @override
  ConsumerState<ReaderScreen> createState() => _ReaderScreenState();
}

class _ReaderScreenState extends ConsumerState<ReaderScreen> {
  late final WebViewController _controller;

  /// Where the page is served from, once it is.
  String? _origin;
  late final String _deviceId;
  bool _loading = true;
  String? _error;

  /// The error is that the server could not be reached, not that this book
  /// would not load.
  bool _unreachable = false;

  /// A WebView never gives up on a page that goes quiet, so this does: it is
  /// restarted by every sign of progress and fires only on silence.
  static const _stallLimit = Duration(seconds: 30);
  Timer? _stall;
  late final OfflineController _offline;

  /// What this screen has marked open, to be let go when it closes.
  BookDownloads? _reading;

  @override
  void initState() {
    super.initState();
    _offline = ref.read(offlineControllerProvider);
    _deviceId = ref.read(deviceIdProvider);
    final dark = ref.read(themeControllerProvider) == LyceumThemeMode.dark;
    final font = ref.read(readingFontProvider);

    _controller = WebViewController()
      ..setJavaScriptMode(JavaScriptMode.unrestricted)
      // The page is the SPA, and anything it throws is otherwise invisible from
      // out here — a rejected promise reads as a book that is merely slow.
      ..setOnConsoleMessage(
        (msg) =>
            debugPrint('[lyceum-reader] ${msg.level.name}: ${msg.message}'),
      )
      ..setBackgroundColor(
        dark ? const Color(0xFF171717) : const Color(0xFFF7F5F0),
      )
      ..setNavigationDelegate(
        NavigationDelegate(
          // Inject the app's theme/font into the reader's localStorage as early
          // as possible (before the SPA's deferred module script runs), so the
          // book renders in the right theme WITHOUT a reload. A reload here
          // would spawn a second epub.js init whose pre-locations `relocate`
          // saves progress=0 and clobbers the real sync position. The same
          // injection also installs a hook that routes the SPA's own "Library"
          // pill back to the NATIVE library (see [_injectBridge]).
          onPageStarted: (_) => _injectBridge(dark, font),
          onProgress: (_) {
            if (_stall?.isActive ?? false) _watchForStall();
          },
          onPageFinished: (_) {
            _injectBridge(dark, font); // belt-and-suspenders for next open
            _stall?.cancel();
            if (mounted) setState(() => _loading = false);
          },
          onWebResourceError: (err) {
            // Ignore sub-resource errors; only surface main-frame failures.
            if (err.isForMainFrame ?? true) {
              _fail(err.description);
            }
          },
          onNavigationRequest: (req) {
            final url = req.url;
            final ours = _origin != null && url.startsWith('$_origin/');
            final allowed =
                ours ||
                url.startsWith('blob:') ||
                url.startsWith('data:') ||
                url.startsWith('about:');
            if (!allowed) return NavigationDecision.prevent;
            // A main-frame navigation away from the reader page (e.g. tapping
            // the page's own "Library" pill) returns to the NATIVE library
            // instead of loading the web shelf inside the WebView. Sub-resource
            // and iframe loads (book content, assets) are not main-frame.
            if (req.isMainFrame && ours) {
              final path = Uri.parse(url).path;
              if (!path.startsWith('/reader')) {
                Future.microtask(() {
                  if (mounted) context.go('/');
                });
                return NavigationDecision.prevent;
              }
            }
            return NavigationDecision.navigate;
          },
        ),
      )
      // The reader's "Library" pill is a Vue client-side route change
      // (history.pushState), which does NOT fire onNavigationRequest. This
      // channel lets the injected hook tell us the SPA left /reader so we can
      // pop back to the native library instead of showing the web shelf inside
      // the WebView.
      ..addJavaScriptChannel(
        'LyceumNav',
        onMessageReceived: (_) {
          if (mounted) context.go('/');
        },
      );
    _open();
  }

  /// Have the book on the device, then load the reader page over it. With the
  /// book already there, nothing here waits on the network.
  Future<void> _open() async {
    final id = widget.bookId;
    try {
      final bundle = await ref.read(readerBundleProvider.future);
      if (!mounted) return;
      if (!bundle.isBuilt) {
        return _fail('This build of the app is missing its reader page.');
      }

      // A start that could not reach the server does not know whose shelf this
      // is yet.
      if (ref.read(offlineStoreProvider) == null) {
        await ref.read(authControllerProvider.notifier).load();
        if (!mounted) return;
      }
      final downloads = ref.read(bookDownloadsProvider);
      final sync = _offline.sync;
      if (downloads == null || sync == null) {
        return _fail('The app has nowhere to keep this book.');
      }

      await downloads.ensure(id);
      if (!mounted) return;
      if (_reading == null) {
        downloads.opened(id);
        _reading = downloads;
      }

      final server = ref.read(loopbackServerProvider);
      final origin = _origin = await server.open(
        bundle,
        ReaderSession(
          store: downloads.store,
          sync: sync,
          flush: () => unawaited(_offline.flush()),
        ),
      );
      await _admit(server);
      if (!mounted) return;
      _watchForStall();
      await _controller.loadRequest(Uri.parse('$origin/reader/$id'));
    } on ApiException catch (e) {
      _fail(switch (e.statusCode) {
        401 => 'You have been signed out.',
        404 => 'It is no longer in the library.',
        _ => 'The library answered: ${e.message}',
      });
    } on FileSystemException catch (e) {
      const noSpace = 28; // ENOSPC
      _fail(
        e.osError?.errorCode == noSpace
            ? 'There is not enough space on this device.'
            : 'It could not be saved on this device.',
      );
    } on DamagedBookException catch (e) {
      _fail('$e');
    } on DownloadAbandoned catch (e) {
      _fail('$e');
    } on PlatformException catch (e) {
      _fail(e.message ?? e.code);
    } catch (e) {
      // What is left is the network: refused, dropped, or silent.
      debugPrint('[lyceum-reader] could not open: ${e.runtimeType}');
      _fail(kUnreachableBody, unreachable: true);
    }
  }

  /// Give the WebView the secret the loopback server asks for.
  Future<void> _admit(LoopbackServer server) async {
    final cookies = WebViewCookieManager();
    final prefs = ref.read(prefsProvider);
    if (prefs.getBool(_kWebViewCleared) != true) {
      await _controller.clearLocalStorage();
      await cookies.clearCookies();
      await prefs.setBool(_kWebViewCleared, true);
    }
    await cookies.setCookie(
      WebViewCookie(
        name: LoopbackServer.cookieName,
        value: server.secret,
        domain: '127.0.0.1',
      ),
    );
  }

  void _watchForStall() {
    _stall?.cancel();
    _stall = Timer(_stallLimit, () => _fail('The reader did not start.'));
  }

  void _fail(String message, {bool unreachable = false}) {
    _stall?.cancel();
    if (!mounted) return;
    setState(() {
      _error = message;
      _unreachable = unreachable;
      _loading = false;
    });
  }

  void _retry() {
    setState(() {
      _error = null;
      _loading = true;
    });
    _open();
  }

  @override
  void dispose() {
    _stall?.cancel();
    _reading?.closed(widget.bookId);
    // Leaving the reader is one of the moments the queue goes (LYCM-177).
    Future.microtask(_offline.flush);
    // The WebView/epub.js page can flip the Activity into an immersive mode
    // that hides the status bar; restore the normal system bars so the native
    // library/settings screens keep their safe-area insets.
    SystemChrome.setEnabledSystemUIMode(
      SystemUiMode.edgeToEdge,
      overlays: SystemUiOverlay.values,
    );
    super.dispose();
  }

  Future<void> _injectBridge(bool dark, ReadingFont font) async {
    try {
      await _controller.runJavaScript(
        readerBootstrapScript(deviceId: _deviceId, dark: dark, font: font),
      );
    } catch (_) {
      // localStorage not ready yet on this callback — the onPageFinished pass
      // (or the next open) will set it.
    }
  }

  @override
  Widget build(BuildContext context) {
    final lyc = context.lyc;
    return Scaffold(
      backgroundColor: lyc.bg,
      // The app is edge-to-edge (main.dart), so without this the WebView runs
      // behind the status and navigation bars. The WebView reports
      // env(safe-area-inset-*) as 0, so the page cannot avoid them itself: the
      // host insets the whole page instead (the design draws the status bar
      // above the reader too). The Scaffold colour fills the bar areas.
      body: SafeArea(
        child: Stack(
          children: [
            if (_error == null) WebViewWidget(controller: _controller),
            if (_loading && _error == null)
              _Overlay(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    SizedBox(
                      width: 26,
                      height: 26,
                      child: CircularProgressIndicator(
                        strokeWidth: 2.5,
                        color: lyc.brass,
                      ),
                    ),
                    const SizedBox(height: 16),
                    Text(
                      'Finding your place…',
                      style: TextStyle(color: lyc.muted, fontSize: 13.5),
                    ),
                  ],
                ),
              ),
            if (_error != null)
              _Overlay(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(
                      _unreachable
                          ? Icons.cloud_off_outlined
                          : Icons.error_outline,
                      color: lyc.error,
                      size: 32,
                    ),
                    const SizedBox(height: 12),
                    Text(
                      _unreachable ? kUnreachableTitle : "This book won't open",
                      style: Theme.of(context).textTheme.titleMedium,
                    ),
                    const SizedBox(height: 6),
                    Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 40),
                      child: Text(
                        _unreachable ? kUnreachableBody : _error!,
                        textAlign: TextAlign.center,
                        maxLines: 3,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(fontSize: 12.5, color: lyc.muted),
                      ),
                    ),
                    const SizedBox(height: 18),
                    Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        OutlinedButton(
                          onPressed: () => context.go('/'),
                          child: const Text('Library'),
                        ),
                        const SizedBox(width: 10),
                        FilledButton(
                          onPressed: _retry,
                          child: const Text('Retry'),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _Overlay extends StatelessWidget {
  const _Overlay({required this.child});
  final Widget child;
  @override
  Widget build(BuildContext context) {
    return Positioned.fill(
      child: ColoredBox(
        color: context.lyc.bg,
        child: Center(child: child),
      ),
    );
  }
}
