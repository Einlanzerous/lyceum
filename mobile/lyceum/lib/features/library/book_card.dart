import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../api/api_providers.dart';
import '../../api/models.dart';
import '../../offline/book_downloads.dart';
import '../../offline/offline_providers.dart';
import '../../theme/lyceum_colors.dart';
import '../../theme/lyceum_theme.dart';
import '../../widgets/cover_image.dart';
import '../../widgets/download_badge.dart';
import '../../widgets/unreachable.dart';
import 'book_selection.dart';
import 'library_controller.dart';

String _pct(double v) => '${(v * 100).round()}%';

/// Long-press action sheet for a library tile: download the book or remove the
/// download (LYCM-184), mark it read/unread, or remove it from the library.
/// Mirrors the web tile menu (LYCM-109), which has no downloads.
///
/// [onSettled] runs once a remove attempt resolves, whether or not it worked
/// (but not if the confirm was dismissed). The series sheet uses it to close
/// itself: it renders a snapshot of the group taken when it opened, so it would
/// otherwise keep offering a book that just went away — and on failure it would
/// cover the snackbar explaining why the book is still there. A failed download
/// is reported through [onDownloadFailed] first, for the same reason.
void showBookTileMenu(
  BuildContext context,
  WidgetRef ref,
  Book book, {
  VoidCallback? onSettled,
  VoidCallback? onDownloadFailed,
}) {
  final downloads = ref.read(bookDownloadsProvider);
  final state = ref.read(downloadStateProvider(book.id));
  showModalBottomSheet<void>(
    context: context,
    builder: (ctx) => SafeArea(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (downloads != null)
            switch (state) {
              DownloadState.none => ListTile(
                leading: Icon(Icons.download_rounded, color: context.lyc.brass),
                title: const Text('Download'),
                onTap: () {
                  Navigator.of(ctx).pop();
                  _download(context, downloads, book, onDownloadFailed);
                },
              ),
              DownloadState.downloading => ListTile(
                enabled: false,
                leading: const Icon(Icons.downloading_rounded),
                title: const Text('Downloading…'),
              ),
              DownloadState.downloaded => ListTile(
                leading: Icon(
                  Icons.file_download_off_rounded,
                  color: context.lyc.brass,
                ),
                title: const Text('Remove download'),
                onTap: () {
                  Navigator.of(ctx).pop();
                  downloads.remove(book.id);
                },
              ),
            },
          ListTile(
            leading: Icon(
              book.finished
                  ? Icons.remove_done_rounded
                  : Icons.done_all_rounded,
              color: context.lyc.brass,
            ),
            title: Text(book.finished ? 'Mark as unread' : 'Mark as read'),
            subtitle: Text(
              book.title,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            ),
            onTap: () {
              Navigator.of(ctx).pop();
              ref
                  .read(libraryControllerProvider.notifier)
                  .setFinished(book.id, !book.finished);
            },
          ),
          ListTile(
            leading: Icon(
              Icons.delete_outline_rounded,
              color: context.lyc.error,
            ),
            title: Text(
              'Remove from library',
              style: TextStyle(color: context.lyc.error),
            ),
            onTap: () {
              Navigator.of(ctx).pop();
              _confirmRemove(context, ref, book, onSettled);
            },
          ),
        ],
      ),
    ),
  );
}

Future<void> _download(
  BuildContext context,
  BookDownloads downloads,
  Book book,
  VoidCallback? onFailed,
) async {
  final messenger = ScaffoldMessenger.of(context);
  try {
    await downloads.ensure(book.id);
  } on DownloadAbandoned {
    // Signed out, or removed meanwhile: nobody is waiting for it.
  } catch (e) {
    onFailed?.call();
    if (!messenger.mounted) return;
    messenger.showSnackBar(
      SnackBar(
        content: Text(
          'Could not download “${book.title}”. '
          '${downloadFailure(e) ?? kUnreachableBody}',
        ),
      ),
    );
  }
}

