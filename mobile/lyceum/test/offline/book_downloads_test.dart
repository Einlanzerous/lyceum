// Getting a book onto the device and keeping it current (LYCM-178).
import 'dart:async';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:lyceum/api/client.dart';
import 'package:lyceum/api/models.dart';
import 'package:lyceum/offline/book_downloads.dart';
import 'package:lyceum/offline/epub_check.dart';
import 'package:lyceum/offline/offline_store.dart';

import 'fake_server.dart';

const _later = 'Tue, 02 Dec 2026 10:00:00 GMT';

void main() {
  late Directory root;
  late FakeServer server;
  late OfflineStore store;
  var current = true;

  BookDownloads downloads({Duration stall = const Duration(seconds: 5)}) =>
      BookDownloads(
        store: store,
        client: server.client(),
        isCurrent: () => current,
        retryDelays: const [Duration.zero, Duration.zero, Duration.zero],
        stallLimit: stall,
      );

  List<int> onDisk(int id) => store.bookFile(id).readAsBytesSync();
  List<String> names() => [
    for (final f in Directory('${store.directory.path}/books').listSync())
      f.path.split('/').last,
  ]..sort();

  setUp(() {
    root = tempRoot();
    server = FakeServer();
    current = true;
    store = OfflineStore(root: root, serverUrl: 'http://lib.test', userId: 1)
      ..unlock(
        const Account(id: 1, email: '', displayName: 'Ada', isOwner: true),
        'tok-ada',
      );
  });
  tearDown(() => root.deleteSync(recursive: true));

  test('downloads once, and leaves only the book and its date', () async {
    final d = downloads();
    await Future.wait([d.ensure(1), d.ensure(1)]);
    await d.ensure(1);

    expect(onDisk(1), server.files[1]!.$1);
    expect(store.bookStamp(1), server.files[1]!.$2);
    expect(names(), ['1.epub', '1.stamp']);
    expect(server.fileRequests, hasLength(1));
  });

  test('an interrupted download resumes with Range and If-Range', () async {
    server.cuts.addAll([1000, 500]);
    await downloads().ensure(1);

    expect(onDisk(1), server.files[1]!.$1);
    expect(server.fileRequests, hasLength(3));
    expect(server.fileRequests[1]['range'], 'bytes=1000-');
    expect(server.fileRequests[1]['if-range'], server.files[1]!.$2);
    expect(server.fileRequests[2]['range'], 'bytes=1500-');
  });

  test('a partial from an earlier run of the app is picked up', () async {
    server.cuts.addAll([1000, 0, 0, 0]);
    await expectLater(downloads().ensure(1), throwsException);
    expect(store.hasBook(1), isFalse);
    expect(store.partLength(1), 1000);

    server.fileRequests.clear();
    await downloads().ensure(1);
    expect(server.fileRequests.single['range'], 'bytes=1000-');
    expect(onDisk(1), server.files[1]!.$1);
  });

  test('a file replaced mid-download is never spliced', () async {
    server.cuts.addAll([1000, 0, 0, 0]);
    await expectLater(downloads().ensure(1), throwsException);

    final newer = fakeEpub(size: 5000, fill: 66);
    server.files[1] = (newer, _later);
    await downloads().ensure(1);
    expect(onDisk(1), newer);
    expect(store.bookStamp(1), _later);
  });

  test('a partial with no date to check it by starts over', () async {
    server.files[1] = (server.files[1]!.$1, '');
    server.cuts.add(1000);
    await downloads().ensure(1);
    expect(server.fileRequests[1].containsKey('range'), isFalse);
    expect(onDisk(1), server.files[1]!.$1);
  });

  test('a partial already as long as the file starts over', () async {
    store.startPart(1, server.files[1]!.$2);
    store.partFile(1).writeAsBytesSync(List.filled(9000, 0));
    await downloads().ensure(1);
    expect(onDisk(1), server.files[1]!.$1);
  });

  test('nothing received at all fails at once', () async {
    server.down = true;
    await expectLater(downloads().ensure(1), throwsException);
    expect(server.requests, hasLength(1));
  });

  test('a server that keeps breaking off in the same place is given up on', () {
    server.files[1] = (server.files[1]!.$1, '');
    server.cuts.addAll(List.filled(50, 1000));
    return expectLater(
      downloads().ensure(1),
      throwsException,
    ).then((_) => expect(server.fileRequests.length, lessThan(10)));
  });

  test('a truncated or foreign file is never presented as the book', () async {
    for (final bad in [
      server.files[1]!.$1.sublist(0, 3000),
      '<html>Sign in to the hotel</html>'.codeUnits,
      <int>[],
    ]) {
      server.files[1] = (bad, _later);
      await expectLater(
        downloads().ensure(1),
        throwsA(isA<DamagedBookException>()),
      );
      expect(names(), isEmpty);
    }
  });

  test('a refusal is reported as one, without retrying', () async {
    server.files.remove(1);
    await expectLater(
      downloads().ensure(1),
      throwsA(isA<ApiException>().having((e) => e.statusCode, 'status', 404)),
    );
    expect(server.fileRequests, hasLength(1));
  });

  test('a download that outlives sign-out writes nothing', () async {
    final hold = server.holds['GET /books/1/file'] = Completer<void>();
    final running = downloads().ensure(1);
    await pumpEventQueue();
    store.wipe();
    current = false;
    hold.complete();
    await expectLater(running, throwsA(isA<DownloadAbandoned>()));
    expect(store.directory.existsSync(), isFalse);
  });

  group('revalidate', () {
    test('an unchanged file costs one 304', () async {
      final d = downloads();
      await d.ensure(1);
      await d.revalidate();
      expect(
        server.fileRequests.last['if-modified-since'],
        server.files[1]!.$2,
      );
      expect(names(), ['1.epub', '1.stamp']);
    });

    test('a replaced file replaces the device copy', () async {
      final d = downloads();
      await d.ensure(1);
      final newer = fakeEpub(fill: 66);
      server.files[1] = (newer, _later);
      await d.revalidate();
      expect(onDisk(1), newer);
      expect(names(), ['1.epub', '1.stamp']);

      server.fileRequests.clear();
      await d.revalidate();
      expect(server.fileRequests.single['if-modified-since'], _later);
    });

    test('an open book is swapped only when it closes', () async {
      final d = downloads();
      await d.ensure(1);
      final older = server.files[1]!.$1, newer = fakeEpub(fill: 66);
      d.opened(1);
      server.files[1] = (newer, _later);
      await d.revalidate();
      expect(onDisk(1), older);
      expect(store.bookStamp(1), _later);

      d.closed(1);
      expect(onDisk(1), newer);
      expect(names(), ['1.epub', '1.stamp']);
    });

    test('a swap the app died before is made at the next open', () async {
      final d = downloads();
      await d.ensure(1);
      d.opened(1);
      final newer = fakeEpub(fill: 66);
      server.files[1] = (newer, _later);
      await d.revalidate();

      downloads().opened(1);
      expect(onDisk(1), newer);
    });

    test('a damaged replacement leaves the good copy', () async {
      final d = downloads();
      await d.ensure(1);
      final good = server.files[1]!.$1;
      server.files[1] = (good.sublist(0, 900), _later);
      await d.revalidate();
      expect(onDisk(1), good);
      expect(names(), ['1.epub', '1.stamp']);
    });
  });

  test(
    'a book gone from the shelf takes its file and partials along',
    () async {
      final d = downloads();
      await d.ensure(1);
      await d.ensure(2);
      store.startPart(2, _later);
      store.partFile(2).writeAsBytesSync([1]);
      store.saveLibrary('[{"id":1,"title":"Piranesi","author":""}]');
      expect(names(), ['1.epub', '1.stamp']);
    },
  );

  group('remove', () {
    test('takes the file and nothing else', () async {
      final d = downloads();
      await d.ensure(1);
      store.recordTurn(1, cfi: 'epubcfi(/6/4!/4/2:0)', progress: 0.4);
      d.remove(1);
      expect(names(), isEmpty);
      expect(store.positions()[1]!.turn!.unsent, isTrue);
      await d.ensure(1);
      expect(store.hasBook(1), isTrue);
    });

    test('does nothing while the reader has the book open', () async {
      final d = downloads();
      await d.ensure(1);
      d.opened(1);
      d.remove(1);
      expect(store.hasBook(1), isTrue);
      d.closed(1);
      d.remove(1);
      expect(store.hasBook(1), isFalse);
    });

    test('a refresh still running does not bring the file back', () async {
      final d = downloads();
      await d.ensure(1);
      server.files[1] = (fakeEpub(fill: 66), _later);
      final hold = server.holds['GET /books/1/file'] = Completer<void>();
      final refresh = d.revalidate();
      await pumpEventQueue();
      d.remove(1);
      expect(d.isDownloading(1), isFalse);
      final again = d.ensure(1);
      hold.complete();
      await refresh;
      await again;
      expect(server.fileRequests, hasLength(3));
      expect(onDisk(1), server.files[1]!.$1);
      d.remove(1);
      expect(names(), isEmpty);
    });
  });

  test('removing books during a refresh leaves them off, and the rest are '
      'still checked', () async {
    server.files[3] = server.files[1]!;
    final d = downloads();
    for (final id in [1, 2, 3]) {
      await d.ensure(id);
    }
    final [first, second, third] = store.downloadedBookIds;
    final newer = fakeEpub(fill: 66);
    for (final id in [1, 2, 3]) {
      server.files[id] = (newer, _later);
    }
    final hold = server.holds['GET /books/$first/file'] = Completer<void>();
    server.requests.clear();
    final refresh = d.revalidate();
    await pumpEventQueue();
    d.remove(first);
    d.remove(second);
    hold.complete();
    await refresh;

    expect(store.downloadedBookIds, [third]);
    expect(onDisk(third), newer);
    expect(server.requests, [
      'GET /books/$first/file',
      'GET /books/$third/file',
    ]);
  });

  test('the zip check allows a comment and bytes in front', () {
    final f = File('${root.path}/x');
    bool opens(List<int> bytes) => opensAsZip(f..writeAsBytesSync(bytes));
    final book = fakeEpub();
    expect(opens(book), isTrue);
    expect(opens([1, 2, 3, ...book]), isTrue);
    expect(opens([...book.sublist(0, book.length - 2), 2, 0, 33, 33]), isTrue);
    expect(opens([...book.sublist(0, 100), ...book.sublist(200)]), isFalse);
  });
}
