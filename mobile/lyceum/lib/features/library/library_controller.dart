import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../api/api_providers.dart';
import '../../api/models.dart';
import '../../api/server_store.dart';
import '../../offline/offline_providers.dart';
import '../../offline/offline_store.dart';
import '../review/review_controller.dart';

/// Loads and refreshes the digital shelf. Rebuilds automatically when the
/// server URL changes (via [lyceumClientProvider]). Books are added on the
/// server via its ingestion pipeline, so there is no in-app upload.
class LibraryController extends AsyncNotifier<List<Book>> {
  /// The last fetch failed and what is on screen is the cached shelf.
  bool _stale = false;
  bool get isStale => _stale;

  /// With a shelf kept on the device it is shown at once and refreshed behind
  /// (LYCM-177).
  @override
  FutureOr<List<Book>> build() {
    _stale = false;
    if (!ref.watch(hasBackendProvider)) return const [];
    ref.watch(lyceumClientProvider);
    ref.watch(shelfStoreProvider);
    final cached = _openStore?.readLibrary();
    if (cached == null) return _fetch();
    Future.microtask(reload);
    return cached;
  }

  /// The store behind the shelf, only while the session still opens it.
  OfflineStore? get _openStore {
    final store = ref.read(shelfStoreProvider);
    return store == ref.read(offlineStoreProvider) ? store : null;
  }

  Future<List<Book>> _fetch() async {
    final books = await ref.read(offlineControllerProvider).fetchShelf();
    // The server answers again. The review queue does not retry by itself, and
    // its link stays hidden until it has loaded (LYCM-175).
    if (ref.mounted &&
        ref.exists(reviewControllerProvider) &&
        ref.read(reviewControllerProvider).hasError) {
      ref.invalidate(reviewControllerProvider);
    }
    return books;
  }

  Future<void> refresh() async {
    // A failed refresh keeps a shelf that is kept on the device anyway.
    if (state is AsyncData && _openStore != null) return reload();
    state = const AsyncLoading();
    final asked = _source;
    final answer = await AsyncValue.guard(_fetch);
    if (ref.mounted && asked == _source) state = answer;
  }

  /// Which server and whose shelf a request was made for. The provider
  /// rebuilds when either moves, and an older answer must not land on top.
  (Object, Object?) get _source =>
      (ref.read(lyceumClientProvider), ref.read(shelfStoreProvider));

  /// Re-fetch the shelf without going through the loading state, so nothing on
  /// screen is torn down. Used when coming back from the reader on the unfolded
  /// layout, where the detail pane should show the progress just made. A failed
  /// fetch leaves the shelf as it was.
  Future<void> reload() async {
    if (!ref.mounted || state.asData == null) return;
    final asked = _source;
    try {
      final books = await _fetch();
      if (!ref.mounted || asked != _source) return;
      _stale = false;
      state = AsyncData(books);
    } catch (_) {
      _stale = true;
    }
  }

  /// Mark a book read/unread, updating the shelf optimistically and rolling back
  /// if the server rejects it.
  Future<void> setFinished(int bookId, bool finished) async {
    final current = state.asData?.value;
    if (current == null) return;
    List<Book> patched(bool value) => [
      for (final b in current)
        if (b.id == bookId) b.copyWith(finished: value) else b,
    ];
    state = AsyncData(patched(finished));
    // With a store the mark is queued first, and only a refusal that will never
    // change undoes it (LYCM-177).
    final sync = ref.read(offlineControllerProvider).sync;
    if (sync != null) {
      if (await sync.markFinished(bookId, finished)) {
        state = AsyncData(patched(!finished));
      } else {
        unawaited(ref.read(offlineControllerProvider).flush());
      }
      return;
    }
    try {
      await ref.read(lyceumClientProvider).setBookFinished(bookId, finished);
    } catch (_) {
      state = AsyncData(patched(!finished));
      rethrow;
    }
  }

  /// Remove a book from the library for good (LYCM-109). The tile is dropped
  /// optimistically and put back at its old place if the server refuses, so a
  /// failed delete doesn't silently lose the book from the shelf.
  Future<void> remove(int bookId) async {
    final current = state.asData?.value;
    if (current == null) return;
    final index = current.indexWhere((b) => b.id == bookId);
    if (index == -1) return;
    final removed = current[index];
    state = AsyncData([
      for (final b in current)
        if (b.id != bookId) b,
    ]);
    try {
      await ref.read(lyceumClientProvider).deleteBook(bookId);
      ref.read(offlineStoreProvider)?.removeBook(bookId);
    } catch (_) {
      // Restore just this book, into whatever the shelf looks like now — a
      // refresh or another removal may have landed while the request was in
      // flight, and putting the whole pre-delete snapshot back would revert it.
      final now = state.asData?.value ?? const <Book>[];
      if (!now.any((b) => b.id == bookId)) {
        state = AsyncData(
          [...now]..insert(index.clamp(0, now.length), removed),
        );
      }
      rethrow;
    }
  }
}

// retry: (_, _) => null disables Riverpod 3's automatic retry-on-failure for
// this provider. Without it, a failed load (unreachable backend) is silently
// retried every ~12s (one client timeout apart), so the shelf oscillates
// loading -> brief error -> loading and the user just sees a perpetual skeleton
// instead of the _ErrorShelf. Making the failure terminal lets the error card —
// which already has a manual retry button, plus pull-to-refresh — show and stay
// (LYCM-54).
final libraryControllerProvider =
    AsyncNotifierProvider<LibraryController, List<Book>>(
      LibraryController.new,
      retry: (_, _) => null,
    );

/// Grid vs list shelf layout (session-scoped, defaults to grid like the web).
class ViewModeController extends Notifier<bool> {
  @override
  bool build() => true; // true = grid

  void toggle() => state = !state;
}

final gridViewProvider = NotifierProvider<ViewModeController, bool>(
  ViewModeController.new,
);
