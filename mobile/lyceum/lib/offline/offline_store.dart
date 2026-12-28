/// The on-device record that lets the app work with no signal (LYCM-177).
///
/// Layout under the application support directory (not the cache directory,
/// which Android may purge):
///
///     offline/
///       <server>/                 <- hash of the server URL
///         session.json            <- which user's cache is unlocked, and by what
///         <userId>/
///           account.json
///           library.json          <- the last good GET /library, verbatim
///           positions.json
///           finished.json         <- marks not yet sent
///           changed               <- stamped when the shelf is edited here
///           covers/<id>, <id>.stamp
///           books/<id>.epub, .stamp       <- a downloaded book
///           books/<id>.part, .part.stamp  <- one still arriving
///           books/<id>.next, .next.stamp  <- a newer file, waiting for the
///                                            reader to close the old one
///
/// Deliberately plain `dart:io`, with no Flutter, plugin or Riverpod imports,
/// and no cache in memory: a download service in a second isolate (LYCM-179)
/// opens the same files. Three rules keep that safe:
///
///  - Every read goes to disk, and every change is read-modify-write on what is
///    there now, never on a copy held from earlier.
///  - Every write is a temp file of its own, then a rename, so an interrupted
///    write leaves the previous file.
///  - Only [unlock] creates a user's directory. A write that lands after a
///    sign-out has deleted it goes nowhere instead of bringing it back.
///
/// The file operations are synchronous. They are a few kilobytes each (a cover
/// is the largest), and it means nothing can interleave with a
/// read-modify-write inside one isolate.
library;

import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';

import '../api/models.dart';

/// A position as this device knows it.
class KnownPosition {
  const KnownPosition({
    required this.cfi,
    required this.progress,
    required this.updatedAt,
    required this.learnedAt,
    this.unsent = false,
    this.readAt,
  });

  final String cfi;
  final double progress;

  /// When the position was *made*. Sent to the server unchanged, however late.
  final String updatedAt;

  /// When this device found out about it, in microseconds since the epoch.
  final int learnedAt;

  /// A turn made here that the server has not taken yet.
  final bool unsent;

  /// For a cached server answer: the shelf's `read_at` when it was asked for,
  /// so it is only asked for again once the shelf says something moved.
  final String? readAt;

  static KnownPosition? fromJson(Object? json) {
    if (json is! Map<String, dynamic>) return null;
    final cfi = json['cfi'];
    if (cfi is! String || cfi.isEmpty) return null;
    return KnownPosition(
      cfi: cfi,
      progress: (json['progress'] as num?)?.toDouble() ?? 0,
      updatedAt: (json['updated_at'] as String?) ?? '',
      learnedAt: (json['learned_at'] as num?)?.toInt() ?? 0,
      unsent: json['unsent'] == true,
      readAt: json['read_at'] as String?,
    );
  }

  Map<String, dynamic> toJson() => {
    'cfi': cfi,
    'progress': progress,
    'updated_at': updatedAt,
    'learned_at': learnedAt,
    if (unsent) 'unsent': true,
    'read_at': ?readAt,
  };
}

/// One book's row in positions.json: this device's own latest turn, and the
/// last resume point the server gave.
class BookPositions {
  const BookPositions({this.turn, this.server});
  final KnownPosition? turn;
  final KnownPosition? server;

  /// Whichever of the two this device learned last.
  KnownPosition? get latest {
    final t = turn, s = server;
    if (t == null) return s;
    if (s == null) return t;
    return s.learnedAt > t.learnedAt ? s : t;
  }

  Map<String, dynamic> toJson() => {
    'turn': ?turn?.toJson(),
    'server': ?server?.toJson(),
  };
}

/// A finished (or unfinished) mark waiting to be sent. [seq] tells a later tap
/// apart from the one that was in flight.
class FinishedMark {
  const FinishedMark({required this.finished, required this.seq});
  final bool finished;
  final String seq;
}

/// One user's data on one server.
class OfflineStore {
  OfflineStore({
    required this.root,
    required this.serverUrl,
    required this.userId,
    DateTime Function()? clock,
    this.beforeRename,
  }) : _clock = clock ?? DateTime.now;

  /// The `offline/` directory.
  final Directory root;
  final String serverUrl;
  final int userId;
  final DateTime Function() _clock;

  /// Test seam: runs between writing a temp file and renaming it into place.
  final void Function()? beforeRename;

