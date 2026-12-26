import 'package:flutter_test/flutter_test.dart';
import 'package:lyceum/features/reader/reader_bridge.dart';
import 'package:lyceum/prefs/reading_font.dart';

/// This script runs in the reader's WebView, where no unit test can follow it,
/// so the script itself gets pinned here.
void main() {
  String script({
    String deviceId = 'd1e2v3',
    bool dark = true,
    ReadingFont font = ReadingFont.serif,
  }) => readerBootstrapScript(deviceId: deviceId, dark: dark, font: font);

  test('gives the page no session, and drops one it finds', () {
    final s = script();
    expect(s, contains('localStorage.removeItem("lyceum.session_token")'));
    expect(s, isNot(contains('setItem("lyceum.session_token"')));
  });

  test('collapses the two device ids a phone would otherwise have', () {
    // The native id (SharedPreferences) and the one the SPA would generate for
    // itself in here. Two ids = two rows in "your devices" and reading positions
    // split across both, for one phone.
    expect(
      script(),
      contains('localStorage.setItem("lyceum.device_id","d1e2v3")'),
    );
  });

  test('escapes values instead of hand-quoting them into JS', () {
    final s = script(deviceId: 'a"b\\c\nd');
    expect(s, contains(r'"a\"b\\c\nd"'));
    expect(s.split('\n').length, 1);
  });

  test('still carries the theme and font it always did', () {
    expect(
      script(dark: true),
      contains('localStorage.setItem("lyceum.theme","dark")'),
    );
    expect(
      script(dark: false),
      contains('localStorage.setItem("lyceum.theme","light")'),
    );
    expect(
      script(font: ReadingFont.publisher),
      contains('localStorage.setItem("lyceum.readingFont","publisher")'),
    );
  });

  test(
    'keeps the nav hook that returns the SPA\'s "Library" pill to native',
    () {
      final s = script();
      expect(s, contains('__lyceumNavHook'));
      expect(s, contains('LyceumNav.postMessage("exit")'));
      expect(s, contains('history.pushState'));
    },
  );

  test(
    'every write is inside the try, so one failure loses none of the others',
    () {
      final s = script();
      final body = s.substring(s.indexOf('try{'), s.indexOf('}catch(e){}'));
      for (final key in [
        'lyceum.session_token',
        'lyceum.device_id',
        'lyceum.theme',
        'lyceum.readingFont',
      ]) {
        expect(
          body,
          contains(key),
          reason: '$key must be written inside the guard',
        );
      }
    },
  );
}
