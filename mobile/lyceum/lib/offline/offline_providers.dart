import 'dart:async';
import 'dart:io';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../api/api_providers.dart';
import '../api/models.dart';
import '../api/server_store.dart';
import '../auth/auth_controller.dart';
import '../auth/session_store.dart';
import 'book_downloads.dart';
import 'offline_store.dart';
import 'offline_sync.dart';

/// The `offline/` directory, resolved in `main()`. Null means nothing is kept
/// on the device and the app behaves as if it had no store.
final offlineRootProvider = Provider<Directory?>((ref) => null);

/// The signed-in user's store on the configured server, or null when nobody is
/// signed in to *that* server.
final offlineStoreProvider = Provider<OfflineStore?>((ref) {
  final root = ref.watch(offlineRootProvider);
  if (root == null) return null;
  final url = ref.watch(serverUrlProvider);
  final (status, server, userId) = ref.watch(
    authControllerProvider.select((a) => (a.status, a.server, a.user?.id)),
  );
  if (status != AuthStatus.signedIn || server != url || userId == null) {
    return null;
  }
  return OfflineStore(root: root, serverUrl: url, userId: userId);
});

/// What the shelf on screen is drawn from. It holds on to the last store when a
/// session ends, so the page behind the signed-out sheet does not blank; it
/// lets go when the server changes, and moves when somebody else signs in.
class ShelfStore extends Notifier<OfflineStore?> {
  @override
  OfflineStore? build() {
    final store = ref.watch(offlineStoreProvider);
    if (store != null || ref.watch(offlineRootProvider) == null) return store;
    final url = ref.watch(serverUrlProvider);
    final previous = stateOrNull;
    return previous?.serverUrl == url ? previous : null;
  }
}

final shelfStoreProvider = NotifierProvider<ShelfStore, OfflineStore?>(
  ShelfStore.new,
);

/// Bumped when a cached cover changed on the server, so it is drawn again.
class CoverRevision extends Notifier<int> {
  @override
  int build() => 0;
  void bump() => state++;
}

final coverRevisionProvider = NotifierProvider<CoverRevision, int>(
  CoverRevision.new,
);

/// The signed-in user's downloads. One instance per store, so two screens asking
/// for a book share one transfer. A session ending stops whatever is running.
final bookDownloadsProvider = Provider<BookDownloads?>((ref) {
  final store = ref.watch(offlineStoreProvider);
  if (store == null) return null;
  var live = true;
  ref.onDispose(() => live = false);
  return BookDownloads(
    store: store,
    client: ref.watch(lyceumClientProvider),
    isCurrent: () => live,
    // Not at once: opening a book asks for it while widgets are being built.
    onChange: () => scheduleMicrotask(() {
      if (live) ref.read(_downloadChangesProvider.notifier).bump();
    }),
  );
});

class _DownloadChanges extends Notifier<int> {
  @override
  int build() => 0;
  void bump() => state++;
}

final _downloadChangesProvider = NotifierProvider<_DownloadChanges, int>(
  _DownloadChanges.new,
);

enum DownloadState { none, downloading, downloaded }

/// Where one book stands, read from the disk each time a download changes.
final downloadStateProvider = Provider.autoDispose.family<DownloadState, int>((
  ref,
  id,
) {
  ref.watch(_downloadChangesProvider);
  final downloads = ref.watch(bookDownloadsProvider);
  if (downloads == null) return DownloadState.none;
  if (downloads.store.hasBook(id)) return DownloadState.downloaded;
  return downloads.isDownloading(id)
      ? DownloadState.downloading
      : DownloadState.none;
});

/// Drives [OfflineSync] for whoever is signed in: single flight, and a backoff
/// timer while the app is open with something unsent. Nothing is sent while it
/// is closed; it goes on the next open.
class OfflineController {
  OfflineController(this._ref);
  final Ref _ref;

  static const firstRetry = Duration(seconds: 5);
  static const longestRetry = Duration(minutes: 5);

  /// How long leaving a server or signing out waits for the last send.
  static const partingBudget = Duration(seconds: 3);

  Timer? _timer;
  Duration _delay = firstRetry;
  Future<void>? _flushing;
  bool _paused = false;

  OfflineSync? get sync {
    final store = _ref.read(offlineStoreProvider);
    if (store == null) return null;
    final token = _ref.read(sessionTokenProvider);
    return OfflineSync(
      store: store,
      client: _ref.read(lyceumClientProvider),
      isCurrent: () =>
          _ref.read(offlineStoreProvider) == store &&
          _ref.read(sessionTokenProvider) == token,
    );
  }

  Future<void> flush() {
    final running = _flushing;
    if (running != null) return running;
    // Asked from a screen on its way out, the app may be going too.
    if (!_ref.mounted) return Future.value();
    final active = sync;
    if (active == null) return Future.value();
    _timer?.cancel();
    return _flushing = active.flush().then((_) {}).whenComplete(() {
      _flushing = null;
      _schedule();
    });
  }

  void _schedule() {
    _timer?.cancel();
    if (_paused || !_ref.mounted || !(sync?.store.hasUnsent ?? false)) {
      _delay = firstRetry;
      return;
    }
    _timer = Timer(_delay, flush);
    final next = _delay * 2;
    _delay = next > longestRetry ? longestRetry : next;
  }

  void pause() {
    _paused = true;
    _timer?.cancel();
  }

  Future<void> resume() {
    _paused = false;
    _delay = firstRetry;
    return flush();
  }

  /// One try at sending the queue while the credential still works.
  Future<void> flushBeforeLeaving() async {
    _timer?.cancel();
    final active = sync;
    if (active == null || !active.store.hasUnsent) return;
    try {
      await _ref
          .read(authClientProvider)
          .suppressUnauthorized(() => active.flush().timeout(partingBudget));
    } catch (_) {
      // One try is all it gets.
    }
  }

  /// The server address is about to change: what was kept for it goes.
  Future<void> leaveServer(String serverUrl) async {
    final root = _ref.read(offlineRootProvider);
    if (root == null || serverUrl.isEmpty) return;
    await flushBeforeLeaving();
    OfflineStore.wipeServer(root, serverUrl);
  }

  /// Fetch the shelf, keeping it for next time. The resume points and covers
  /// are brought up to date behind it.
  Future<List<Book>> fetchShelf() async {
    final active = sync;
    if (active == null) return _ref.read(lyceumClientProvider).listLibrary();
    final books = await active.fetchShelf();
    unawaited(_afterShelf(active, books));
    return books;
  }

  Future<void> _afterShelf(OfflineSync active, List<Book> books) async {
    try {
      await flush();
      await active.refreshResumePoints(books);
      if (await active.revalidateCovers()) {
        _ref.read(coverRevisionProvider.notifier).bump();
      }
      if (active.store == _ref.read(offlineStoreProvider)) {
        await _ref.read(bookDownloadsProvider)?.revalidate();
      }
    } catch (_) {
      // Upkeep only; the next refresh does it again. Also covers the app
      // being torn down underneath this.
    }
  }

  void dispose() => _timer?.cancel();
}

final offlineControllerProvider = Provider<OfflineController>((ref) {
  final controller = OfflineController(ref);
  ref.onDispose(controller.dispose);
  return controller;
});
