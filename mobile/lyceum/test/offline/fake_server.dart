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

  /// Each book's file and the date it carries.
  final files = <int, (List<int>, String)>{
    1: (fakeEpub(), 'Mon, 01 Dec 2026 10:00:00 GMT'),
    2: (fakeEpub(), 'Mon, 01 Dec 2026 10:00:00 GMT'),
  };

  /// Every file request's headers.
  final fileRequests = <Map<String, String>>[];

  /// Break a file's transfer off after this many bytes, once per entry.
  final cuts = <int>[];

  MockClient get transport => MockClient.streaming((req, body) async {
    if (req.method == 'GET' &&
        req.url.path.endsWith('/file') &&
        !down &&
        !silent &&
        failWith == null) {
      return _file(req);
    }
    final whole = http.Request(req.method, req.url)
      ..headers.addAll(req.headers)
      ..bodyBytes = await body.toBytes();
    final r = await handle(whole);
    return http.StreamedResponse(
      Stream.value(r.bodyBytes),
      r.statusCode,
      contentLength: r.bodyBytes.length,
      headers: r.headers,
    );
  });

  /// The rules `http.ServeContent` applies: If-Modified-Since first, then a
  /// Range that If-Range still allows.
  Future<http.StreamedResponse> _file(http.BaseRequest req) async {
    requests.add('GET ${req.url.path}');
    fileRequests.add({...req.headers});
    await holds.remove('GET ${req.url.path}')?.future;
    final held = files[int.parse(req.url.pathSegments[1])];
    if (held == null) {
      return http.StreamedResponse(
        Stream.value(utf8.encode('book not found\n')),
        404,
      );
    }
    final (bytes, stamp) = held;
    if (stamp.isNotEmpty && req.headers['if-modified-since'] == stamp) {
      return http.StreamedResponse(const Stream.empty(), 304);
    }
    var from = 0;
    final range = req.headers['range'];
    if (range != null && req.headers['if-range'] == stamp) {
      from = int.parse(range.substring('bytes='.length, range.length - 1));
      if (from >= bytes.length) {
        return http.StreamedResponse(const Stream.empty(), 416);
      }
    }
    final rest = bytes.sublist(from);
    final cut = cuts.isEmpty ? null : cuts.removeAt(0);
    return http.StreamedResponse(
      () async* {
        if (cut == null) {
          yield rest;
        } else {
          yield rest.sublist(0, cut);
          throw http.ClientException('Connection closed');
        }
      }(),
      from > 0 ? 206 : 200,
      contentLength: rest.length,
      headers: {
        if (stamp.isNotEmpty) 'last-modified': stamp,
        if (from > 0)
          'content-range': 'bytes $from-${bytes.length - 1}/${bytes.length}',
      },
    );
  }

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

/// A zip holding one stored file of [size] bytes, each of them [fill].
List<int> fakeEpub({int size = 4000, int fill = 65}) {
  final name = ascii.encode('META-INF/container.xml');
  List<int> le(int v, int n) => [
    for (var i = 0; i < n; i++) v >> (8 * i) & 255,
  ];
  final sizes = [...le(size, 4), ...le(size, 4), ...le(name.length, 2)];
  final local = [
    ...le(0x04034b50, 4), ...le(20, 2), ...le(0, 2), ...le(0, 2), //
    ...le(0, 4), ...le(0, 4), ...sizes, ...le(0, 2), ...name,
    ...List.filled(size, fill),
  ];
  final central = [
    ...le(0x02014b50, 4), ...le(20, 2), ...le(20, 2), ...le(0, 2), //
    ...le(0, 2), ...le(0, 4), ...le(0, 4), ...sizes,
    ...List.filled(12, 0), ...le(0, 4), ...name,
  ];
  return [
    ...local, ...central, //
    ...le(0x06054b50, 4), ...le(0, 4), ...le(1, 2), ...le(1, 2),
    ...le(central.length, 4), ...le(local.length, 4), ...le(0, 2),
  ];
}

Directory tempRoot() => Directory.systemTemp.createTempSync('lyceum-offline');
