/// Getting a book's file onto the device and keeping it current (LYCM-178).
///
/// No widgets and no Riverpod, so the background transfer (LYCM-179) can run it
/// from its own isolate.
library;

import 'dart:async';
import 'dart:io';

import 'package:flutter/foundation.dart' show debugPrint;

import '../api/client.dart';
import 'epub_check.dart';
import 'offline_store.dart';

/// The transfer finished but what arrived does not open as a book.
class DamagedBookException implements Exception {
  const DamagedBookException();
  @override
  String toString() => 'The file that arrived is damaged.';
}

/// The session this download belonged to ended, or its book was removed.
class DownloadAbandoned implements Exception {
  const DownloadAbandoned();
  @override
  String toString() => 'The download was stopped.';
}

/// Why a download failed, or null when it was the network.
String? downloadFailure(Object error) {
  const noSpace = 28; // ENOSPC
  return switch (error) {
    ApiException(statusCode: 401) => 'You have been signed out.',
    ApiException(statusCode: 404) => 'It is no longer in the library.',
    ApiException(:final message) => 'The library answered: $message',
    FileSystemException(:final osError) =>
      osError?.errorCode == noSpace
          ? 'There is not enough space on this device.'
          : 'It could not be saved on this device.',
    DamagedBookException() || DownloadAbandoned() => '$error',
    _ => null,
  };
}

/// Sizes, times and outcomes only: no tokens, no titles.
void _log(String message) => debugPrint('[lyceum-download] $message');

class BookDownloads {
  BookDownloads({
    required this.store,
    required this.client,
    bool Function()? isCurrent,
    this.onChange,
    this.retryDelays = const [
      Duration(seconds: 4),
      Duration(seconds: 8),
      Duration(seconds: 16),
    ],
    this.stallLimit = const Duration(seconds: 30),
  }) : _isCurrent = isCurrent ?? (() => true);

  final OfflineStore store;
  final LyceumClient client;
  final bool Function() _isCurrent;

  /// A book started or stopped downloading, or its file was removed.
  final void Function()? onChange;

  /// Waits between tries that got nowhere. A try that added bytes starts the
  /// count again.
  final List<Duration> retryDelays;

  /// How long a transfer may go without a byte before it counts as dead. A link
  /// that is up but useless never closes the connection.
  final Duration stallLimit;

  final _running = <int, Future<void>>{};
  final _open = <int, int>{};

  /// Removed while a transfer for them was still running.
  final _unwanted = <int>{};
  Future<void>? _revalidating;

  /// Have the book on disk, downloading it if it is not. Asking twice waits on
  /// the same transfer.
  Future<void> ensure(int id) async {
    // A transfer that was called off still has to end before another starts.
    while (_unwanted.contains(id)) {
      await _running[id]?.catchError((_) {});
    }
    if (store.hasBook(id)) return;
    await _single(id, refresh: false);
  }

  bool isDownloading(int id) =>
      _running.containsKey(id) && !_unwanted.contains(id) && !store.hasBook(id);

  /// Take the file off the device. The book, its place and anything unsent
  /// stay. Does nothing while the reader has it open.
  void remove(int id) {
    if (_open.containsKey(id)) return;
    if (_running.containsKey(id)) _unwanted.add(id);
    store.deleteBookFile(id);
    onChange?.call();
  }

  bool _wanted(int id) => _isCurrent() && !_unwanted.contains(id);

  /// The reader has the book open: a newer file waits until it is closed.
  void opened(int id) {
    if (!_open.containsKey(id)) store.promoteBook(id);
    _open.update(id, (n) => n + 1, ifAbsent: () => 1);
  }

  void closed(int id) {
    final left = (_open[id] ?? 0) - 1;
    if (left > 0) {
      _open[id] = left;
      return;
    }
    _open.remove(id);
    store.promoteBook(id);
  }

  /// Ask whether each downloaded book's file changed, and fetch it again if so.
  /// The folder watcher can replace a book's file under the same id.
  Future<void> revalidate() =>
      _revalidating ??= _revalidateAll().whenComplete(() {
        _revalidating = null;
      });

  Future<void> _revalidateAll() async {
    for (final id in store.downloadedBookIds) {
      if (!_isCurrent()) return;
      // Removed since the pass began; asking would fetch it all over again.
      if (!store.hasBook(id)) continue;
      // Nothing to compare against: the server gave no date for it.
      if (store.bookStamp(id) == '') continue;
      try {
        await _single(id, refresh: true);
      } on ApiException {
        // Its own refusal; the shelf decides whether the book is gone.
        continue;
      } on DamagedBookException {
        continue;
      } on DownloadAbandoned {
        // This book was removed. If the session ended, the loop stops above.
        continue;
      } catch (_) {
        // The network, the disk, or the session. The next refresh asks again.
        return;
      }
    }
  }

