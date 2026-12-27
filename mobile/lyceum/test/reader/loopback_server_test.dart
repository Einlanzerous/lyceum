// The server inside the app that the reader page is fed from (LYCM-178), over
// a real socket.
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:lyceum/api/models.dart';
import 'package:lyceum/features/reader/loopback_server.dart';
import 'package:lyceum/offline/offline_store.dart';
import 'package:lyceum/offline/offline_sync.dart';

import '../offline/fake_server.dart';

const _cfi = 'epubcfi(/6/4!/4/2:0)';

void main() {
  late Directory root;
  late FakeServer remote;
  late OfflineStore store;
  late LoopbackServer server;
  late String origin;
  late HttpClient http;
  var flushes = 0;

  final bundle = ReaderBundle(
    files: {'index.html', 'assets/app.js'},
    read: (path) async => Uint8List.fromList(utf8.encode('<$path>')),
  );

  Future<(int, String, HttpHeaders)> ask(
    String method,
    String path, {
    Object? body,
    String? secret,
  }) async {
    final req = await http.openUrl(method, Uri.parse('$origin$path'));
    final value = secret ?? server.secret;
    if (value.isNotEmpty) {
      req.cookies.add(Cookie(LoopbackServer.cookieName, value));
    }
    if (body != null) req.write(body is String ? body : jsonEncode(body));
    final res = await req.close();
    final bytes = await res.expand((b) => b).toList();
    return (res.statusCode, latin1.decode(bytes), res.headers);
  }

  Map<String, Object?> turn({Object? progress = 0.5}) => {
    'book_id': 1,
    'device_id': 'page',
    'cfi': _cfi,
    'progress': progress,
    'updated_at': '2026-12-20T10:00:00.000Z',
  };

  setUp(() async {
    root = tempRoot();
    remote = FakeServer();
    flushes = 0;
    store = OfflineStore(root: root, serverUrl: 'http://lib.test', userId: 1)
      ..unlock(
        const Account(id: 1, email: 'a@b', displayName: 'Ada', isOwner: true),
        'tok-ada',
      )
      ..saveLibrary('[{"id":1,"title":"Piranesi","author":"Clarke"}]');
    store.bookFile(1).writeAsBytesSync(fakeEpub());
    server = LoopbackServer(preferredPort: 0);
    http = HttpClient();
    origin = await server.open(
      bundle,
      ReaderSession(
        store: store,
        sync: OfflineSync(store: store, client: remote.client()),
        flush: () => flushes++,
      ),
    );
  });
  tearDown(() async {
    http.close(force: true);
    await server.close();
    root.deleteSync(recursive: true);
  });

  test('refuses every route without the secret', () async {
    for (final (method, path) in [
      ('GET', '/reader/1'),
      ('GET', '/index.html'),
      ('GET', '/auth/me'),
      ('GET', '/books/1'),
      ('GET', '/books/1/file'),
      ('GET', '/sync?book_id=1'),
      ('PUT', '/sync'),
      ('PUT', '/books/1/finished'),
    ]) {
      expect((await ask(method, path, secret: '')).$1, 403, reason: path);
      expect((await ask(method, path, secret: 'guess')).$1, 403, reason: path);
    }
    expect(store.positions(), isEmpty);
  });

  test('a new run of the app makes a new secret', () {
    expect(LoopbackServer().secret, isNot(server.secret));
    expect(server.secret.length, greaterThan(40));
  });

  test('serves nothing outside its route list', () async {
    for (final (method, path) in [
      ('GET', '/'),
      ('GET', '/library'),
      ('GET', '/healthz'),
      ('GET', '/books/1/cover'),
      ('GET', '/books/2/file'),
      ('GET', '/reader/x'),
      ('GET', '/assets/missing.js'),
      ('GET', '/assets/../../library.json'),
      ('GET', '/..%2f..%2flibrary.json'),
      ('DELETE', '/books/1'),
      ('POST', '/auth/session'),
      ('PUT', '/reader/1'),
    ]) {
      expect((await ask(method, path)).$1, 404, reason: '$method $path');
    }
    expect(remote.requests, isEmpty, reason: 'it is never a proxy');
  });

  test('serves the page, the account and the book from the device', () async {
    remote.down = true;
    final page = await ask('GET', '/reader/1');
    expect(page.$2, '<index.html>');
    expect(page.$3.contentType?.mimeType, 'text/html');
    expect(page.$3.value('cache-control'), 'no-store');
    final script = await ask('GET', '/assets/app.js');
    expect(script.$3.contentType?.mimeType, 'text/javascript');

    expect(jsonDecode((await ask('GET', '/auth/me')).$2)['id'], 1);
    expect(jsonDecode((await ask('GET', '/books/1')).$2)['title'], 'Piranesi');
    final file = await ask('GET', '/books/1/file');
    expect(latin1.encode(file.$2), store.bookFile(1).readAsBytesSync());
    expect(file.$3.contentLength, store.bookFile(1).lengthSync());
  });

  test('a turn is written to the device with its own time', () async {
    remote.down = true;
    expect((await ask('PUT', '/sync', body: turn())).$1, 200);
    final kept = store.positions()[1]!.turn!;
    expect(kept.cfi, _cfi);
    expect(kept.updatedAt, '2026-12-20T10:00:00.000Z');
    expect(kept.unsent, isTrue);
    expect(flushes, 1);

    final back = jsonDecode((await ask('GET', '/sync?book_id=1')).$2);
    expect(back['cfi'], _cfi);
    expect(back['progress'], 0.5);
  });

  test('resumes from the server when it answers', () async {
    remote.positions['1/1'] = {...turn(progress: 0.9), 'cfi': 'epubcfi(/6/8)'};
    final (status, body, _) = await ask('GET', '/sync?book_id=1&device_id=x');
    expect(status, 200);
    expect(jsonDecode(body)['cfi'], 'epubcfi(/6/8)');
  });

  test('a book never opened has no position', () async {
    expect((await ask('GET', '/sync?book_id=1')).$1, 404);
  });

  test('refuses a turn it cannot read, and keeps nothing', () async {
    for (final body in [
      'not json',
      '[]',
      {...turn(), 'cfi': ''},
      {...turn(), 'book_id': 'x'},
      {...turn(), 'updated_at': 'yesterday'},
      turn(progress: 2),
      'x' * 70000,
    ]) {
      expect((await ask('PUT', '/sync', body: body)).$1, 400);
    }
    expect((await ask('GET', '/sync')).$1, 400);
    expect(store.positions(), isEmpty);
  });

  test('a finished mark is kept offline and shown back', () async {
    remote.down = true;
    final answer = await ask(
      'PUT',
      '/books/1/finished',
      body: {'finished': true},
    );
    expect(answer.$1, 204);
    expect(store.pendingFinished()[1]!.finished, isTrue);
    expect(jsonDecode((await ask('GET', '/books/1')).$2)['finished'], isTrue);
  });

  test('a taken port falls back to another', () async {
    final taken = Uri.parse(origin).port;
    final second = LoopbackServer(preferredPort: taken);
    final other = await second.open(
      bundle,
      ReaderSession(
        store: store,
        sync: OfflineSync(store: store, client: remote.client()),
        flush: () {},
      ),
    );
    expect(Uri.parse(other).port, isNot(taken));
    await second.close();
  });
}
