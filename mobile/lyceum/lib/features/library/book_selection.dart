import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../api/models.dart';
import '../../widgets/breakpoints.dart';
import 'shelf.dart';

/// The book shown in the unfolded detail pane (LYCM-146), or null before the
/// reader has picked one. Held above the screen so it survives the reader
/// route being pushed over the library and a fold/unfold in between.
class SelectedBookController extends Notifier<int?> {
  @override
  int? build() => null;

  void select(int? id) => state = id;
}

final selectedBookIdProvider = NotifierProvider<SelectedBookController, int?>(
  SelectedBookController.new,
);

/// The book the detail pane should show: the explicit pick if it is still on
/// the shelf, otherwise the pinned current read (the book frame 37 shows
/// selected), otherwise nothing.
///
/// Falling back to the current read is an assumption: the frame never draws the
/// "nothing selected" state (epic open question 4).
Book? resolveSelection(List<Book> books, int? selectedId) {
  if (selectedId != null) {
    for (final b in books) {
      if (b.id == selectedId) return b;
    }
  }
  final pin = pinnedBookId(books);
  if (pin == null) return null;
  for (final b in books) {
    if (b.id == pin) return b;
  }
  return null;
}

/// What tapping a book does: open the reader on a phone, but on the unfolded
/// layout just fill the detail pane. Reads the width at tap time.
void openBook(BuildContext context, WidgetRef ref, int bookId) {
  if (isWideLayout(context)) {
    ref.read(selectedBookIdProvider.notifier).select(bookId);
  } else {
    context.push('/reader/$bookId');
  }
}
