import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:lyceum/api/client.dart';

/// A 1x1 PNG.
final pixel = base64Decode(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA'
  '60e6kgAAAABJRU5ErkJggg==',
);

/// Enough of the Lyceum server to sync against. Positions follow the real one's
/// rules: last write wins on the client's `updated_at`, per (book, user).
class FakeServer {
  /// token -> user id
  final tokens = {'tok-ada': 1, 'tok-ben': 2};

  /// The shelf, shared by the household.
  final books = <int, Map<String, Object?>>{
    1: {'id': 1, 'title': 'Piranesi', 'author': 'Susanna Clarke'},
    2: {'id': 2, 'title': 'Dune', 'author': 'Frank Herbert'},
  };

  final positions = <String, Map<String, Object?>>{};
  final finished = <String, bool>{};

  /// Every request, as `METHOD path`.
  final requests = <String>[];
  final puts = <Map<String, Object?>>[];

  /// Holds a request's answer back after the server has worked it out, keyed
  /// by `METHOD path` (and host, if given as `host METHOD path`).
  final holds = <String, Completer<void>>{};

  bool down = false;

  /// Answer nothing at all.
  bool silent = false;

  /// Answer every route with this status (a proxy in front of a dead server).
  int? failWith;

  /// Fail writes only, the way a real error would.
  int? failWritesWith;

  String coverStamp = 'Mon, 01 Dec 2026 10:00:00 GMT';

  MockClient get transport => MockClient(handle);

  LyceumClient client({String token = 'tok-ada'}) => LyceumClient(
    baseUrl: 'http://lib.test',
    deviceId: 'phone',
    httpClient: _Bearer(transport, token),
    timeout: const Duration(seconds: 5),
  );

  Future<http.Response> handle(http.Request req) async {
    final response = await _answer(req);
    final what = '${req.method} ${req.url.path}';
    await (holds.remove('${req.url.host} $what') ?? holds.remove(what))?.future;
    return response;
  }

  Future<http.Response> _answer(http.Request req) async {
    final path = req.url.path;
    requests.add('${req.method} $path');
    if (down) throw http.ClientException('Connection refused', req.url);
    if (silent) return Completer<http.Response>().future;
    if (failWith case final status?) {
      return http.Response('404 page not found', status);
    }
    if (path == '/healthz') return http.Response('ok', 200);

    final token = (req.headers['Authorization'] ?? '').replaceFirst(
      'Bearer ',
      '',
    );
    // `other.test` is a library with auth off.
    final user = tokens[token] ?? (req.url.host == 'other.test' ? 1 : null);
    if (user == null) return http.Response('unauthorized', 401);
    if (req.method != 'GET' && failWritesWith != null) {
      return http.Response('nope', failWritesWith!);
    }

    final segments = req.url.pathSegments;
    if (path == '/auth/me' && req.method == 'PATCH') {
      return _json({'id': user, 'display_name': 'Renamed', 'is_owner': true});
    }
    if (path == '/auth/me') {
      return _json({
        'id': user,
        'email': 'u$user@lib.test',
        'display_name': user == 1 ? 'Ada' : 'Ben',
        'is_owner': user == 1,
      });
    }
    if (path == '/auth/session' && req.method == 'DELETE') {
      return http.Response('', 204);
    }
    if (path == '/library') {
      return _json([
        for (final b in books.values)
          {
            ...b,
            'cover_url': '/books/${b['id']}/cover',
            'finished': finished['${b['id']}/$user'] ?? false,
            if (positions['${b['id']}/$user'] case final p?) ...{
              'progress': p['progress'],
              'read_at': p['updated_at'],
            },
          },
      ]);
    }
    if (path == '/sync' && req.method == 'PUT') {
      final body = jsonDecode(req.body) as Map<String, dynamic>;
      puts.add(body);
      // The real server has no lookup here: a deleted book is a 500.
      if (!books.containsKey(body['book_id'])) {
        return http.Response('internal error', 500);
      }
      final key = '${body['book_id']}/$user';
      final old = positions[key];
      if (old == null ||
          !DateTime.parse(
            body['updated_at'] as String,
          ).isBefore(DateTime.parse(old['updated_at']! as String))) {
        positions[key] = body;
      }
      return _json(positions[key]!);
    }
    if (path == '/sync') {
      final p = positions['${req.url.queryParameters['book_id']}/$user'];
      return p == null ? http.Response('no reading position', 404) : _json(p);
    }
    if (segments.first == 'books') {
      final id = int.parse(segments[1]);
      if (!books.containsKey(id)) return http.Response('book not found', 404);
      if (segments.length == 2 && req.method == 'DELETE') {
        books.remove(id);
        return http.Response('', 204);
      }
      if (segments.length == 2) return _json(books[id]!);
      if (segments[2] == 'finished') {
        finished['$id/$user'] =
            (jsonDecode(req.body) as Map<String, dynamic>)['finished'] as bool;
        return http.Response('', 204);
      }
      if (segments[2] == 'cover') {
        if (req.headers['If-Modified-Since'] == coverStamp) {
          return http.Response('', 304);
        }
        return http.Response.bytes(
          pixel,
          200,
          headers: {'content-type': 'image/png', 'last-modified': coverStamp},
        );
      }
    }
    return http.Response('not found', 404);
  }

  http.Response _json(Object body) => http.Response(
    jsonEncode(body),
    200,
    headers: {'content-type': 'application/json'},
  );
}

class _Bearer extends http.BaseClient {
  _Bearer(this.inner, this.token);
  final http.Client inner;
  final String token;

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) {
    request.headers['Authorization'] = 'Bearer $token';
    return inner.send(request);
  }
}

Directory tempRoot() => Directory.systemTemp.createTempSync('lyceum-offline');
