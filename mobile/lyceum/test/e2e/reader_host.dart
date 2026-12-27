// Runs the app's side of the reader (store, download, queue, loopback server)
// with no phone, so Playwright can drive the bundled page in a browser
// (web/e2e/bundled.spec.ts, LYCM-178). Not a test by itself: the name keeps it
// out of `flutter test`. See web/e2e/README.md for how to run it.
import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:lyceum/api/client.dart';
import 'package:lyceum/api/models.dart';
import 'package:lyceum/features/reader/loopback_server.dart';
import 'package:lyceum/offline/book_downloads.dart';
import 'package:lyceum/offline/offline_store.dart';
import 'package:lyceum/offline/offline_sync.dart';

void main() {
  test('reader host', () async {
    final env = Platform.environment;
    final url = env['LYCEUM_E2E_SERVER']!;
    final id = int.parse(env['LYCEUM_E2E_BOOK_ID']!);
    // Written once the page can be opened; delete it to stop.
    final ready = File(env['LYCEUM_E2E_READY']!);

    final root = Directory.systemTemp.createTempSync('lyceum-e2e');
    final client = LyceumClient(
      baseUrl: url,
      deviceId: 'e2e-phone',
      httpClient: http.Client(),
    );
    final store = OfflineStore(root: root, serverUrl: url, userId: 1)
      ..unlock(
        const Account(id: 1, email: '', displayName: 'E2E', isOwner: true),
        '',
      );
    final sync = OfflineSync(store: store, client: client);
    await sync.fetchShelf();
    await BookDownloads(store: store, client: client).ensure(id);

    final built = Directory('assets/reader');
    final server = LoopbackServer(preferredPort: 0);
    final origin = await server.open(
      ReaderBundle(
        files: {
          for (final f in built.listSync(recursive: true).whereType<File>())
            f.path.substring(built.path.length + 1),
        },
        read: (path) => File('${built.path}/$path').readAsBytes(),
      ),
      ReaderSession(
        store: store,
        sync: sync,
        flush: () => unawaited(sync.flush()),
      ),
    );
    ready.writeAsStringSync(
      jsonEncode({
        'origin': origin,
        'cookie': LoopbackServer.cookieName,
        'secret': server.secret,
      }),
    );
    while (ready.existsSync()) {
      await Future<void>.delayed(const Duration(milliseconds: 200));
    }
    await server.close();
    root.deleteSync(recursive: true);
  }, timeout: const Timeout(Duration(minutes: 15)));
}
