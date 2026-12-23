// Wire models mirroring `web/src/api/types.ts` and the Go `*JSON` shapes.
// Hand-written (de)serialization — no build_runner, matching Argosy's
// lightweight approach.

class Book {
  const Book({
    required this.id,
    required this.title,
    required this.author,
    required this.coverUrl,
    this.progress,
    this.addedAt,
    this.readAt,
    this.series,
    this.seriesIndex,
    this.finished = false,
    this.reviewState,
    this.reviewFlags = const [],
    this.duplicateOf,
    this.description,
    this.publishedYear,
  });

  final int id;
  final String title;
  final String author;

  /// Relative cover path (`/books/{id}/cover`) or `""` when the book has no
  /// cover. Combine with the client's base URL for an absolute image URL.
  final String coverUrl;

  /// Reading progress in `0..1`, or null when the book was never opened.
  final double? progress;

  /// RFC3339 timestamp the book was ingested; backs the "recently added" sort.
  final String? addedAt;

  /// RFC3339 timestamp of the latest reading position; pins the current read.
  final String? readAt;

  /// Series the book belongs to, or null/"" when it is a standalone (LYCM-36).
  final String? series;

  /// 1-based position within [series], or null when unknown.
  final double? seriesIndex;

  /// True when the book has been explicitly marked read (independent of progress).
  final bool finished;

  /// Ingest-QC state (LYCM-58): `"pending"` for a book held off the shelf,
  /// null for one already on it. The shelf query filters pending books out
  /// server-side, so only the review queue ever sees a non-null value.
  final String? reviewState;

  /// Stable issue codes for a pending book — `no_isbn`, `no_cover`,
  /// `low_quality_cover`, `suspicious_title`, `possible_duplicate`, `path_mismatch`. Empty for a
  /// published book. Unknown codes are shown verbatim rather than dropped: a
  /// server newer than the app is the normal case for a self-hosted install,
  /// and a flag nobody can see is worse than an ugly one.
  final List<String> reviewFlags;

  /// The book this one is a suspected copy of (LYCM-113), or null. Nulled
  /// server-side once that book is deleted, so a `possible_duplicate` flag can
  /// outlive its pointer — the review UI has to handle the flag alone.
  final int? duplicateOf;

  /// Plain-text blurb from the EPUB (LYCM-148), or null when it has none.
  final String? description;

  /// Four-digit year from the EPUB's dc:date, or null when unknown. This is the
  /// edition's date at best, not necessarily the work's.
  final int? publishedYear;

  bool get hasCover => coverUrl.isNotEmpty;

  Book copyWith({bool? finished}) => Book(
    id: id,
    title: title,
    author: author,
    coverUrl: coverUrl,
    progress: progress,
    addedAt: addedAt,
    readAt: readAt,
    series: series,
    seriesIndex: seriesIndex,
    finished: finished ?? this.finished,
    reviewState: reviewState,
    reviewFlags: reviewFlags,
    duplicateOf: duplicateOf,
    description: description,
    publishedYear: publishedYear,
  );

  factory Book.fromJson(Map<String, dynamic> json) => Book(
    id: (json['id'] as num).toInt(),
    title: (json['title'] as String?) ?? '',
    author: (json['author'] as String?) ?? '',
    coverUrl: (json['cover_url'] as String?) ?? '',
    progress: (json['progress'] as num?)?.toDouble(),
    addedAt: json['added_at'] as String?,
    readAt: json['read_at'] as String?,
    series: json['series'] as String?,
    seriesIndex: (json['series_index'] as num?)?.toDouble(),
    finished: (json['finished'] as bool?) ?? false,
    reviewState: json['review_state'] as String?,
    reviewFlags: [
      for (final f in (json['review_flags'] as List<dynamic>? ?? const []))
        if (f is String) f,
    ],
    duplicateOf: (json['duplicate_of'] as num?)?.toInt(),
    description: _nonEmpty(json['description'] as String?),
    publishedYear: _year((json['published_year'] as num?)?.toInt()),
  );
}

String? _nonEmpty(String? s) =>
    (s == null || s.trim().isEmpty) ? null : s.trim();

int? _year(int? y) => (y == null || y <= 0) ? null : y;

class Position {
  const Position({
    required this.bookId,
    required this.deviceId,
    required this.cfi,
    required this.progress,
    required this.updatedAt,
  });

  final int bookId;
  final String deviceId;
  final String cfi;
  final double progress;

  /// ISO-8601 timestamp; drives last-write-wins on the server.
  final String updatedAt;

  factory Position.fromJson(Map<String, dynamic> json) => Position(
    bookId: (json['book_id'] as num).toInt(),
    deviceId: (json['device_id'] as String?) ?? '',
    cfi: (json['cfi'] as String?) ?? '',
    progress: (json['progress'] as num?)?.toDouble() ?? 0,
    updatedAt: (json['updated_at'] as String?) ?? '',
  );

