import 'package:flutter_test/flutter_test.dart';
import 'package:lyceum/features/review/review_flags.dart';

void main() {
  test('path_mismatch reads as a human label (LYCM-161)', () {
    expect(reviewFlagLabel('path_mismatch'), "Doesn't match folder");
  });

  test('an unrecognised code falls through to itself', () {
    expect(reviewFlagLabel('from_the_future'), 'from_the_future');
  });
}