  Future<void> _single(int id, {required bool refresh}) {
    final running = _running[id];
    if (running != null) return running;
    final started = _running[id] = _download(id, refresh: refresh).whenComplete(
      () {
        _running.remove(id);
        _unwanted.remove(id);
        onChange?.call();
      },
    );
    onChange?.call();
    return started;
  }

  Future<void> _download(int id, {required bool refresh}) async {
    final clock = Stopwatch()..start();
    // The most this download has had on disk. Measured against that, a server
    // that keeps starting over from zero is not mistaken for progress.
    var best = store.partLength(id);
    var moved = false;
    var fruitless = 0;
    while (true) {
      try {
        final size = await _attempt(id, refresh: refresh);
        if (size != null) {
          _log('done: bytes=$size ms=${clock.elapsedMilliseconds}');
        }
        return;
      } catch (e) {
        final reached = store.partLength(id);
        if (reached > best) {
          best = reached;
          moved = true;
          fruitless = 0;
        }
        final transient =
            e is! ApiException &&
            e is! DamagedBookException &&
            e is! DownloadAbandoned &&
            e is! FileSystemException;
        // With nothing received at all there is no signal to wait out, and the
        // reader should hear so now.
        if (!transient || !moved || fruitless >= retryDelays.length) {
          _log(
            'failed: ${e is ApiException ? 'status=${e.statusCode}' : e.runtimeType} '
            'bytes=$reached ms=${clock.elapsedMilliseconds}',
          );
          rethrow;
        }
        await Future<void>.delayed(retryDelays[fruitless++]);
        if (!_wanted(id)) throw const DownloadAbandoned();
      }
    }
  }

  /// One request. Returns the size, or null if the copy held is still current.
  Future<int?> _attempt(int id, {required bool refresh}) async {
    final stamp = store.partStamp(id);
    var held = store.partLength(id);
    // Bytes that cannot be shown to belong to the file about to be sent could
    // be spliced onto a different one.
    if (stamp == null || stamp.isEmpty) held = 0;

    final since = refresh ? store.bookStamp(id) : null;
    final response = await client.openBookFile(
      id,
      headers: {
        HttpHeaders.acceptEncodingHeader: 'identity',
        if (since != null && since.isNotEmpty)
          HttpHeaders.ifModifiedSinceHeader: since,
        // If-Range: the server sends the rest only if the file is still the one
        // the partial came from, and otherwise all of the new one.
        if (held > 0) ...{
          HttpHeaders.rangeHeader: 'bytes=$held-',
          HttpHeaders.ifRangeHeader: stamp!,
        },
      },
    );
    Future<void> discard() => response.stream.listen(null).cancel();

    if (!_wanted(id)) {
      await discard();
      throw const DownloadAbandoned();
    }
    int? total;
    switch (response.statusCode) {
      case HttpStatus.notModified:
        await discard();
        store.dropPart(id);
        return null;
      case HttpStatus.requestedRangeNotSatisfiable when held > 0:
        // A partial as long as the file. Start over.
        await discard();
        store.dropPart(id);
        return _attempt(id, refresh: refresh);
      case HttpStatus.partialContent:
        final range = RegExp(
          r'^bytes (\d+)-\d+/(\d+)$',
        ).firstMatch(response.headers['content-range'] ?? '');
        if (held == 0 || range == null || int.parse(range[1]!) != held) {
          await discard();
          store.dropPart(id);
          throw const HttpException('Not the range that was asked for');
        }
        total = int.parse(range[2]!);
      case HttpStatus.ok:
        held = 0;
        total = response.contentLength;
        store.startPart(id, response.headers['last-modified'] ?? '');
      default:
        final body = await response.stream.bytesToString().timeout(stallLimit);
        final text = body.trim();
        throw ApiException(
          response.statusCode,
          text.isEmpty || text.length > 200
              ? 'HTTP ${response.statusCode}'
              : text,
        );
    }

    final file = store.partFile(id).openSync(mode: FileMode.writeOnlyAppend);
    var received = held;
    try {
      await for (final chunk in response.stream.timeout(stallLimit)) {
        if (!_wanted(id)) throw const DownloadAbandoned();
        file.writeFromSync(chunk);
        received += chunk.length;
      }
      file.flushSync();
    } finally {
      file.closeSync();
    }
    if (!_wanted(id)) throw const DownloadAbandoned();
    if (total != null && received < total) {
      throw const HttpException('The transfer ended early');
    }
    if ((total != null && received != total) ||
        !opensAsZip(store.partFile(id))) {
      store.dropPart(id);
      throw const DamagedBookException();
    }
    store.installPart(id, hold: _open.containsKey(id));
    return received;
  }
}