  Map<String, dynamic> toJson() => {
    'book_id': bookId,
    'device_id': deviceId,
    'cfi': cfi,
    'progress': progress,
    'updated_at': updatedAt,
  };
}

// --- Accounts (LYCM-801/804) -------------------------------------------------

/// A person with an account on this server. Carries no token material — a token
/// is returned exactly once, by the call that mints it.
class Account {
  const Account({
    required this.id,
    required this.email,
    required this.displayName,
    required this.isOwner,
  });

  final int id;
  final String email;
  final String displayName;
  final bool isOwner;

  /// The avatar letter. Generated locally — no gravatar, no network, works
  /// offline. Falls back to the "Reader" initial for an account with no name.
  String get initial {
    final name = displayName.trim();
    return (name.isNotEmpty ? name[0] : 'R').toUpperCase();
  }

  Map<String, dynamic> toJson() => {
    'id': id,
    'email': email,
    'display_name': displayName,
    'is_owner': isOwner,
  };

  factory Account.fromJson(Map<String, dynamic> json) => Account(
    id: (json['id'] as num).toInt(),
    email: (json['email'] as String?) ?? '',
    displayName: (json['display_name'] as String?) ?? '',
    isOwner: (json['is_owner'] as bool?) ?? false,
  );
}

/// One signed-in device belonging to the caller (`GET /auth/sessions`).
///
/// [current] is marked *server-side* (it hashes the token the request rode in
/// on), so the client must never try to guess it by matching labels — two phones
/// can carry the same one.
class DeviceSession {
  const DeviceSession({
    required this.id,
    required this.deviceLabel,
    required this.createdAt,
    required this.lastSeenAt,
    required this.current,
  });

  final int id;
  final String deviceLabel;
  final DateTime? createdAt;

  /// Null when the session has never been used since it was minted.
  final DateTime? lastSeenAt;
  final bool current;

  factory DeviceSession.fromJson(Map<String, dynamic> json) => DeviceSession(
    id: (json['id'] as num).toInt(),
    deviceLabel: (json['device_label'] as String?) ?? '',
    createdAt: DateTime.tryParse((json['created_at'] as String?) ?? ''),
    lastSeenAt: DateTime.tryParse((json['last_seen_at'] as String?) ?? ''),
    current: (json['current'] as bool?) ?? false,
  );
}

/// A household member as the owner sees them (`GET /admin/users`) — the account
/// plus enough metadata to tell an active housemate from one who was invited and
/// never showed up.
class Member {
  const Member({
    required this.account,
    required this.lastSeenAt,
    required this.inviteExpiresAt,
    required this.sessionCount,
  });

  final Account account;

  /// Null when they have never signed in on any device.
  final DateTime? lastSeenAt;

  /// Null unless an unredeemed invite is outstanding.
  final DateTime? inviteExpiresAt;
  final int sessionCount;

  int get id => account.id;
  String get displayName => account.displayName;
  bool get isOwner => account.isOwner;

  /// An invite was issued and never redeemed. A member with *both* an
  /// outstanding invite and a sign-in (re-invited for a second device) is
  /// active, not pending — so the sign-in wins.
  bool get isPending => inviteExpiresAt != null && lastSeenAt == null;

  factory Member.fromJson(Map<String, dynamic> json) => Member(
    account: Account.fromJson(json),
    lastSeenAt: DateTime.tryParse((json['last_seen_at'] as String?) ?? ''),
    inviteExpiresAt: DateTime.tryParse(
      (json['invite_expires_at'] as String?) ?? '',
    ),
    sessionCount: (json['session_count'] as num?)?.toInt() ?? 0,
  );
}

/// A freshly minted invite. [token] is plaintext and **unrecoverable** — the
/// server hashes it and this is the only time it exists in the clear.
class Invite {
  const Invite({
    required this.user,
    required this.token,
    required this.pairingCode,
    this.signInUrl,
  });

  final Account user;
  final String token;

  /// The short, human-typeable code that stands for the same invite (LYCM-88).
  final String pairingCode;

  /// The same invite as a scannable link, built by the server from the origin a
  /// phone can actually reach (LYCM-102). Null unless the server was told one —
  /// this device's own server URL is then the sensible fallback, but it is only a
  /// fallback: on a LAN address it is useless to anyone off the network.
  final String? signInUrl;

