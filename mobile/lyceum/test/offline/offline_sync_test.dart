import 'dart:async';
import 'dart:io';

import 'package:fake_async/fake_async.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lyceum/api/models.dart';
import 'package:lyceum/offline/offline_store.dart';
import 'package:lyceum/offline/offline_sync.dart';

import 'fake_server.dart';

const _ada = Account(
  id: 1,
  email: 'a@lib.test',
  displayName: 'Ada',
  isOwner: true,
);

void main() {
  late Directory root;
  late FakeServer server;
  late OfflineStore store;

  setUp(() {
    root = tempRoot();
    server = FakeServer();
    store = OfflineStore(root: root, serverUrl: 'http://lib.test', userId: 1)
      ..unlock(_ada, 'tok-ada');
  });
  tearDown(() => root.deleteSync(recursive: true));

  OfflineSync sync({String token = 'tok-ada', bool Function()? isCurrent}) =>
      OfflineSync(
        store: store,
        client: server.client(token: token),
        isCurrent: isCurrent,
      );

  void turn(int book, {String cfi = 'epubcfi(/6/4)', DateTime? at}) =>
      store.recordTurn(book, cfi: cfi, progress: 0.4, at: at);

  bool unsent(int book) => store.positions()[book]?.turn?.unsent ?? false;

  test('queued turns and marks are sent once the server returns', () async {
    server.down = true;
    final at = DateTime.utc(2026, 3, 1, 12);
    turn(1, at: at);
    expect(await sync().markFinished(2, true), isFalse);
    var report = await sync().flush();
    expect((report.sent, report.kept), (0, 2));

    server.down = false;
    report = await sync().flush();

    expect((report.sent, report.kept), (2, 0));
    // The time it was made, not the time it was sent.
    expect(server.puts.single['updated_at'], '2026-03-01T12:00:00.000Z');
    expect(server.puts.single['device_id'], 'phone');
    expect(server.finished['2/1'], isTrue);
    expect(store.hasUnsent, isFalse);
  });

  test('an old queued turn does not overwrite a newer row', () async {
    server.positions['1/1'] = {
      'book_id': 1,
      'device_id': 'phone',
      'cfi': 'newer',
      'progress': 0.9,
      'updated_at': '2026-03-02T00:00:00.000Z',
    };
    turn(1, cfi: 'older', at: DateTime.utc(2026, 3, 1));
    await sync().flush();
    expect(server.positions['1/1']!['cfi'], 'newer');
    expect(unsent(1), isFalse);
  });

  test('a 401 keeps the queue', () async {
    turn(1);
    turn(2);
    store.queueFinished(1, true);

    final report = await sync(token: 'revoked').flush();

    expect((report.sent, report.dropped, report.status), (0, 0, 401));
    expect(unsent(1), isTrue);
    expect(unsent(2), isTrue);
    expect(store.pendingFinished(), hasLength(1));
    // One refusal is enough.
    expect(server.requests, ['PUT /sync']);
  });

  test('a deleted book drops its entries', () async {
    turn(1);
    turn(2);
    store.queueFinished(1, true);
    server.books.remove(1);

    final report = await sync().flush();

    // The position came back 500 and the mark 404; both were confirmed.
    expect((report.sent, report.dropped, report.kept), (1, 2, 0));
    expect(store.positions()[1], isNull);
    expect(store.pendingFinished(), isEmpty);
  });

  test('a 404 or 500 for a book that is still there drops nothing', () async {
    turn(1);
    store.queueFinished(1, true);
    for (final status in [404, 500, 502]) {
      server.failWritesWith = status;
      final report = await sync().flush();
      expect((report.dropped, report.kept), (0, 2), reason: '$status');
    }
    // A proxy answering 404 for everything, the book lookup included.
    server
      ..failWritesWith = null
      ..failWith = 404;
    final report = await sync().flush();
    expect((report.dropped, report.kept), (0, 2));
  });

  test('an entry the server calls malformed is dropped', () async {
    turn(1);
    server.failWritesWith = 400;
    final report = await sync().flush();
    expect(report.dropped, 1);
    expect(store.positions()[1], isNull);
  });

  test('a turn made while its predecessor was in flight stays queued', () {
    turn(1, cfi: 'first', at: DateTime.utc(2026, 1, 1));
    turn(1, cfi: 'second', at: DateTime.utc(2026, 1, 2));
    store.markTurnSent(1, '2026-01-01T00:00:00.000Z');
    expect(unsent(1), isTrue);
  });

  test('nothing is sent once the session has changed', () async {
    turn(1);
    store.queueFinished(1, true);
    await sync(isCurrent: () => false).flush();
    expect(server.requests, isEmpty);
    expect(store.hasUnsent, isTrue);
  });

  group('answers that are already old', () {
    bool readOnShelf() => store.readLibrary()!.first.finished;

    test('a mark sent while the shelf was on the wire survives it', () async {
      final hold = server.holds['GET /library'] = Completer<void>();
      final fetch = sync().fetchShelf();
      await pumpEventQueue();
      await sync().markFinished(1, true);
      hold.complete();

      expect((await fetch).first.finished, isTrue);
      expect(readOnShelf(), isTrue);
    });

    test('a book removed meanwhile stays removed', () async {
      await sync().fetchShelf();
      final hold = server.holds['GET /library'] = Completer<void>();
      final fetch = sync().fetchShelf();
      await pumpEventQueue();
      server.books.remove(2);
      store.removeBook(2);
      hold.complete();

      expect((await fetch).map((b) => b.id), [1]);
      expect(store.readLibrary()!.map((b) => b.id), [1]);
    });

    test('a turn made while resume points refresh is not outranked', () async {
      server.positions['1/1'] = {
        'book_id': 1,
        'device_id': 'tablet',
        'cfi': 'OLD',
        'progress': 0.1,
        'updated_at': '2026-05-01T00:00:00Z',
      };
      final books = await sync().fetchShelf();
      final hold = server.holds['GET /sync'] = Completer<void>();
      final refresh = sync().refreshResumePoints(books);
      await pumpEventQueue();
      turn(1, cfi: 'NEW');
      hold.complete();
      await refresh;

      expect(store.positions()[1]!.latest!.cfi, 'NEW');
    });
  });

  group('resume', () {
    test('sends first, then takes the server answer', () async {
      server.positions['1/1'] = {
        'book_id': 1,
        'device_id': 'tablet',
        'cfi': 'tablet',
        'progress': 0.8,
        'updated_at': '2026-05-01T00:00:00Z',
      };
      turn(1, at: DateTime.utc(2026, 4, 1));

      final at = await sync().resumePosition(1);

      expect(server.requests, ['PUT /sync', 'GET /sync']);
      expect(at!.cfi, 'tablet');
      expect(store.positions()[1]!.server!.cfi, 'tablet');
    });

    test('waits 2 s and no longer, and ignores a late answer', () {
      turn(1, cfi: 'mine');
      server.silent = true;
      fakeAsync((async) {
        KnownPosition? at;
        var done = false;
        sync().resumePosition(1).then((p) {
          at = p;
          done = true;
        });
        async.elapse(const Duration(milliseconds: 1900));
        expect(done, isFalse);
        async.elapse(const Duration(milliseconds: 200));
        expect(done, isTrue);
        expect(at!.cfi, 'mine');
        async.elapse(const Duration(minutes: 1));
      });
      expect(store.positions()[1]!.server, isNull);
    });

    test('unreachable: whichever this device learned last', () async {
      var now = DateTime.utc(2026, 1, 1);
      store = OfflineStore(
        root: root,
        serverUrl: 'http://lib.test',
        userId: 1,
        clock: () => now,
      );
      server.down = true;

      turn(1, cfi: 'own');
      now = now.add(const Duration(hours: 1));
      store.saveServerPosition(1, cfi: 'cached', progress: 0.7, updatedAt: 'x');
      expect((await sync().resumePosition(1))!.cfi, 'cached');

      now = now.add(const Duration(hours: 1));
      turn(1, cfi: 'own again');
      expect((await sync().resumePosition(1))!.cfi, 'own again');
      expect(await sync().resumePosition(2), isNull);
    });
  });

  group('shelf and covers', () {
    test('a fetch is kept, and the resume points follow it', () async {
      server.positions['1/1'] = {
        'book_id': 1,
        'device_id': 'tablet',
        'cfi': 'tablet',
        'progress': 0.8,
        'updated_at': '2026-05-01T00:00:00Z',
      };
      final s = sync();
      await s.refreshResumePoints(await s.fetchShelf());
      expect(store.readLibrary(), hasLength(2));
      expect(store.positions()[1]!.server!.cfi, 'tablet');

      // Nothing moved, so nothing is asked again.
      server.requests.clear();
      await s.refreshResumePoints(await s.fetchShelf());
      expect(server.requests, ['GET /library']);
    });

    test('a failed fetch keeps the cached shelf', () async {
      await sync().fetchShelf();
      server.down = true;
      await expectLater(sync().fetchShelf(), throwsA(anything));
      server
        ..down = false
        ..failWith = 502;
      await expectLater(sync().fetchShelf(), throwsA(anything));
      expect(store.readLibrary(), hasLength(2));
    });

    test('a replaced cover is replaced on the device', () async {
      store.saveCover(1, [0], 'an older date');
      expect(await sync().revalidateCovers(), isTrue);
      expect(store.coverFile(1).readAsBytesSync(), pixel);
      expect(store.coverStamp(1), server.coverStamp);
      // 304 from here on.
      expect(await sync().revalidateCovers(), isFalse);
    });

    test('a 404 or an error page leaves the cover alone', () async {
      store.saveCover(1, pixel, 'old');
      server.failWith = 404;
      expect(await sync().revalidateCovers(), isFalse);
      expect(store.coverFile(1).existsSync(), isTrue);
    });
  });
}
