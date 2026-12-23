// @vitest-environment node
import { openPage, Page, reset, settle, state } from './harness';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import networks from '@/providers/ethereum/networks';
import { InternalMethods } from '@/types/messenger';
import { ProviderName } from '@/types/provider';

// The connection to the node behind a site's provider, when the site's network
// changes: between nodes of the same kind, and between HTTP and WebSocket.

// loading the background takes a while on a busy computer
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const SITE = 'https://dapp.example/';
const pause = (ms = 30) => new Promise(resolve => setTimeout(resolve, ms));
const nets = Object.values(networks) as {
  name: string;
  node: string;
  chainID: string;
}[];
const ws = nets.filter(n => /^wss:/.test(n.node));
const http = nets.filter(n => /^https:/.test(n.node));
const isUsed = (socket: any) => socket.readyState < 2;
const urls = (sockets: any[]) => sockets.map(({ url }) => url);

const switchTo = async (page: Page, { chainID }: { chainID: string }) => {
  await page.ethereum.request({
    method: 'wallet_switchEthereumChain',
    params: [{ chainId: chainID }],
  });
  await pause();
};
let shown: Page | undefined;
const start = async () => {
  const page = (shown = await openPage(SITE));
  await page.ethereum.request({ method: 'eth_requestAccounts' });
  await switchTo(page, ws[0]);
  const blocks: unknown[] = [];
  page.ethereum.on('message', (m: any) => blocks.push(m.data.result));
  return { page, blocks };
};
/** the node the page's provider is connected to, once it is */
const connected = (url: string) =>
  vi.waitFor(() => {
    const used = state.sockets.filter(isUsed);
    expect(urls(used)).toEqual([url]);
    expect(used[0].readyState).toBe(1);
    return used[0];
  }, 10_000);
const say = (socket: any, block: string) =>
  socket.emit('message', {
    data: JSON.stringify({
      jsonrpc: '2.0',
      method: 'eth_subscription',
      params: { subscription: '0x1', result: block },
    }),
  });

beforeEach(reset);
// or it would connect to the next test's background
afterEach(() => shown?.window.fire('pagehide'));

describe('When a site’s network changes', () => {
  it('block notifications arrive over each WebSocket node, and only the last', async () => {
    const { page, blocks } = await start();
    const heard = (...expected: string[]) =>
      vi.waitFor(() => expect(blocks).toEqual(expected), 10_000);
    const first = await connected(ws[0].node);
    say(first, 'first');
    await heard('first');

    await switchTo(page, http[0]); // from WebSocket to HTTP
    await vi.waitFor(() =>
      expect(urls(state.sockets.filter(isUsed))).toEqual([]),
    );
    say(first, 'late');
    await switchTo(page, ws[1]); // and back
    const second = await connected(ws[1].node);
    say(first, 'late');
    say(second, 'second');
    await heard('first', 'second');

    await switchTo(page, ws[2]); // from WebSocket to WebSocket
    const third = await connected(ws[2].node);
    // in this order: what is said last arrives last
    say(second, 'late');
    say(third, 'third');
    await heard('first', 'second', 'third');
  });

  it.each([
    ['WebSocket', ws[1]],
    ['HTTP', http[0]],
  ])('calls under way end with an error (to %s)', async (_name, next) => {
    const { page } = await start();
    // the node never answers this one
    const node = await connected(ws[0].node);
    const sent: string[] = [];
    node.send = (data: string) => sent.push(data);
    const asked = settle(page.ethereum.request({ method: 'eth_call' }));
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    await switchTo(page, next);
    expect(await asked).toMatchObject({
      code: expect.toSatisfy(code => [4900, 4901].includes(code)),
    });
    // and the new node answers
    expect(await page.ethereum.request({ method: 'eth_call' })).toBe('0x01');
  });

  // the wallet does this when it is opened on a site for the first time, or
  // when the user looks at another chain in it and comes back
  it('to the one it is on already, everything goes on', async () => {
    const { page, blocks } = await start();
    const node = await connected(ws[0].node);
    let answer = () => {};
    node.send = (data: string) => {
      const { id } = JSON.parse(data);
      answer = () =>
        node.emit('message', {
          data: JSON.stringify({ jsonrpc: '2.0', id, result: '0x05' }),
        });
    };
    const asked = settle(page.ethereum.request({ method: 'eth_call' }));
    await pause();
    const { error } = await state.background.internalHandler({
      message: JSON.stringify({
        method: InternalMethods.changeNetwork,
        params: [ws[0].name],
      }),
      provider: ProviderName.ethereum,
      tabId: page.tabId,
      origin: new URL(SITE).origin,
    });
    expect(error).toBeUndefined();
    await pause();
    answer();
    expect(await asked).toBe('0x05');
    expect(await connected(ws[0].node)).toBe(node);
    say(node, 'next');
    await vi.waitFor(() => expect(blocks).toEqual(['next']));
  });

  it('no connection outlives its page', async () => {
    const { page } = await start();
    await switchTo(page, http[0]);
    await switchTo(page, ws[1]);
    await connected(ws[1].node);
    await openPage('https://elsewhere.example/', page.tabId);
    await vi.waitFor(() =>
      expect(state.sockets.filter(isUsed)).toHaveLength(0),
    );
  });
});