  static int _serial = 0;

  static Directory _serverDir(Directory root, String serverUrl) => Directory(
    '${root.path}/'
    '${sha256.convert(utf8.encode(serverUrl)).toString().substring(0, 32)}',
  );

  /// What is stored in place of the token: enough to tell that the credential
  /// held now is the one the cache was unlocked with.
  static String _tokenMark(String token) =>
      sha256.convert(utf8.encode(token)).toString();

  Directory get directory =>
      Directory('${_serverDir(root, serverUrl).path}/$userId');

  File _file(String name) => File('${directory.path}/$name');

  @override
  bool operator ==(Object other) =>
      other is OfflineStore &&
      other.root.path == root.path &&
      other.serverUrl == serverUrl &&
      other.userId == userId;

  @override
  int get hashCode => Object.hash(root.path, serverUrl, userId);

  // --- Who the cache belongs to --------------------------------------------

  /// The store [token] unlocks on [serverUrl], or null. This is how anything
  /// without a signed-in account in memory (a boot, a second isolate) resolves
  /// the same key.
  static OfflineStore? unlocked(
    Directory root,
    String serverUrl,
    String token,
  ) {
    if (serverUrl.isEmpty) return null;
    final session = _readJson(
      File('${_serverDir(root, serverUrl).path}/session.json'),
    );
    if (session is! Map<String, dynamic>) return null;
    final id = session['user_id'];
    if (id is! int || session['token'] != _tokenMark(token)) return null;
    final store = OfflineStore(root: root, serverUrl: serverUrl, userId: id);
    return store.readAccount() == null ? null : store;
  }

  /// Make (or reopen) this user's store and let [token] open it. Called only
  /// when the server has just said who the token belongs to.
  void unlock(Account account, String token) {
    try {
      Directory('${directory.path}/covers').createSync(recursive: true);
      Directory('${directory.path}/books').createSync(recursive: true);
    } on FileSystemException {
      return;
    }
    writeAccount(account);
    _writeString(
      File('${_serverDir(root, serverUrl).path}/session.json'),
      jsonEncode({'user_id': userId, 'token': _tokenMark(token)}),
    );
  }

  /// A session stopped working: keep everything, open nothing, until the same
  /// user signs in again.
  static void lock(Directory root, String serverUrl) {
    try {
      final f = File('${_serverDir(root, serverUrl).path}/session.json');
      if (f.existsSync()) f.deleteSync();
    } on FileSystemException {
      // The token is cleared too, so the mark no longer matches anything.
    }
  }

  /// Explicit sign-out: delete this user's data.
  void wipe() {
    lock(root, serverUrl);
    _discard(root, directory);
  }

  /// Server change: delete everything held for [serverUrl].
  static void wipeServer(Directory root, String serverUrl) =>
      _discard(root, _serverDir(root, serverUrl));

  /// Moved aside first, so a delete that is cut short never leaves half a store
  /// where it can be read. [sweep] finishes the job on the next start.
  static void _discard(Directory root, Directory dir) {
    if (!dir.existsSync()) return;
    var doomed = dir;
    try {
      doomed = dir.renameSync(
        '${root.path}/.trash-'
        '${DateTime.now().microsecondsSinceEpoch}-${_serial++}',
      );
    } on FileSystemException {
      // Delete it where it stands.
    }
    try {
      doomed.deleteSync(recursive: true);
    } on FileSystemException {
      // Left for the sweep.
    }
  }

  static void sweep(Directory root) {
    try {
      if (!root.existsSync()) return;
      for (final e in root.listSync()) {
        if (e.path.split('/').last.startsWith('.trash-')) {
          e.deleteSync(recursive: true);
        }
      }
    } on FileSystemException {
      // Another start will try again.
    }
  }

  Account? readAccount() {
    final json = _readJson(_file('account.json'));
    if (json is! Map<String, dynamic> || json['id'] != userId) return null;
    return Account.fromJson(json);
  }

  void writeAccount(Account account) =>
      _writeString(_file('account.json'), jsonEncode(account.toJson()));

  // --- The shelf -------------------------------------------------------------

  /// The last good shelf with unsent marks applied, or null if none was saved.
  List<Book>? readLibrary() {
    final json = _readJson(_file('library.json'));
    if (json is! List) return null;
    try {
      return overlayFinished([
        for (final e in json) Book.fromJson(e as Map<String, dynamic>),
      ]);
    } catch (_) {
      return null;
    }
  }

