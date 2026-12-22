// The browser's part of messaging, for tests: windows, ports, messages and the
// popup's window. Everything on either side of it is the wallet's own code.
//   vi.mock('webextension-polyfill', async () => ({
//     default: (await import('.../fake-browser')).browser }));

export const ID = 'enkrypt@test';
export const BASE = 'moz-extension://0000-test/';

type Listener = (...args: any[]) => any;
class Event {
  listeners = new Set<Listener>();
  addListener = (listener: Listener) => void this.listeners.add(listener);
  removeListener = (listener: Listener) => void this.listeners.delete(listener);
  fire = (...args: any[]) => [...this.listeners].map(l => l(...args));
}
const later = (deliver: () => void) => void setTimeout(deliver);

class Port {
  onMessage = new Event();
  onDisconnect = new Event();
  isOpen = true;
  other!: Port;
  /** what came before the background knew of the connection */
  early: unknown[] | undefined;
  constructor(public sender?: object) {}
  postMessage = (message: unknown) => {
    if (!this.isOpen) throw new Error('Attempt to postMessage on closed port');
    const copy = structuredClone(message);
    later(() => this.other.isOpen && this.other.receive(copy));
  };
  receive = (message: unknown) => {
    if (this.early) this.early.push(message);
    else this.onMessage.fire(message);
  };
  /** Only the other side hears of it. */
  disconnect = () => {
    if (!this.isOpen) return;
    this.isOpen = false;
    const { other } = this;
    later(() => {
      if (!other.isOpen) return;
      other.isOpen = false;
      other.onDisconnect.fire(other);
    });
  };
}

const events = {
  onConnect: new Event(),
  onMessage: new Event(),
  onRemoved: new Event(),
  onSuspend: new Event(),
  onSessionChanged: new Event(),
};
/** ports of the running background */
const open = new Set<Port>();
interface Tab {
  id: number;
  windowId: number;
  url: string;
  title: string;
  favIconUrl: string;
}
export const tabs = new Map<number, Tab>();
let lastTab = 1000;
/** what a new popup window does once it exists */
export const popupWindow = { onOpen: (_tab: Tab): void => {} };

const connect = (sender: object) => {
  if (!events.onConnect.listeners.size)
    throw new Error('Could not establish connection.');
  const near = new Port();
  const far = new Port({ id: ID, ...sender });
  near.other = far;
  far.other = near;
  open.add(far);
  far.early = [];
  later(() => {
    events.onConnect.fire(far);
    const { early } = far;
    far.early = undefined;
    early!.forEach(far.receive);
  });
  return near;
};
/** `runtime` as the page or script that `sender` describes has it */
export const runtimeOf = (sender: object) => ({
  connect: () => connect(sender),
  sendMessage: async (message: unknown) => {
    const copy = structuredClone(message);
    const [answer] = await Promise.all(
      events.onMessage.fire(copy, { id: ID, ...sender }),
    );
    if (!events.onMessage.listeners.size)
      throw new Error(
        'Could not establish connection. Receiving end does not exist.',
      );
    return structuredClone(answer);
  },
});

const closeTab = (id: number) => {
  if (tabs.delete(id)) later(() => events.onRemoved.fire(id, {}));
};
const getURL = (path: string) => BASE + path.replace(/^\//, '');

/** The background's `browser`. */
export const browser = {
  runtime: {
    id: ID,
    getURL,
    getManifest: () => ({ manifest_version: 3 }),
    getPlatformInfo: async () => ({}),
    onConnect: events.onConnect,
    onMessage: events.onMessage,
    onSuspend: events.onSuspend,
  },
  storage: {
    session: { set: async () => {}, onChanged: events.onSessionChanged },
  },
  tabs: {
    get: async (id: number) => {
      if (!tabs.has(id)) throw new Error(`Invalid tab ID: ${id}`);
      return { ...tabs.get(id) };
    },
    // the tab in front is another site's
    query: async () => [{ id: 99, url: 'https://in-front.example/' }],
    onRemoved: events.onRemoved,
  },
  windows: {
    create: async ({ url }: { url: string }) => {
      const id = ++lastTab;
      const tab = { id, windowId: id, url, title: '', favIconUrl: '' };
      tabs.set(id, tab);
      popupWindow.onOpen(tab);
      return { id, tabs: [tab] };
    },
    remove: async (id: number) => {
      if (!tabs.has(id)) throw new Error('No window');
      closeTab(id);
    },
  },
};
export { closeTab };

/** The background ends: its listeners and connections go with it. */
export const endBackground = () => {
  Object.values(events).forEach(event => event.listeners.clear());
  open.forEach(port => port.disconnect());
  open.clear();
};
export const reset = () => {
  endBackground();
  tabs.clear();
  popupWindow.onOpen = () => {};
};

/** A window with only what the scripts use. A message comes from the window
 * that posted it, whichever window it was posted to. */
export const createWindow = () => {
  let listeners: { type: string; listener: Listener; owner: string }[] = [];
  const window = {
    /** whose script runs now */
    owner: 'page',
    addEventListener: (type: string, listener: Listener) =>
      listeners.push({ type, listener, owner: window.owner }),
    postMessage: (data: unknown) => receive(data, window),
  };
  const fire = (type: string, event: object = {}) =>
    listeners
      .filter(added => added.type === type)
      .forEach(({ listener }) => listener(event));
  /** a script is gone, with its listeners */
  const clear = (owner: string) => {
    listeners = listeners.filter(added => added.owner !== owner);
  };
  const receive = (data: unknown, source: unknown) => {
    const copy = structuredClone(data);
    later(() => fire('message', { source, data: copy }));
  };
  return Object.assign(window as typeof window & Window, {
    fire,
    receive,
    clear,
  });
};
export type FakeWindow = ReturnType<typeof createWindow>;