/// Destructive, and it takes the book's file and reading positions with it, so
/// it always asks first.
Future<void> _confirmRemove(
  BuildContext context,
  WidgetRef ref,
  Book book,
  VoidCallback? onSettled,
) async {
  final messenger = ScaffoldMessenger.of(context);
  final confirmed = await showDialog<bool>(
    context: context,
    builder: (ctx) => AlertDialog(
      title: const Text('Remove book?'),
      content: Text(
        '“${book.title}” will be deleted from the library, along with your '
        'place in it. This cannot be undone.',
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(ctx).pop(false),
          child: const Text('Cancel'),
        ),
        TextButton(
          onPressed: () => Navigator.of(ctx).pop(true),
          child: Text('Remove', style: TextStyle(color: ctx.lyc.error)),
        ),
      ],
    ),
  );
  if (confirmed != true) return;

  Object? failure;
  try {
    await ref.read(libraryControllerProvider.notifier).remove(book.id);
  } catch (e) {
    failure = e;
  }
  // Let the host get out of the way first, so the snackbar is not posted
  // underneath a series sheet that is still covering the screen.
  onSettled?.call();
  if (failure != null) {
    messenger.showSnackBar(
      SnackBar(content: Text('Could not remove “${book.title}”: $failure')),
    );
  }
}

/// Grid tile: a 2:3 cover (or generated fallback) with an optional progress
/// pill and a brass seam, plus title/author beneath. Mirrors `BookCard.vue`.
class BookCard extends ConsumerWidget {
  const BookCard({
    super.key,
    required this.book,
    this.pinned = false,
    this.selected = false,
    this.compact = false,
  });
  final Book book;
  final bool pinned;

  /// The unfolded list pane's current pick: drawn with a brass outline.
  final bool selected;

  /// The list pane's narrow tile (frame 37): a one-line title, a green Read
  /// pill under finished books, and only the progress seam on the cover.
  final bool compact;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final lyc = context.lyc;
    final client = ref.watch(lyceumClientProvider);
    return GestureDetector(
      onTap: () => openBook(context, ref, book.id),
      onLongPress: () => showBookTileMenu(context, ref, book),
      behavior: HitTestBehavior.opaque,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          _SelectionOutline(
            selected: selected,
            child: AspectRatio(
              // Matches our cover source (Apple Books, ~366x600) so covers fill
              // edge-to-edge; see BoxFit.contain->cover note below.
              aspectRatio: 366 / 600,
              child: ClipRRect(
                borderRadius: BorderRadius.circular(LycRadii.cover),
                child: DecoratedBox(
                  decoration: BoxDecoration(
                    // Backs the letterbox bars left by BoxFit.contain, matching
                    // the web card surface.
                    color: lyc.surfaceRaised,
                    boxShadow: [
                      BoxShadow(
                        color: Colors.black.withValues(alpha: 0.4),
                        blurRadius: 18,
                        offset: const Offset(0, 6),
                      ),
                    ],
                  ),
                  child: Stack(
                    fit: StackFit.expand,
                    children: [
                      if (book.hasCover)
                        // cover, with the card aspect matched to the source: covers
                        // fill edge-to-edge and any residual aspect difference crops
                        // the sides, never the top banner / bottom author bar.
                        CoverImage(
                          url: client.coverUrl(book.id),
                          fallback: _FallbackCover(book: book),
                        )
                      else
                        _FallbackCover(book: book),
                      if (!compact && pinned && !book.finished)
                        const Positioned(
                          top: 8,
                          left: 8,
                          child: ContinuePill(),
                        ),
                      if (compact)
                        const SizedBox.shrink()
                      else if (book.finished)
                        const Positioned(top: 8, right: 8, child: _ReadPill())
                      else if (book.progress != null)
                        Positioned(
                          top: 8,
                          right: 8,
                          child: _ProgressPill(value: book.progress!),
                        ),
                      if (!book.finished && book.progress != null)
                        Positioned(
                          left: 0,
                          right: 0,
                          bottom: 0,
                          child: _ProgressSeam(value: book.progress!),
                        ),
                      Positioned(
                        right: compact ? 5 : 8,
                        bottom: compact ? 7 : 10,
                        child: DownloadBadge(
                          bookId: book.id,
                          size: compact ? 18 : 24,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
          if (compact) ...[
            const SizedBox(height: 6),
            Text(
              book.title,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                fontSize: 11,
                fontWeight: FontWeight.w700,
                color: lyc.text,
              ),
            ),
            if (book.finished) ...[
              const SizedBox(height: 3),
              const _ReadChip(),
            ],
          ] else ...[
            const SizedBox(height: 10),
            Text(
              book.title,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                fontSize: 13,
                fontWeight: FontWeight.w700,
                color: lyc.text,
                height: 1.25,
              ),
            ),
            const SizedBox(height: 2),
            Text(
              book.author,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(fontSize: 11.5, color: lyc.dim),
            ),
          ],
        ],
      ),
    );
  }
}

/// The brass 2px outline, offset 2px, around the selected cover (frame 37).
/// Drawn outside the tile's bounds so the cover itself does not shift.
class _SelectionOutline extends StatelessWidget {
  const _SelectionOutline({required this.selected, required this.child});
  final bool selected;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    if (!selected) return child;
    return Stack(
      clipBehavior: Clip.none,
      children: [
        child,
        Positioned(
          left: -4,
          top: -4,
          right: -4,
          bottom: -4,
          child: IgnorePointer(
            child: DecoratedBox(
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(LycRadii.cover + 2),
                border: Border.all(color: context.lyc.brass, width: 2),
              ),
            ),
          ),
        ),
      ],
    );
  }
}

/// The small green "Read" label under a finished cover in the list pane.
class _ReadChip extends StatelessWidget {
  const _ReadChip();
  @override
  Widget build(BuildContext context) {
    final success = context.lyc.success;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
      decoration: BoxDecoration(
        color: success.withValues(alpha: 0.14),
        borderRadius: BorderRadius.circular(5),
      ),
      child: Text(
        '✓ Read',
        style: TextStyle(
          fontSize: 9,
          fontWeight: FontWeight.w700,
          color: success,
        ),
      ),
    );
  }
}

