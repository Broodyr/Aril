import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { allowWindowMessaging } from '@enkryptcom/extension-bridge';

const { toBackground } = vi.hoisted(() => ({ toBackground: vi.fn() }));
// no `tabs` API: the bridge takes this for a content script
vi.mock('webextension-polyfill', () => ({
  default: {
    extension: {},
    runtime: {
      connect: () => ({
        onMessage: { addListener: () => {} },
        onDisconnect: { addListener: () => {} },
        postMessage: toBackground,
      }),
    },
  },
}));

const receive = (source: MessageEventSource | null, data: unknown) =>
  window.dispatchEvent(new MessageEvent('message', { source, data }));
const request = () => ({
  cmd: '__crx_bridge_route_message',
  scope: 'test',
  context: 'window',
  payload: {
    messageID: 'request',
    messageType: 'message',
    transactionId: 'id',
    hops: [],
    destination: { context: 'background', tabId: null },
    data: 'data',
  },
});

describe('content script bridge', () => {
  let frame: Window;
  beforeAll(() => {
    allowWindowMessaging('test');
    const iframe = document.createElement('iframe');
    document.body.append(iframe);
    frame = iframe.contentWindow!;
  });
  beforeEach(() => toBackground.mockClear());

  it("passes on the page's own requests", () => {
    receive(window, request());
    expect(toBackground).toHaveBeenCalledTimes(1);
    expect(toBackground.mock.calls[0][0]).toMatchObject({
      messageID: 'request',
      data: 'data',
      origin: { context: 'window' },
    });
  });

  it('ignores other windows', () => {
    receive(frame, request());
    receive(null, request());
    expect(toBackground).not.toHaveBeenCalled();
  });

  it('answers only its own page whether it is listening', () => {
    const verify = { ...request(), cmd: '__crx_bridge_verify_listening' };
    const ask = (source: Window) => {
      const { port1, port2 } = new MessageChannel();
      const answer = vi.spyOn(port2, 'postMessage');
      window.dispatchEvent(
        new MessageEvent('message', { source, data: verify, ports: [port2] }),
      );
      port1.close();
      return answer;
    };
    expect(ask(window)).toHaveBeenCalledWith(true);
    expect(ask(frame)).not.toHaveBeenCalled();
  });

  it('is not disturbed by other messages of the page', async () => {
    // a failure would surface as an unhandled rejection
    for (const data of [null, undefined, 0, 'text', {}]) receive(window, data);
    await new Promise(resolve => setTimeout(resolve));
    expect(toBackground).not.toHaveBeenCalled();
  });
});
