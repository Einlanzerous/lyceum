import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:lyceum/api/models.dart';
import 'package:lyceum/offline/offline_store.dart';

import 'fake_server.dart';

const _ada = Account(
  id: 1,
  email: 'a@lib.test',
  displayName: 'Ada',
  isOwner: true,
);
const _ben = Account(
  id: 2,
  email: 'b@lib.test',
  displayName: 'Ben',
  isOwner: false,
);
const _url = 'http://lib.test';
const _shelf = '[{"id":1,"title":"Piranesi"},{"id":2,"title":"Dune"}]';

void main() {
  late Directory root;
  setUp(() => root = tempRoot());
  tearDown(() => root.deleteSync(recursive: true));

  OfflineStore store(
    Account who, {
    String url = _url,
    void Function()? beforeRename,
  }) => OfflineStore(
    root: root,
    serverUrl: url,
    userId: who.id,
    beforeRename: beforeRename,
  );

  test('an interrupted write leaves the previous file', () {
    store(_ada).unlock(_ada, 'tok');
    store(_ada).saveLibrary(_shelf);
    store(_ada).recordTurn(1, cfi: 'epubcfi(/6/2)', progress: 0.1);

    var interrupted = 0;
    final cut = store(
      _ada,
      beforeRename: () {
        interrupted++;
        throw const FileSystemException('power cut');
      },
    );
    cut.saveLibrary('[]');
    cut.recordTurn(1, cfi: 'epubcfi(/6/8)', progress: 0.9);

    expect(interrupted, greaterThanOrEqualTo(2));
    expect(store(_ada).readLibrary(), hasLength(2));
    expect(store(_ada).positions()[1]!.turn!.cfi, 'epubcfi(/6/2)');
  });

  test('a half-written temp file or a corrupt one is not read', () {
    final s = store(_ada)..unlock(_ada, 'tok');
    s.saveLibrary(_shelf);
    File('${s.directory.path}/library.json.123.tmp').writeAsStringSync('[{"i');
    expect(s.readLibrary(), hasLength(2));

    File('${s.directory.path}/library.json').writeAsStringSync('[{"i');
    expect(s.readLibrary(), isNull);
  });

  test('a different user or server never sees another\'s data', () {
    store(_ada).unlock(_ada, 'tok-ada');
    store(_ada).saveLibrary(_shelf);
    store(_ada).recordTurn(1, cfi: 'epubcfi(/6/2)', progress: 0.1);

    expect(store(_ben).readLibrary(), isNull);
    expect(store(_ada, url: 'http://other.test').readLibrary(), isNull);
    expect(OfflineStore.unlocked(root, _url, 'tok-ben'), isNull);
    expect(OfflineStore.unlocked(root, 'http://other.test', 'tok-ada'), isNull);
    expect(OfflineStore.unlocked(root, _url, 'tok-ada'), store(_ada));

    // Somebody else signing in moves the pointer, not the data.
    store(_ben).unlock(_ben, 'tok-ben');
    expect(OfflineStore.unlocked(root, _url, 'tok-ben'), store(_ben));
    expect(OfflineStore.unlocked(root, _url, 'tok-ada'), isNull);
    expect(store(_ben).readLibrary(), isNull);
    expect(store(_ben).positions(), isEmpty);
  });

  test('the token is not written to disk', () {
    store(_ada).unlock(_ada, 'lyc_secret');
    for (final f in root.listSync(recursive: true).whereType<File>()) {
      expect(f.readAsStringSync(), isNot(contains('lyc_secret')));
    }
  });

  test('lock keeps the data and opens none of it', () {
    store(_ada).unlock(_ada, 'tok');
    store(_ada).saveLibrary(_shelf);
    OfflineStore.lock(root, _url);

    expect(OfflineStore.unlocked(root, _url, 'tok'), isNull);
    expect(OfflineStore.unlocked(root, _url, ''), isNull);

    store(_ada).unlock(_ada, 'tok-new');
    expect(
      OfflineStore.unlocked(root, _url, 'tok-new')!.readLibrary(),
      hasLength(2),
    );
  });

  test('a write after a wipe does not bring the store back', () {
    final s = store(_ada)..unlock(_ada, 'tok');
    s.saveLibrary(_shelf);
    s.wipe();

    // The second isolate, still running.
    s.saveLibrary(_shelf);
    s.recordTurn(1, cfi: 'epubcfi(/6/2)', progress: 0.1);
    s.saveCover(1, [1, 2, 3], null);

    expect(s.directory.existsSync(), isFalse);
  });

  test('wiping a server takes every user of it, and no other server', () {
    store(_ada).unlock(_ada, 'a');
    store(_ben).unlock(_ben, 'b');
    store(_ada, url: 'http://other.test').unlock(_ada, 'c');

    OfflineStore.wipeServer(root, _url);

    expect(store(_ada).directory.existsSync(), isFalse);
    expect(store(_ben).directory.existsSync(), isFalse);
    expect(OfflineStore.unlocked(root, 'http://other.test', 'c'), isNotNull);
  });

  test('a book gone from the library loses its device copy', () {
    final s = store(_ada)..unlock(_ada, 'tok');
    s.saveLibrary(_shelf);
    File('${s.directory.path}/books/2.epub').writeAsStringSync('zip');
    File('${s.directory.path}/books/2.json').writeAsStringSync('{}');
    File('${s.directory.path}/books/1.epub').writeAsStringSync('zip');
    s.saveCover(2, [1], 'then');
    s.saveServerPosition(2, cfi: 'c', progress: 0.5, updatedAt: 'u');

    s.saveLibrary('[{"id":1,"title":"Piranesi"}]');

    expect(
      Directory(
        '${s.directory.path}/books',
      ).listSync().map((f) => f.path.split('/').last),
      ['1.epub'],
    );
    expect(s.cachedCoverIds, isEmpty);
    expect(s.positions(), isEmpty);
  });

  test('a shelf that is not a shelf changes nothing', () {
    final s = store(_ada)..unlock(_ada, 'tok');
    s.saveLibrary(_shelf);
    s.saveLibrary('<html>Sign in</html>');
    expect(s.readLibrary(), hasLength(2));
  });

  test('only the latest unsent turn is kept, with its own time', () {
    final s = store(_ada)..unlock(_ada, 'tok');
    s.recordTurn(1, cfi: 'a', progress: 0.5, at: DateTime.utc(2026, 1, 1));
    // Backwards in the book: latest wins, not furthest.
    s.recordTurn(1, cfi: 'b', progress: 0.2, at: DateTime.utc(2026, 1, 2));

    final turn = s.positions()[1]!.turn!;
    expect((turn.cfi, turn.progress), ('b', 0.2));
    expect(turn.updatedAt, '2026-01-02T00:00:00.000Z');
    expect(turn.unsent, isTrue);
  });

  test('a queued mark shows on the cached shelf', () {
    final s = store(_ada)..unlock(_ada, 'tok');
    s.saveLibrary(_shelf);
    s.queueFinished(2, true);
    expect(s.readLibrary()!.last.finished, isTrue);
    expect(
      jsonDecode(File('${s.directory.path}/library.json').readAsStringSync()),
      hasLength(2),
    );
  });

  test('the Android backup rules exclude the store', () {
    final manifest = File(
      'android/app/src/main/AndroidManifest.xml',
    ).readAsStringSync();
    expect(
      manifest,
      contains('android:dataExtractionRules="@xml/data_extraction_rules"'),
    );
    expect(manifest, contains('android:fullBackupContent="@xml/backup_rules"'));

    const rule = '<exclude domain="file" path="offline/" />';
    String xml(String name) =>
        File('android/app/src/main/res/xml/$name.xml').readAsStringSync();
    expect(rule.allMatches(xml('data_extraction_rules')), hasLength(2));
    expect(xml('backup_rules'), contains(rule));
  });
}