  factory Invite.fromJson(Map<String, dynamic> json) {
    // Blank is not a link: an empty or whitespace value would read as "the server
    // told us an origin" and win over the fallback, producing a QR pointing
    // nowhere. Fold it back to null so the caller's fallback survives.
    final url = (json['sign_in_url'] as String?)?.trim();

    return Invite(
      user: Account.fromJson(json['user'] as Map<String, dynamic>),
      token: (json['invite_token'] as String?) ?? '',
      pairingCode: (json['pairing_code'] as String?) ?? '',
      signInUrl: (url == null || url.isEmpty) ? null : url,
    );
  }
}

/// Physical-library inventory row (ISBN-keyed). Included for completeness;
/// the first release focuses on the digital shelf.
class InventoryItem {
  const InventoryItem({
    required this.id,
    required this.isbn,
    required this.state,
    this.title,
    this.author,
    this.bookId,
  });

  final int id;
  final String isbn;
  final String state; // owned | wanted | acquiring | ingested
  final String? title;
  final String? author;
  final int? bookId;

  factory InventoryItem.fromJson(Map<String, dynamic> json) => InventoryItem(
    id: (json['id'] as num).toInt(),
    isbn: (json['isbn'] as String?) ?? '',
    state: (json['state'] as String?) ?? 'owned',
    title: json['title'] as String?,
    author: json['author'] as String?,
    bookId: (json['book_id'] as num?)?.toInt(),
  );
}

/// One ISBN captured by the scanner, awaiting flush to a batch (LYCM-602). The
/// wire shape matches the Go `scanJSON`: `{isbn, captured_at, source}`.
class ScannedIsbn {
  const ScannedIsbn({
    required this.isbn,
    required this.capturedAt,
    this.source = 'camera',
  });

  /// Canonical ISBN-13 (already normalized by the scanner).
  final String isbn;

  /// When the scan happened; serialized as RFC3339 UTC.
  final DateTime capturedAt;

  /// How it was captured: `camera` (barcode) or `manual` (typed/pasted).
  final String source;

  Map<String, dynamic> toJson() => {
    'isbn': isbn,
    'captured_at': capturedAt.toUtc().toIso8601String(),
    'source': source,
  };

  factory ScannedIsbn.fromJson(Map<String, dynamic> json) => ScannedIsbn(
    isbn: (json['isbn'] as String?) ?? '',
    capturedAt:
        DateTime.tryParse((json['captured_at'] as String?) ?? '')?.toUtc() ??
        DateTime.fromMillisecondsSinceEpoch(0, isUtc: true),
    source: (json['source'] as String?) ?? 'camera',
  );
}

/// Per-status tally the server returns for a reviewed batch. The phone shows it
/// as a read-only summary; review/confirm happens on web/desktop.
class BatchCounts {
  const BatchCounts({
    this.ready = 0,
    this.review = 0,
    this.noMatch = 0,
    this.duplicate = 0,
    this.confirmed = 0,
    this.skipped = 0,
  });

  final int ready;
  final int review;
  final int noMatch;
  final int duplicate;
  final int confirmed;
  final int skipped;

  int get total => ready + review + noMatch + duplicate + confirmed + skipped;

  factory BatchCounts.fromJson(Map<String, dynamic>? json) {
    int at(String k) => (json?[k] as num?)?.toInt() ?? 0;
    return BatchCounts(
      ready: at('ready'),
      review: at('review'),
      noMatch: at('no_match'),
      duplicate: at('duplicate'),
      confirmed: at('confirmed'),
      skipped: at('skipped'),
    );
  }
}

/// One resolved scan in a batch. Only the fields the phone renders read-only.
class Candidate {
  const Candidate({
    required this.isbn,
    required this.status,
    this.title,
    this.author,
  });

  final String isbn;

  /// ready | review | no_match | duplicate | confirmed | skipped.
  final String status;
  final String? title;
  final String? author;

  factory Candidate.fromJson(Map<String, dynamic> json) => Candidate(
    isbn: (json['isbn'] as String?) ?? '',
    status: (json['status'] as String?) ?? '',
    title: json['title'] as String?,
    author: json['author'] as String?,
  );
}

/// A review batch created from a set of scans (LYCM-603). The phone creates one
/// and shows its result; the actual verify/confirm is a web/desktop step.
class Batch {
  const Batch({
    required this.id,
    required this.status,
    required this.counts,
    required this.candidates,
  });

  final int id;
  final String status;
  final BatchCounts counts;
  final List<Candidate> candidates;

  factory Batch.fromJson(Map<String, dynamic> json) => Batch(
    id: (json['id'] as num).toInt(),
    status: (json['status'] as String?) ?? '',
    counts: BatchCounts.fromJson(json['counts'] as Map<String, dynamic>?),
    candidates: ((json['candidates'] as List<dynamic>?) ?? const [])
        .map((e) => Candidate.fromJson(e as Map<String, dynamic>))
        .toList(growable: false),
  );
}
