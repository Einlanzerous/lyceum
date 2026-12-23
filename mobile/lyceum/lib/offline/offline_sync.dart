/// What moves between the server and the [OfflineStore]: the outbox, the resume
/// lookup, and keeping the cached shelf and covers current (LYCM-177).
///
/// No widgets and no Riverpod, so it can be tested against a fake server and
/// used outside the widget tree.
library;

import 'dart:async';

import 'package:flutter/foundation.dart' show debugPrint;
import 'package:http/http.dart' as http;

import '../api/client.dart';
import '../api/models.dart';
import 'offline_store.dart';

/// What one flush did. [status] is the last refusal's HTTP status, if any.
class FlushReport {
  int sent = 0;
  int dropped = 0;
  int kept = 0;
  int? status;

  @override
  String toString() =>
      'sent=$sent dropped=$dropped kept=$kept status=${status ?? '-'}';
}

enum _Verdict { sent, drop, keep, stop }

/// Counts and statuses only: no tokens, no titles.
void _log(String message) => debugPrint('[lyceum-offline] $message');

/// A successful answer that is a picture, not a sign-in or error page.
bool isImage(http.Response r) =>
    r.statusCode == 200 &&
    (r.headers['content-type'] ?? '').startsWith('image/');

class OfflineSync {
  OfflineSync({
    required this.store,
    required this.client,
    bool Function()? isCurrent,
  }) : _isCurrent = isCurrent ?? (() => true);

  final OfflineStore store;
  final LyceumClient client;

  /// False once the session or server this was made for is no longer the one in
  /// use. Asked before every send, so one user's queue is never posted with
  /// another's credential, and before every save.
  final bool Function() _isCurrent;

  static const resumeBudget = Duration(seconds: 2);

  // --- Outbox ----------------------------------------------------------------

  /// Send what is queued. [only] limits it to one book.
  Future<FlushReport> flush({int? only}) async {
    final report = FlushReport();
    bool wanted(int id) => only == null || id == only;
    final turns = [
      for (final e in store.positions().entries)
        if (wanted(e.key) && (e.value.turn?.unsent ?? false)) e.key,
    ];
    final marks = store.pendingFinished().keys.where(wanted).toList();
    if (turns.isEmpty && marks.isEmpty) return report;

    // Each entry is read again as it is sent: an earlier send can take long
    // enough for a later one to have been superseded.
    var stopped = false;
    for (final id in turns) {
      if (stopped || !_isCurrent()) break;
      final turn = store.positions()[id]?.turn;
      if (turn == null || !turn.unsent) continue;
      final verdict = await _attempt(id, report, () async {
        await client.putPosition(
          Position(
            bookId: id,
            deviceId: client.deviceId,
            cfi: turn.cfi,
            progress: turn.progress,
            updatedAt: turn.updatedAt,
          ),
        );
      });
      if (!_isCurrent()) break;
      switch (verdict) {
        case _Verdict.sent:
          store.markTurnSent(id, turn.updatedAt);
        case _Verdict.drop:
          store.dropPosition(id);
        case _Verdict.stop:
          stopped = true;
        case _Verdict.keep:
      }
    }
    for (final id in marks) {
      if (stopped || !_isCurrent()) break;
      final mark = store.pendingFinished()[id];
      if (mark == null) continue;
      stopped = await _sendMark(id, mark, report) == _Verdict.stop;
    }
    report.kept = turns.length + marks.length - report.sent - report.dropped;
    _log('flush: $report');
    return report;
  }

  /// Queue a finished mark, then try to send it. True means the server refused
  /// it for good and the shelf should go back to how it was; anything else is
  /// sent already or will be later.
  Future<bool> markFinished(int bookId, bool finished) async {
    final mark = store.queueFinished(bookId, finished);
    final report = FlushReport();
    final verdict = await _sendMark(bookId, mark, report);
    _log('finished mark: status=${report.status ?? '-'} ${verdict.name}');
    return verdict == _Verdict.drop;
  }

  Future<_Verdict> _sendMark(
    int bookId,
    FinishedMark mark,
    FlushReport report,
  ) async {
    final verdict = await _attempt(
      bookId,
      report,
      () => client.setBookFinished(bookId, mark.finished),
    );
    if (!_isCurrent()) return verdict;
    if (verdict == _Verdict.sent) store.settleFinished(bookId, mark);
    if (verdict == _Verdict.drop) store.dropFinished(bookId);
    return verdict;
  }

