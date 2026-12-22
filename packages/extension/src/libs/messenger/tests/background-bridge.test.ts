// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { onMessage } from '@enkryptcom/extension-bridge';

const { ports } = vi.hoisted(() => {
  (globalThis as any).self = globalThis;
  (globalThis as any).chrome = undefined;
  return { ports: [] as ((port: any) => void)[] };
});
// has the `tabs` API and no window: the bridge takes this for the background
vi.mock('webextension-polyfill', () => ({
  default: {
    tabs: {},
    runtime: {
      getManifest: () => ({}),
      onConnect: { addListener: (cb: any) => ports.push(cb) },
    },
  },
}));

const connect = (sender: unknown) => {
  let send = (_message: unknown) => {};
  const replies: any[] = [];
  ports.forEach(cb =>
    cb({
      name: '',
      sender,
      onMessage: { addListener: (listener: any) => (send = listener) },
      onDisconnect: { addListener: () => {} },
      postMessage: (message: any) => replies.push(message),
    }),
  );
  return { send: (message: unknown) => send(message), replies };
};

describe('background bridge', () => {
  it("takes the sender's tab and page from its port", async () => {
    onMessage('who', async ({ sender }) => ({ ...sender }) as any);
    const page = connect({
      frameId: 0,
      url: 'https://page.example/path',
      tab: { id: 7 },
    });
    page.send({
      messageID: 'who',
      messageType: 'message',
      transactionId: 'id',
      hops: [],
      destination: null,
      origin: { context: 'window', tabId: 8, url: 'https://other.example/' },
    });
    await vi.waitFor(() => expect(page.replies).toHaveLength(1));
    expect(page.replies[0].data).toEqual({
      context: 'window',
      tabId: 7,
      url: 'https://page.example/path',
    });
  });
});