/// A book's cover at whatever size the parent gives it, falling back to the
/// generated hatch tile. Used by the unfolded detail pane.
class BookCoverArt extends ConsumerWidget {
  const BookCoverArt({super.key, required this.book});
  final Book book;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final client = ref.watch(lyceumClientProvider);
    return ClipRRect(
      borderRadius: BorderRadius.circular(LycRadii.cover),
      child: book.hasCover
          ? CoverImage(
              url: client.coverUrl(book.id),
              fallback: _FallbackCover(book: book, compact: true),
            )
          : _FallbackCover(book: book),
    );
  }
}

/// List row: small thumb + title/author + progress %. Mirrors the web list view.
class BookListTile extends ConsumerWidget {
  const BookListTile({super.key, required this.book});
  final Book book;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final lyc = context.lyc;
    final client = ref.watch(lyceumClientProvider);
    return GestureDetector(
      onTap: () => context.push('/reader/${book.id}'),
      onLongPress: () => showBookTileMenu(context, ref, book),
      behavior: HitTestBehavior.opaque,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 8),
        child: Row(
          children: [
            ClipRRect(
              borderRadius: BorderRadius.circular(4),
              child: SizedBox(
                width: 38,
                height: 56,
                child: Stack(
                  fit: StackFit.expand,
                  children: [
                    if (book.hasCover)
                      CoverImage(
                        url: client.coverUrl(book.id),
                        fallback: _FallbackCover(book: book, compact: true),
                      )
                    else
                      _FallbackCover(book: book, compact: true),
                    Positioned(
                      right: 2,
                      bottom: 2,
                      child: DownloadBadge(bookId: book.id, size: 17),
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(width: 14),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    book.title,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontSize: 14.5,
                      fontWeight: FontWeight.w700,
                      color: lyc.text,
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    book.author,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(fontSize: 12.5, color: lyc.dim),
                  ),
                ],
              ),
            ),
            if (book.progress != null)
              Text(
                _pct(book.progress!),
                style: TextStyle(
                  fontSize: 12.5,
                  fontWeight: FontWeight.w700,
                  color: lyc.brass,
                ),
              ),
          ],
        ),
      ),
    );
  }
}

/// Brass "Continue" chip marking the pinned current-read tile.
class ContinuePill extends StatelessWidget {
  const ContinuePill({super.key});
  @override
  Widget build(BuildContext context) {
    final lyc = context.lyc;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: lyc.brass,
        borderRadius: BorderRadius.circular(LycRadii.pill),
      ),
      child: Text(
        '▸ Continue',
        style: TextStyle(
          fontSize: 10.5,
          fontWeight: FontWeight.w700,
          color: lyc.onBrass,
        ),
      ),
    );
  }
}

