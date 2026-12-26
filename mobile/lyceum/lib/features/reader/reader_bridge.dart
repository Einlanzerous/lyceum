import 'dart:convert';

import '../../api/device.dart';
import '../../auth/session_store.dart';
import '../../prefs/reading_font.dart';

/// The script the reader WebView is bootstrapped with (LYCM-804).
///
/// The page inside that WebView **is the web SPA**, and it reads its settings
/// from its own localStorage, which is a store we can write. It gets no session:
/// the loopback server that feeds it (LYCM-178) speaks to nobody else, and the
/// credential stays in Dart.
///
/// The **device id** rides along. Without it the SPA would generate one of its
/// own in here, a second id for the same phone.
///
/// Pure and separate from the widget so the exact JS can be asserted on. It runs
/// in a WebView that cannot be reached from a unit test — the rest of the reader
/// gets to be a widget; this gets to be a function.
String readerBootstrapScript({
  required String deviceId,
  required bool dark,
  required ReadingFont font,
}) {
  // jsonEncode, not interpolation: these land inside JS string literals.
  return
  // 0) Surface anything the page throws. The reader is a WebView of the SPA, and
  //    a rejected promise in there is otherwise a silent spinner that never ends
  //    — the failure mode is indistinguishable from a slow book.
  'window.addEventListener("unhandledrejection",function(e){try{var r=e.reason||{};'
      'console.error("[reader] unhandled: "+(r.message||String(r))+(r.status?" (status "+r.status+")":""));'
      '}catch(_){}});'
      // 1) Device id, theme and font into the page's localStorage — all
      //    before the SPA's deferred module script boots and reads them.
      'try{'
      'localStorage.removeItem(${jsonEncode(kSessionTokenKey)});'
      'localStorage.setItem(${jsonEncode(kDeviceIdKey)},${jsonEncode(deviceId)});'
      'localStorage.setItem("lyceum.theme",${jsonEncode(dark ? 'dark' : 'light')});'
      'localStorage.setItem("lyceum.readingFont",${jsonEncode(font.name)});'
      '}catch(e){}'
      // 2) A one-time hook: when the SPA navigates away from a /reader route (its
      //    own "Library" pill), tell the native side, so we pop back to the native
      //    library instead of rendering the web shelf inside the WebView.
      '(function(){if(window.__lyceumNavHook)return;window.__lyceumNavHook=true;'
      'var notify=function(){try{if(!location.pathname.startsWith("/reader")){'
      'LyceumNav.postMessage("exit");}}catch(e){}};'
      'window.addEventListener("popstate",notify);'
      'var w=function(o){return function(){var r=o.apply(this,arguments);notify();return r;};};'
      'history.pushState=w(history.pushState);'
      'history.replaceState=w(history.replaceState);})();';
}
