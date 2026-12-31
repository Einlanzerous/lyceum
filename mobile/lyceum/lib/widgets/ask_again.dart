import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// Called from `initState`: a list that failed last time is asked for again,
/// instead of showing an error that may be long out of date (LYCM-175).
///
/// It waits for the first frame because Riverpod refuses a change to a provider
/// while the tree is being built.
void askAgainIfFailed<T>(WidgetRef ref, FutureProvider<T> provider) {
  if (!ref.exists(provider) || !ref.read(provider).hasError) return;
  WidgetsBinding.instance.addPostFrameCallback((_) {
    if (ref.context.mounted) ref.invalidate(provider);
  });
}