  List<Book> overlayFinished(List<Book> books) {
    final marks = pendingFinished();
    if (marks.isEmpty) return books;
    return [
      for (final b in books)
        if (marks[b.id] case final m?) b.copyWith(finished: m.finished) else b,
    ];
  }

  /// Keep a shelf the server just answered with, and remove the device copy of
  /// anything no longer on it (the library is the source of truth).
  void saveLibrary(String body) {
    final List<int> ids;
    try {
      ids = [
        for (final e in jsonDecode(body) as List)
          ((e as Map<String, dynamic>)['id'] as num).toInt(),
      ];
    } catch (_) {
      return;
    }
    _writeString(_file('library.json'), body);
    _prune(ids.toSet());
  }

  /// Unsent turns and marks are left for the flush, which asks the server
  /// whether the book is really gone before dropping them.
  void _prune(Set<int> keep) {
    for (final sub in ['books', 'covers']) {
      for (final f in _list(sub)) {
        final id = int.tryParse(f.path.split('/').last.split('.').first);
        if (id != null && !keep.contains(id)) _delete(f);
      }
    }
    final all = positions();
    final doomed = [
      for (final e in all.entries)
        if (!keep.contains(e.key) && !(e.value.turn?.unsent ?? false)) e.key,
    ];
    if (doomed.isEmpty) return;
    doomed.forEach(all.remove);
    _writePositions(all);
  }

  /// A book deleted from this phone: drop it now, not at the next refresh.
  void removeBook(int id) {
    for (final sub in ['books', 'covers']) {
      for (final f in _list(sub)) {
        if (f.path.split('/').last.split('.').first == '$id') _delete(f);
      }
    }
    _touchShelf();
    dropPosition(id);
    dropFinished(id);
    _editLibrary((list) => list.removeWhere((e) => e['id'] == id));
  }

  void _editLibrary(void Function(List<Map<String, dynamic>>) change) {
    final json = _readJson(_file('library.json'));
    if (json is! List) return;
    final list = json.whereType<Map<String, dynamic>>().toList();
    change(list);
    _writeString(_file('library.json'), jsonEncode(list));
  }

  /// Moves whenever this device edits the shelf itself (a mark the server
  /// took, a book removed). A `GET /library` asked before such an edit may not
  /// know about it, and must not be written over it.
  String get shelfStamp {
    try {
      final f = _file('changed');
      return f.existsSync() ? f.readAsStringSync() : '';
    } on FileSystemException {
      return '';
    }
  }

  void _touchShelf() => _writeString(
    _file('changed'),
    '${_clock().microsecondsSinceEpoch}-${_serial++}',
  );

  // --- Positions ---------------------------------------------------------------

  Map<int, BookPositions> positions() {
    final json = _readJson(_file('positions.json'));
    if (json is! Map<String, dynamic>) return {};
    final out = <int, BookPositions>{};
    for (final e in json.entries) {
      final id = int.tryParse(e.key);
      final row = e.value;
      if (id == null || row is! Map<String, dynamic>) continue;
      out[id] = BookPositions(
        turn: KnownPosition.fromJson(row['turn']),
        server: KnownPosition.fromJson(row['server']),
      );
    }
    return out;
  }

  void _writePositions(Map<int, BookPositions> all) => _writeString(
    _file('positions.json'),
    jsonEncode({for (final e in all.entries) '${e.key}': e.value.toJson()}),
  );

  /// A page turn: written here first, sent afterwards. Only the latest unsent
  /// one per book is kept, with the time it was made.
  void recordTurn(
    int bookId, {
    required String cfi,
    required double progress,
    DateTime? at,
  }) {
    final all = positions();
    final now = _clock();
    all[bookId] = BookPositions(
      turn: KnownPosition(
        cfi: cfi,
        progress: progress,
        updatedAt: (at ?? now).toUtc().toIso8601String(),
        learnedAt: now.microsecondsSinceEpoch,
        unsent: true,
      ),
      server: all[bookId]?.server,
    );
    _writePositions(all);
  }

