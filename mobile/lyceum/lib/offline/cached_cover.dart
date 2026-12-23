import 'dart:async';
import 'dart:ui' as ui;

import 'package:flutter/foundation.dart';
import 'package:flutter/painting.dart';

import '../api/client.dart';
import 'offline_store.dart';
import 'offline_sync.dart';

/// A cover read from the device, fetched and kept the first time it is shown.
class CachedCover extends ImageProvider<CachedCover> {
  const CachedCover({
    required this.store,
    required this.bookId,
    required this.client,
    required this.revision,
  });

  final OfflineStore store;
  final int bookId;
  final LyceumClient client;

  /// Changes when a cover was replaced, so the old decode is not reused.
  final int revision;

  @override
  Future<CachedCover> obtainKey(ImageConfiguration configuration) =>
      SynchronousFuture(this);

  @override
  ImageStreamCompleter loadImage(
    CachedCover key,
    ImageDecoderCallback decode,
  ) => MultiFrameImageStreamCompleter(codec: _load(key, decode), scale: 1);

  Future<ui.Codec> _load(CachedCover key, ImageDecoderCallback decode) async {
    try {
      final file = store.coverFile(bookId);
      if (file.existsSync()) {
        try {
          return await _decode(file.readAsBytesSync(), decode);
        } catch (_) {
          // Unreadable: drop it and ask again next time.
          store.removeCover(bookId);
          rethrow;
        }
      }
      final r = await client.fetchCover(bookId);
      if (!isImage(r)) {
        throw ApiException(r.statusCode, 'cover ${r.statusCode}');
      }
      store.saveCover(bookId, r.bodyBytes, r.headers['last-modified']);
      return await _decode(r.bodyBytes, decode);
    } catch (_) {
      // Don't remember the failure: the next build should try again.
      scheduleMicrotask(() => PaintingBinding.instance.imageCache.evict(key));
      rethrow;
    }
  }

  Future<ui.Codec> _decode(
    Uint8List bytes,
    ImageDecoderCallback decode,
  ) async => decode(await ui.ImmutableBuffer.fromUint8List(bytes));

  @override
  bool operator ==(Object other) =>
      other is CachedCover &&
      other.store == store &&
      other.bookId == bookId &&
      other.revision == revision;

  @override
  int get hashCode => Object.hash(store, bookId, revision);
}
