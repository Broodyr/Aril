import Browser from 'webextension-polyfill';

// The seed lives in this background's memory only, and the browser ends a
// background that has been idle for 30 seconds. The owner wants one unlock to
// last (SPEC WP5), so this keeps it running, on purpose. An open connection
// doesn't: measured in Firefox 162, a page's port only starts it again, locked.

const EVERY_MS = 10_000;

export const keepAlive = () => {
  // A call to the browser counts as activity.
  setInterval(() => Browser.runtime.getPlatformInfo(), EVERY_MS);
  // The idle time can still run out first, as after the computer slept. Once
  // Firefox has begun to end the background, a call doesn't count any more but
  // an event does, such as the one this causes. Memory only, never on disk.
  Browser.runtime.onSuspend?.addListener(() =>
    Browser.storage.session.set({ stayAwake: Date.now() }),
  );
  Browser.storage.session.onChanged.addListener(() => {});
};