  /// The server took the turn made at [updatedAt]. A newer one stays queued.
  void markTurnSent(int bookId, String updatedAt) {
    final all = positions();
    final row = all[bookId];
    final turn = row?.turn;
    if (turn == null || turn.updatedAt != updatedAt) return;
    all[bookId] = BookPositions(
      turn: KnownPosition(
        cfi: turn.cfi,
        progress: turn.progress,
        updatedAt: turn.updatedAt,
        learnedAt: turn.learnedAt,
      ),
      server: row!.server,
    );
    _writePositions(all);
  }

  void saveServerPosition(
    int bookId, {
    required String cfi,
    required double progress,
    required String updatedAt,
    String? readAt,
  }) {
    final all = positions();
    all[bookId] = BookPositions(
      turn: all[bookId]?.turn,
      server: KnownPosition(
        cfi: cfi,
        progress: progress,
        updatedAt: updatedAt,
        learnedAt: _clock().microsecondsSinceEpoch,
        readAt: readAt ?? all[bookId]?.server?.readAt,
      ),
    );
    _writePositions(all);
  }

  void dropPosition(int bookId) {
    final all = positions();
    if (all.remove(bookId) != null) _writePositions(all);
  }

  // --- Finished marks ----------------------------------------------------------

  Map<int, FinishedMark> pendingFinished() {
    final json = _readJson(_file('finished.json'));
    if (json is! Map<String, dynamic>) return {};
    final out = <int, FinishedMark>{};
    for (final e in json.entries) {
      final id = int.tryParse(e.key);
      final row = e.value;
      if (id == null || row is! Map<String, dynamic>) continue;
      final finished = row['finished'], seq = row['seq'];
      if (finished is bool && seq is String) {
        out[id] = FinishedMark(finished: finished, seq: seq);
      }
    }
    return out;
  }

  void _writeFinished(Map<int, FinishedMark> all) => _writeString(
    _file('finished.json'),
    jsonEncode({
      for (final e in all.entries)
        '${e.key}': {'finished': e.value.finished, 'seq': e.value.seq},
    }),
  );

  FinishedMark queueFinished(int bookId, bool finished) {
    final mark = FinishedMark(
      finished: finished,
      seq: '${_clock().microsecondsSinceEpoch}-${_serial++}',
    );
    _writeFinished(pendingFinished()..[bookId] = mark);
    return mark;
  }

  /// The server took [sent]: the cached shelf now says so too.
  void settleFinished(int bookId, FinishedMark sent) {
    _touchShelf();
    _editLibrary((list) {
      for (final e in list) {
        if (e['id'] == bookId) e['finished'] = sent.finished;
      }
    });
    final all = pendingFinished();
    if (all[bookId]?.seq != sent.seq) return;
    all.remove(bookId);
    _writeFinished(all);
  }

  void dropFinished(int bookId) {
    final all = pendingFinished();
    if (all.remove(bookId) != null) _writeFinished(all);
  }

  bool get hasUnsent => pendingFinished().isNotEmpty || hasUnsentTurns;

  bool get hasUnsentTurns =>
      positions().values.any((p) => p.turn?.unsent ?? false);

  // --- Covers ------------------------------------------------------------------

  File coverFile(int id) => _file('covers/$id');

  Iterable<int> get cachedCoverIds => [
    for (final f in _list('covers')) ?int.tryParse(f.path.split('/').last),
  ];

  /// The `Last-Modified` the cached cover arrived with.
  String? coverStamp(int id) => _readText(_file('covers/$id.stamp'));

  void saveCover(int id, List<int> bytes, String? lastModified) {
    _write(coverFile(id), (tmp) => tmp.writeAsBytesSync(bytes, flush: true));
    if (lastModified != null) {
      _writeString(_file('covers/$id.stamp'), lastModified);
    }
  }

  void removeCover(int id) {
    _delete(coverFile(id));
    _delete(_file('covers/$id.stamp'));
  }

  // --- Books -------------------------------------------------------------------
  //
  // Each file has a stamp beside it: the `Last-Modified` it arrived with, or
  // empty when the server gave none. A file is always moved into place before
  // its stamp, so a crash in between leaves an old stamp (or none) on a new
  // file, which costs one more download and never keeps a stale book.

  File bookFile(int id) => _file('books/$id.epub');
  File partFile(int id) => _file('books/$id.part');
  File _nextFile(int id) => _file('books/$id.next');
  File _bookStamp(int id) => _file('books/$id.stamp');
  File _partStamp(int id) => _file('books/$id.part.stamp');
  File _nextStamp(int id) => _file('books/$id.next.stamp');

