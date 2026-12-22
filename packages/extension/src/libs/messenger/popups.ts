import type { Runtime } from 'webextension-polyfill';

// The background's connections to its popups, one each, by the popup's tab.

const UNCLAIMED_MS = 30_000;

const connected = new Map<number, Runtime.Port>();
const expected = new Map<number, (port: Runtime.Port) => void>();
/** popups whose user has approved: what follows must not be cut off */
const signing = new Set<number>();

/** A popup has loaded. It can be here before the background knows its tab. */
export const onPopupConnect = (port: Runtime.Port) => {
  const tabId = port.sender!.tab!.id!;
  port.onDisconnect.addListener(() => {
    if (connected.get(tabId) === port) connected.delete(tabId);
    signing.delete(tabId);
  });
  const claim = expected.get(tabId);
  if (claim) {
    expected.delete(tabId);
    claim(port);
    return;
  }
  connected.set(tabId, port);
  // One that nobody asked for, such as a restored window, is closed: a popup
  // goes away when its connection does.
  setTimeout(() => {
    if (connected.get(tabId) === port) port.disconnect();
  }, UNCLAIMED_MS);
};

/** The connection of the popup in this tab, as soon as there is one. */
export const popupPort = (tabId: number): Promise<Runtime.Port> => {
  const port = connected.get(tabId);
  connected.delete(tabId);
  return port
    ? Promise.resolve(port)
    : new Promise(resolve => expected.set(tabId, resolve));
};
export const forgetPopup = (tabId: number) => {
  expected.delete(tabId);
  signing.delete(tabId);
};

export const noteSigning = (tabId: number) => signing.add(tabId);
export const isSigning = (tabId: number) => signing.has(tabId);
