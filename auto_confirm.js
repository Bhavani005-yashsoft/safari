/**
 * Page-world (MAIN) window.confirm auto-accept for MPOnline Forest Portal.
 * Runs at document_start so inline/page scripts see the wrapped confirm().
 * Leaves window.alert and window.prompt untouched.
 */
(function () {
  'use strict';

  if (window.__ysFillxAutoConfirmInstalled) return;
  window.__ysFillxAutoConfirmInstalled = true;

  const nativeConfirm = window.confirm;
  const BOOKING_CONFIRM_RE =
    /rate\s*increase|difference\s*amount|park\s*counter|safari|permit|confirm|proceed/i;

  window.confirm = function (message) {
    try {
      const enabled = document.documentElement &&
        document.documentElement.getAttribute('data-ysfillx-enabled') === 'true';
      if (!enabled) {
        return nativeConfirm.call(window, message);
      }
      const text = String(message ?? '');
      if (BOOKING_CONFIRM_RE.test(text)) {
        console.log('[TATKAL SAFARI][AutoConfirm] Auto-accepted confirm dialog:', text);
        return true;
      }
    } catch (_) {
      // Fall back to native confirm on unexpected errors
    }
    return nativeConfirm.call(window, message);
  };
})();
