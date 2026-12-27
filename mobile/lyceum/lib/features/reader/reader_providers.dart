import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'loopback_server.dart';

const _root = 'assets/reader/';

/// The reader page shipped in the app: the web SPA, built by
/// `make build-web-embedded`. Empty on a checkout that has not built it.
final readerBundleProvider = FutureProvider<ReaderBundle>((ref) async {
  final manifest = await AssetManifest.loadFromAssetBundle(rootBundle);
  return ReaderBundle(
    files: {
      for (final key in manifest.listAssets())
        if (key.startsWith(_root) && !key.endsWith('.gitkeep'))
          key.substring(_root.length),
    },
    read: (path) async =>
        Uint8List.sublistView(await rootBundle.load('$_root$path')),
  );
});

/// One server, and one secret, for as long as the app runs.
final loopbackServerProvider = Provider<LoopbackServer>((ref) {
  final server = LoopbackServer();
  ref.onDispose(server.close);
  return server;
});
