/// The server the reader WebView talks to (LYCM-178).
///
/// It listens on 127.0.0.1 inside the app and answers from the device: the
/// bundled reader page, and the handful of API routes that page calls. It is
/// never a proxy; what has to reach the Lyceum server goes through the queue in
/// `offline/`. That is what makes a book open the same way with no signal.
///
/// Any app on the phone can connect to a loopback port, so every request must
/// carry a secret made fresh for this run of the app. The WebView has it as a
/// cookie, which no other app can read.
library;

import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'dart:typed_data';

import '../../offline/offline_store.dart';
import '../../offline/offline_sync.dart';

/// Whose books the reader page is served from, and how to send what it saves.
class ReaderSession {
  const ReaderSession({
    required this.store,
    required this.sync,
    required this.flush,
  });
  final OfflineStore store;
  final OfflineSync sync;

  /// Try to send the queue now, without anyone waiting on it.
  final void Function() flush;
}

/// The built reader: file paths relative to its root, and how to read one.
class ReaderBundle {
  const ReaderBundle({required this.files, required this.read});
  final Set<String> files;
  final Future<Uint8List> Function(String path) read;

  bool get isBuilt => files.contains('index.html');
}

class LoopbackServer {
  LoopbackServer({this.preferredPort = 41780})
    : secret = base64UrlEncode(
        List.generate(32, (_) => Random.secure().nextInt(256)),
      ).replaceAll('=', '');

  static const cookieName = 'lyceum_reader';

  /// The page's saved settings (line spacing, unfolded layout) belong to its
  /// origin, port included, so the same port is asked for every time.
  final int preferredPort;
  final String secret;

  HttpServer? _server;
  ReaderBundle? _bundle;
  ReaderSession? _session;

  /// Serve [session] and return the origin, starting the server if need be. It
  /// then stays up: the page's last save can arrive after its screen is gone.
  Future<String> open(ReaderBundle bundle, ReaderSession session) async {
    _bundle = bundle;
    _session = session;
    final server = _server ??= await _bind();
    return 'http://127.0.0.1:${server.port}';
  }

  Future<HttpServer> _bind() async {
    HttpServer server;
    try {
      server = await HttpServer.bind(
        InternetAddress.loopbackIPv4,
        preferredPort,
      );
    } on SocketException {
      // Somebody else has it. The settings above start over this once.
      server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    }
    server.listen(
      _handle,
      onDone: () {
        if (_server == server) _server = null;
      },
    );
    return server;
  }

  Future<void> close() async {
    final server = _server;
    _server = null;
    await server?.close(force: true);
  }

  Future<void> _handle(HttpRequest request) async {
    final response = request.response;
    // The files are already on the device; a second copy in the WebView's cache
    // would only cost space and go stale.
    response.headers.set(HttpHeaders.cacheControlHeader, 'no-store');
    try {
      final allowed = request.cookies.any(
        (c) => c.name == cookieName && c.value == secret,
      );
      if (allowed) {
        await _route(request);
      } else {
        _text(response, HttpStatus.forbidden, 'forbidden');
      }
    } on FormatException {
      _text(response, HttpStatus.badRequest, 'bad request');
    } catch (_) {
      try {
        _text(response, HttpStatus.internalServerError, 'internal error');
      } catch (_) {
        // Headers already sent: closing short is how the page finds out.
      }
    }
    try {
      await response.close();
    } catch (_) {
      // The page went away mid-answer.
    }
  }

  static final _book = RegExp(r'^/books/(\d{1,15})$');
  static final _bookPart = RegExp(r'^/books/(\d{1,15})/(file|finished)$');
  static final _reader = RegExp(r'^/reader/\d{1,15}$');