/// Green "Read" chip shown on a book marked finished.
class _ReadPill extends StatelessWidget {
  const _ReadPill();
  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: context.lyc.success,
        borderRadius: BorderRadius.circular(LycRadii.pill),
      ),
      child: const Text(
        '✓ Read',
        style: TextStyle(
          fontSize: 10.5,
          fontWeight: FontWeight.w700,
          color: Colors.white,
        ),
      ),
    );
  }
}

class _ProgressPill extends StatelessWidget {
  const _ProgressPill({required this.value});
  final double value;

  @override
  Widget build(BuildContext context) {
    final lyc = context.lyc;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: lyc.pillOnCover,
        borderRadius: BorderRadius.circular(LycRadii.pill),
      ),
      child: Text(
        _pct(value),
        style: TextStyle(
          fontSize: 11,
          fontWeight: FontWeight.w700,
          color: lyc.brassBright,
        ),
      ),
    );
  }
}

class _ProgressSeam extends StatelessWidget {
  const _ProgressSeam({required this.value});
  final double value;

  @override
  Widget build(BuildContext context) {
    final lyc = context.lyc;
    return SizedBox(
      height: 3,
      child: Row(
        // Stretch, or the bare ColoredBoxes get loose constraints and collapse
        // to zero height: the seam was invisible before this.
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Expanded(
            flex: (value.clamp(0, 1) * 1000).round(),
            child: ColoredBox(color: lyc.brass),
          ),
          Expanded(
            flex: 1000 - (value.clamp(0, 1) * 1000).round(),
            child: ColoredBox(color: lyc.pillOnCover),
          ),
        ],
      ),
    );
  }
}

/// Generated cover tile when a book has no cover image (or it fails to load):
/// the title in Archivo 800 over a subtle diagonal hatch, with a brass tick.
class _FallbackCover extends StatelessWidget {
  const _FallbackCover({required this.book, this.compact = false});
  final Book book;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final lyc = context.lyc;
    return CustomPaint(
      painter: _HatchPainter(
        base: lyc.surfaceRaised,
        line: lyc.border,
        tick: book.progress != null ? lyc.brass : lyc.borderStrong,
      ),
      child: compact
          ? const SizedBox.expand()
          : LayoutBuilder(
              builder: (context, box) {
                // The list pane's ~85dp tiles: smaller type, no author, so a
                // title wraps at word boundaries instead of mid-word.
                final narrow = box.maxWidth < 120;
                return Padding(
                  padding: EdgeInsets.all(narrow ? 8 : 14),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisAlignment: MainAxisAlignment.end,
                    children: [
                      Text(
                        book.title,
                        maxLines: 4,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontFamily: kDisplayFont,
                          fontSize: narrow ? 11 : 17,
                          height: 1.15,
                          fontWeight: FontWeight.w800,
                          color: lyc.text,
                        ),
                      ),
                      if (!narrow) ...[
                        const SizedBox(height: 6),
                        Text(
                          book.author,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(fontSize: 11, color: lyc.muted),
                        ),
                      ],
                    ],
                  ),
                );
              },
            ),
    );
  }
}

class _HatchPainter extends CustomPainter {
  _HatchPainter({required this.base, required this.line, required this.tick});
  final Color base;
  final Color line;
  final Color tick;

  @override
  void paint(Canvas canvas, Size size) {
    final rect = Offset.zero & size;
    canvas.drawRect(rect, Paint()..color = base);
    final linePaint = Paint()
      ..color = line
      ..strokeWidth = 1;
    const gap = 14.0;
    for (double x = -size.height; x < size.width; x += gap) {
      canvas.drawLine(
        Offset(x, size.height),
        Offset(x + size.height, 0),
        linePaint,
      );
    }
    // Top-left tick.
    canvas.drawRect(Rect.fromLTWH(0, 0, 18, 4), Paint()..color = tick);
  }

  @override
  bool shouldRepaint(_HatchPainter old) =>
      old.base != base || old.line != line || old.tick != tick;
}