  bool hasBook(int id) => bookFile(id).existsSync();

  List<int> get downloadedBookIds => [
    for (final f in _list('books'))
      if (f.path.endsWith('.epub'))
        ?int.tryParse(f.path.split('/').last.split('.').first),
  ];

  /// The date of the newest copy held, waiting or not.
  String? bookStamp(int id) =>
      _readText(_nextFile(id).existsSync() ? _nextStamp(id) : _bookStamp(id));

  String? partStamp(int id) => _readText(_partStamp(id));

  int partLength(int id) {
    try {
      final f = partFile(id);
      return f.existsSync() ? f.lengthSync() : 0;
    } on FileSystemException {
      return 0;
    }
  }

  /// Begin a file from its first byte. The old bytes go before the new stamp is
  /// written, so the two can never be paired up.
  void startPart(int id, String stamp) {
    dropPart(id);
    _writeString(_partStamp(id), stamp);
  }

  void dropPart(int id) {
    _delete(partFile(id));
    _delete(_partStamp(id));
  }

  /// The part is whole and checked: put it in place. With [hold] and a copy
  /// already there, it waits for [promoteBook].
  void installPart(int id, {bool hold = false}) {
    final waits = hold && hasBook(id);
    partFile(id).renameSync((waits ? _nextFile(id) : bookFile(id)).path);
    _move(_partStamp(id), waits ? _nextStamp(id) : _bookStamp(id));
    if (!waits) {
      _delete(_nextFile(id));
      _delete(_nextStamp(id));
    }
  }

  /// Everything held of a book's file, whole, partial or waiting.
  void deleteBookFile(int id) {
    dropPart(id);
    for (final f in [
      _nextFile(id),
      _nextStamp(id),
      bookFile(id),
      _bookStamp(id),
    ]) {
      _delete(f);
    }
  }

  /// Swap in a newer file that was waiting for the reader to close.
  void promoteBook(int id) {
    if (!_nextFile(id).existsSync()) return;
    _move(_nextFile(id), bookFile(id));
    _move(_nextStamp(id), _bookStamp(id));
  }

  /// One book of the cached shelf as the server sent it, unsent mark applied.
  Map<String, dynamic>? readBookJson(int id) {
    final json = _readJson(_file('library.json'));
    if (json is! List) return null;
    for (final e in json) {
      if (e is Map<String, dynamic> && e['id'] == id) {
        final mark = pendingFinished()[id];
        return {...e, if (mark != null) 'finished': mark.finished};
      }
    }
    return null;
  }

  // --- Files ---------------------------------------------------------------------

  static String? _readText(File f) {
    try {
      return f.existsSync() ? f.readAsStringSync() : null;
    } on FileSystemException {
      return null;
    }
  }

  static void _move(File from, File to) {
    try {
      if (from.existsSync()) from.renameSync(to.path);
    } on FileSystemException {
      // See the note on stamps above: the pair is fetched again.
    }
  }

  List<File> _list(String sub) {
    try {
      final dir = Directory('${directory.path}/$sub');
      return dir.existsSync()
          ? dir.listSync().whereType<File>().toList()
          : const [];
    } on FileSystemException {
      return const [];
    }
  }

  static void _delete(File f) {
    try {
      if (f.existsSync()) f.deleteSync();
    } on FileSystemException {
      // Nothing depends on it going right now.
    }
  }

  static Object? _readJson(File file) {
    try {
      return file.existsSync() ? jsonDecode(file.readAsStringSync()) : null;
    } catch (_) {
      // Unreadable is treated as absent; the next successful answer rewrites it.
      return null;
    }
  }

  void _writeString(File file, String body) =>
      _write(file, (tmp) => tmp.writeAsStringSync(body, flush: true));

  /// Temp file, then rename. The parent is never created here (see the library
  /// comment). The temp name is unique across isolates as well as calls.
  void _write(File target, void Function(File) fill) {
    if (!target.parent.existsSync()) return;
    final tmp = File(
      '${target.path}.${DateTime.now().microsecondsSinceEpoch}-'
      '${identityHashCode(this)}-${_serial++}.tmp',
    );
    try {
      fill(tmp);
      beforeRename?.call();
      tmp.renameSync(target.path);
    } on FileSystemException {
      _delete(tmp);
    }
  }
}