  Future<void> _route(HttpRequest request) async {
    final session = _session!;
    final store = session.store;
    final response = request.response;
    final path = request.uri.path;
    final get = request.method == 'GET', put = request.method == 'PUT';

    if (get && path == '/auth/me') {
      final account = store.readAccount();
      return account == null
          ? _text(response, HttpStatus.notFound, 'no account')
          : _json(response, account.toJson());
    }
    if (get && path == '/sync') {
      final id = int.parse(request.uri.queryParameters['book_id'] ?? '');
      final at = await session.sync.resumePosition(id);
      return at == null
          ? _text(response, HttpStatus.notFound, 'no reading position')
          : _json(response, _position(id, at.cfi, at.progress, at.updatedAt));
    }
    if (put && path == '/sync') {
      final body = await _body(request);
      final id = body['book_id'], cfi = body['cfi'];
      final progress = body['progress'], at = body['updated_at'];
      if (id is! int ||
          cfi is! String ||
          cfi.isEmpty ||
          progress is! num ||
          progress < 0 ||
          progress > 1 ||
          at is! String) {
        throw const FormatException();
      }
      store.recordTurn(
        id,
        cfi: cfi,
        progress: progress.toDouble(),
        at: DateTime.parse(at),
      );
      session.flush();
      return _json(response, _position(id, cfi, progress, at));
    }
    if (_book.firstMatch(path) case final m? when get) {
      final book = store.readBookJson(int.parse(m[1]!));
      return book == null
          ? _text(response, HttpStatus.notFound, 'book not found')
          : _json(response, book);
    }
    if (_bookPart.firstMatch(path) case final m?) {
      final id = int.parse(m[1]!);
      if (get && m[2] == 'file') return _file(response, store.bookFile(id));
      if (put && m[2] == 'finished') {
        final finished = (await _body(request))['finished'];
        if (finished is! bool) throw const FormatException();
        if (await session.sync.markFinished(id, finished)) {
          return _text(response, HttpStatus.notFound, 'book not found');
        }
        session.flush();
        response.statusCode = HttpStatus.noContent;
        return;
      }
    }
    if (get) {
      final bundle = _bundle!;
      final name = _reader.hasMatch(path) ? 'index.html' : path.substring(1);
      if (bundle.files.contains(name)) {
        response.headers.contentType = _type(name);
        response.add(await bundle.read(name));
        return;
      }
    }
    _text(response, HttpStatus.notFound, 'not found');
  }

  Map<String, Object?> _position(int id, String cfi, num progress, String at) =>
      {
        'book_id': id,
        'device_id': _session!.sync.client.deviceId,
        'cfi': cfi,
        'progress': progress,
        'updated_at': at,
      };

  static Future<Map<String, dynamic>> _body(HttpRequest request) async {
    final bytes = BytesBuilder(copy: false);
    await for (final chunk in request) {
      bytes.add(chunk);
      if (bytes.length > 64 * 1024) throw const FormatException();
    }
    final json = jsonDecode(utf8.decode(bytes.takeBytes()));
    return json is Map<String, dynamic> ? json : throw const FormatException();
  }

  static Future<void> _file(HttpResponse response, File file) async {
    final RandomAccessFile open;
    try {
      open = await file.open();
    } on FileSystemException {
      return _text(response, HttpStatus.notFound, 'not downloaded');
    }
    // Read through one handle, so a file swapped in meanwhile cannot mix in.
    try {
      final length = await open.length();
      response.headers.contentType = ContentType('application', 'epub+zip');
      response.contentLength = length;
      await response.addStream(() async* {
        while (true) {
          final chunk = await open.read(256 * 1024);
          if (chunk.isEmpty) return;
          yield chunk;
        }
      }());
    } finally {
      await open.close();
    }
  }

  static void _json(HttpResponse response, Object body) {
    response.headers.contentType = ContentType.json;
    response.write(jsonEncode(body));
  }

  static void _text(HttpResponse response, int status, String body) {
    response.statusCode = status;
    response.headers.contentType = ContentType.text;
    response.write(body);
  }

  static ContentType _type(String name) => switch (name.split('.').last) {
    'html' => ContentType.html,
    'js' => ContentType('text', 'javascript', charset: 'utf-8'),
    'css' => ContentType('text', 'css', charset: 'utf-8'),
    'svg' => ContentType('image', 'svg+xml'),
    'png' => ContentType('image', 'png'),
    'ico' => ContentType('image', 'x-icon'),
    'woff' => ContentType('font', 'woff'),
    'woff2' => ContentType('font', 'woff2'),
    'webmanifest' => ContentType('application', 'manifest+json'),
    _ => ContentType.binary,
  };
}