  Future<_Verdict> _attempt(
    int bookId,
    FlushReport report,
    Future<void> Function() send,
  ) async {
    try {
      await send();
      report.sent++;
      return _Verdict.sent;
    } on ApiException catch (e) {
      report.status = e.statusCode;
      // A dead session keeps the queue: the same user signing in sends it.
      if (e.isUnauthorized) return _Verdict.stop;
      // Refused as malformed: it would be refused forever.
      final never =
          e.statusCode == 400 ||
          // A deleted book is a 404 for a mark and a 500 for a position. A
          // proxy in front of a stopped server answers those too, so the
          // server has to confirm it before anything is thrown away.
          ((e.isNotFound || e.statusCode >= 500) && await _bookIsGone(bookId));
      if (!never) return _Verdict.keep;
      report.dropped++;
      return _Verdict.drop;
    } catch (_) {
      // Unreachable, or something that is not this server answering.
      return _Verdict.stop;
    }
  }

  Future<bool> _bookIsGone(int bookId) async {
    try {
      if (!await client.ping()) return false;
      await client.getBook(bookId);
      return false;
    } on ApiException catch (e) {
      return e.isNotFound;
    } catch (_) {
      return false;
    }
  }

  // --- Resume ----------------------------------------------------------------

  /// Where to open a book: the server's answer if it arrives within [budget],
  /// otherwise the latest position this device knows. An answer that arrives
  /// later is ignored, so it can never move an open book.
  ///
  /// Nothing calls this yet: today's reader page asks the server itself. It is
  /// the seam for the bundled reader (LYCM-178).
  Future<KnownPosition?> resumePosition(
    int bookId, {
    Duration budget = resumeBudget,
  }) async {
    Position? answer;
    final turn = store.positions()[bookId]?.turn;
    try {
      answer = await () async {
        await flush(only: bookId);
        return client.getPosition(bookId);
      }().timeout(budget);
    } catch (_) {
      answer = null;
    }
    // "No position" from a server only differs from what the device knows when
    // the device holds something the server never got, so both fall through.
    if (answer == null || !_isCurrent() || _turnedSince(bookId, turn)) {
      return store.positions()[bookId]?.latest;
    }
    store.saveServerPosition(
      bookId,
      cfi: answer.cfi,
      progress: answer.progress,
      updatedAt: answer.updatedAt,
    );
    return store.positions()[bookId]?.server;
  }

  // --- Shelf, resume cache and covers ------------------------------------------

  /// `GET /library`, kept for next time.
  ///
  /// An answer the shelf was edited underneath (a mark sent, a book removed
  /// while it was on the wire) is older than what is on screen, so it is asked
  /// again; if that keeps happening the cached shelf, which has the edits,
  /// stands.
  Future<List<Book>> fetchShelf() async {
    for (var attempt = 1; ; attempt++) {
      final stamp = store.shelfStamp;
      final body = await client.fetchLibraryJson();
      final books = LyceumClient.parseBooks(body);
      if (!_isCurrent()) return books;
      if (store.shelfStamp == stamp) {
        store.saveLibrary(body);
        return store.overlayFinished(books);
      }
      if (attempt == 3) {
        return store.readLibrary() ?? store.overlayFinished(books);
      }
    }
  }

  /// Cache the server's resume point for every book the shelf says has moved.
  Future<void> refreshResumePoints(List<Book> books) async {
    final known = store.positions();
    for (final b in books) {
      final readAt = b.readAt;
      if (readAt == null || known[b.id]?.server?.readAt == readAt) continue;
      // With a turn still unsent, the server's answer is older news than what
      // this device already holds.
      final turn = known[b.id]?.turn;
      if (turn?.unsent ?? false) continue;
      if (!_isCurrent()) return;
      try {
        final pos = await client.getPosition(b.id);
        if (pos == null || !_isCurrent()) continue;
        // Nor if a page was turned while this was being asked.
        if (_turnedSince(b.id, turn)) continue;
        store.saveServerPosition(
          b.id,
          cfi: pos.cfi,
          progress: pos.progress,
          updatedAt: pos.updatedAt,
          readAt: readAt,
        );
      } on ApiException {
        continue;
      } catch (_) {
        return;
      }
    }
  }

  bool _turnedSince(int bookId, KnownPosition? before) =>
      store.positions()[bookId]?.turn?.learnedAt != before?.learnedAt;

  /// Ask whether each cached cover changed; a cover can be replaced under the
  /// same id. True if any did.
  Future<bool> revalidateCovers() async {
    var changed = false;
    for (final id in store.cachedCoverIds) {
      if (!_isCurrent()) break;
      try {
        final r = await client.fetchCover(
          id,
          ifModifiedSince: store.coverStamp(id),
        );
        if (!_isCurrent()) break;
        // A 404 is left alone: a deleted book is pruned with the shelf, and a
        // proxy in front of a stopped server says 404 too.
        if (isImage(r)) {
          store.saveCover(id, r.bodyBytes, r.headers['last-modified']);
          changed = true;
        }
      } catch (_) {
        break;
      }
    }
    return changed;
  }
}
