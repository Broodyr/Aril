// @vitest-environment node
import { openPage, Page, reset, settle, state } from './harness';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import networks from '@/providers/ethereum/networks';

// The connection to the node behind a site's provider, when the site's network
// changes: between nodes of the same kind, and between HTTP and WebSocket.

// loading the background takes a while on a busy computer
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const SITE = 'https://dapp.example/';
const pause = (ms = 30) => new Promise(resolve => setTimeout(resolve, ms));
const nets = Object.values(networks) as { node: string; chainID: string }[];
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
    const [first] = state.sockets.filter(isUsed);
    say(first, 'first');
    await pause();
    expect(blocks).toEqual(['first']);

    await switchTo(page, http[0]); // from WebSocket to HTTP
    expect(state.sockets.filter(isUsed)).toEqual([]);
    say(first, 'late');
    await switchTo(page, ws[1]); // and back
    const second = state.sockets.filter(isUsed);
    expect(urls(second)).toEqual([ws[1].node]);
    say(second[0], 'second');
    say(first, 'late');
    await pause();
    expect(blocks).toEqual(['first', 'second']);

    await switchTo(page, ws[2]); // from WebSocket to WebSocket
    const third = state.sockets.filter(isUsed);
    expect(urls(third)).toEqual([ws[2].node]);
    say(third[0], 'third');
    say(second[0], 'late');
    await pause();
    expect(blocks).toEqual(['first', 'second', 'third']);
  });

  it.each([
    ['WebSocket', ws[1]],
    ['HTTP', http[0]],
  ])('calls under way end with an error (to %s)', async (_name, next) => {
    const { page } = await start();
    // the node never answers this one
    state.sockets.filter(isUsed)[0].send = () => {};
    const asked = settle(page.ethereum.request({ method: 'eth_call' }));
    await pause();
    await switchTo(page, next);
    expect(await asked).toMatchObject({
      code: expect.toSatisfy(code => [4900, 4901].includes(code)),
    });
    // and the new node answers
    expect(await page.ethereum.request({ method: 'eth_call' })).toBe('0x01');
  });

  it('no connection outlives its page', async () => {
    const { page } = await start();
    await switchTo(page, http[0]);
    await switchTo(page, ws[1]);
    expect(state.sockets.filter(isUsed)).toHaveLength(1);
    await openPage('https://elsewhere.example/', page.tabId);
    await vi.waitFor(() =>
      expect(state.sockets.filter(isUsed)).toHaveLength(0),
    );
  });
});
