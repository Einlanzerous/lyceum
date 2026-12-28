import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../offline/offline_providers.dart';
import '../theme/lyceum_colors.dart';

/// Whether a book is on the device: a brass icon when it is, a ring while it is
/// on its way, nothing otherwise (LYCM-184). Goes in a cover's bottom corner.
class DownloadBadge extends ConsumerWidget {
  const DownloadBadge({super.key, required this.bookId, this.size = 24});
  final int bookId;
  final double size;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final lyc = context.lyc;
    final state = ref.watch(downloadStateProvider(bookId));
    if (state == DownloadState.none) return const SizedBox.shrink();
    final done = state == DownloadState.downloaded;
    return Semantics(
      label: done ? 'Downloaded' : 'Downloading',
      excludeSemantics: true,
      child: Container(
        width: size,
        height: size,
        alignment: Alignment.center,
        decoration: BoxDecoration(
          color: lyc.pillOnCover,
          shape: BoxShape.circle,
        ),
        child: done
            ? Icon(
                Icons.download_done_rounded,
                size: size * 0.68,
                color: lyc.brassBright,
              )
            : SizedBox.square(
                dimension: size * 0.58,
                child: CircularProgressIndicator(
                  strokeWidth: size / 12,
                  color: lyc.brassBright,
                ),
              ),
      ),
    );
  }
}
