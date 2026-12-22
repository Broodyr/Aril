import { describe, it, expect, vi, beforeAll } from 'vitest';
import {
  onMessage,
  setNamespace,
} from '@enkryptcom/extension-bridge/dist/window';

const receive = (source: MessageEventSource | null, data: unknown) =>
  window.dispatchEvent(new MessageEvent('message', { source, data }));
const notification = (data: string) => ({
  cmd: '__crx_bridge_route_message',
  scope: 'test',
  context: 'content-script',
  payload: {
    messageID: 'notification',
    messageType: 'message',
    transactionId: 'id',
    hops: [],
    destination: null,
    origin: {},
    data,
  },
});

describe('page bridge', () => {
  const received = vi.fn();
  let frame: Window;
  beforeAll(() => {
    setNamespace('test');
    onMessage('notification', async ({ data }) => received(data));
    const iframe = document.createElement('iframe');
    document.body.append(iframe);
    frame = iframe.contentWindow!;
  });

  it('takes messages from its own window only', async () => {
    receive(frame, notification('from a frame'));
    receive(null, notification('from nowhere'));
    receive(window, notification('from the content script'));
    for (const data of [null, undefined, 0, 'text', {}]) receive(window, data);
    await new Promise(resolve => setTimeout(resolve));
    expect(received.mock.calls).toEqual([['from the content script']]);
  });
});
