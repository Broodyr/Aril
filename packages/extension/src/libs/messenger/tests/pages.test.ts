// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  agreeable,
  declined,
  openPage,
  Page,
  Popup,
  reset,
  restartBackground,
  settle,
  startBackground,
  state,
  unauthorized,
  wallet,
} from '@/libs/dapp-gate/tests/harness';
import DomainState from '@/libs/domain-state';
import { connectToWallet } from '../page';
import { relay } from '../content';
import { CHANNEL } from '../protocol';
import { listen } from '../background';
import { createWindow, endBackground, runtimeOf } from './fake-browser';

// Real page scripts and content scripts against the real background, over the
// browser's ports.

const SITE = 'https://dapp.example/';
const SETTINGS = JSON.stringify({ method: 'enkrypt_getAllSettings' });
const request = (page: Page, method: string, params?: unknown[]) =>
  page.ethereum.request({ method, params } as any);
const connect = (page: Page) => request(page, 'eth_requestAccounts');
const chainId = (page: Page) => settle(request(page, 'eth_chainId'));
const switchTo = (page: Page, id: string) =>
  request(page, 'wallet_switchEthereumChain', [{ chainId: id }]);
const settles = () => new Promise(resolve => setTimeout(resolve, 40));
/** Leaves popups open until the test answers them. */
const holdPopups = () => {
  const answers: ((agree: boolean) => void)[] = [];
  state.answer = (popup: Popup) =>
    new Promise(resolve =>
      answers.push(agree => resolve(agree ? agreeable(popup) : declined)),
    );
  return answers;
};
/** What the wallet's own page tells the site in a tab. */
const fromWallet = (tabId: number, origin: string, method: string, p: any) =>
  state.background.internalHandler({
    provider: 'ethereum',
    tabId,
    origin,
    message: JSON.stringify({ method, params: [p] }),
  });

beforeEach(async () => {
  await reset();
}, 60_000);

describe('messages in a page', () => {
  const raw = (id: string) => ({
    channel: CHANNEL,
    to: 'wallet',
    id,
    provider: 'ethereum',
    message: JSON.stringify({ method: 'eth_accounts' }),
  });

  it('count only if they come from its own window', async () => {
    const page = await openPage(SITE);
    await chainId(page);
    const handled = vi.spyOn(state.background, 'externalHandler');
    for (const other of [createWindow(), null, undefined, {}])
      page.window.receive(raw('foreign'), other);
    await settles();
    expect(handled).not.toHaveBeenCalled();
    page.window.receive(raw('own'), page.window);
    await vi.waitFor(() => expect(handled).toHaveBeenCalledTimes(1));
  });

  it('can’t answer the page script from another window', async () => {
    const page = await openPage(SITE);
    const changed = vi.fn();
    page.ethereum.on('accountsChanged', changed);
    const event = {
      channel: CHANNEL,
      to: 'page',
      type: 'event',
      relay: 'r',
      connection: 1,
      provider: 'ethereum',
      message: JSON.stringify({ method: 'changeAddress', params: ['0x1'] }),
    };
    page.window.receive(event, createWindow());
    page.window.receive(event, null);
    await settles();
    expect(changed).not.toHaveBeenCalled();
  });

  it('of other kinds disturb nothing', async () => {
    const page = await openPage(SITE);
    for (const data of [null, undefined, 0, 'text', {}, { channel: CHANNEL }])
      page.window.receive(data, page.window);
    for (const change of [{ id: 5 }, { message: null }, { provider: {} }])
      page.window.receive({ ...raw('x'), ...change }, page.window);
    expect(await chainId(page)).toBe('0x1');
  });

  it('are handled once, however often they are repeated', async () => {
    const page = await openPage(SITE);
    await chainId(page);
    const handled = vi.spyOn(state.background, 'externalHandler');
    for (let i = 0; i < 3; i++) page.window.receive(raw('same'), page.window);
    await settles();
    page.window.receive(raw('same'), page.window);
    await settles();
    expect(handled).toHaveBeenCalledTimes(1);
  });
});

describe('a frame', () => {
  it('gets no answer, even from a content script of its own', async () => {
    const page = await openPage(SITE);
    await connect(page);
    const handled = vi.spyOn(state.background, 'externalHandler');
    const port = runtimeOf({
      url: SITE,
      origin: 'https://dapp.example',
      frameId: 4,
      tab: { id: page.tabId },
    }).connect();
    const ended = vi.fn();
    port.onDisconnect.addListener(ended);
    port.postMessage({
      id: '1',
      provider: 'ethereum',
      message: JSON.stringify({ method: 'eth_accounts' }),
    });
    await vi.waitFor(() => expect(ended).toHaveBeenCalled());
    expect(handled).not.toHaveBeenCalled();
    expect(await request(page, 'eth_accounts')).toHaveLength(1);
  });
});

describe('a page opened while the wallet starts', () => {
  it('is answered once the wallet has loaded', async () => {
    endBackground();
    let loaded = (_handler: any) => {};
    listen(new Promise(resolve => (loaded = resolve)));
    const page = await openPage(SITE);
    const settings = page.settings(SETTINGS);
    const chain = request(page, 'eth_chainId');
    await settles();
    loaded(await startBackground());
    expect(await settle(settings)).toMatchObject({ evm: {} });
    expect(await settle(chain)).toBe('0x1');
  });

  it('gets its answer if its content script comes later', async () => {
    const window = createWindow();
    const { listen: hear, sendMessageHandler } = connectToWallet(window);
    hear(() => {});
    const settings = sendMessageHandler('enkrypt' as any, SETTINGS);
    await settles();
    const tab = { id: 70 };
    relay(window, runtimeOf({ url: SITE, frameId: 0, tab }) as any);
    expect(await settle(settings)).toMatchObject({ evm: {} });
  });

  it('asks for its settings again if the wallet couldn’t say', async () => {
    const page = await openPage(SITE);
    vi.spyOn(state.background, 'externalHandler').mockResolvedValueOnce({
      error: JSON.stringify({ code: -32603, message: 'not yet' }),
    });
    const both = [page.settings(SETTINGS), page.settings(SETTINGS)];
    expect(await settle(Promise.all(both))).toMatchObject([
      { evm: {} },
      { evm: {} },
    ]);
  });

  it('gets an error in the end if there is no wallet', async () => {
    vi.useFakeTimers();
    try {
      const { listen: hear, sendMessageHandler } =
        connectToWallet(createWindow());
      hear(() => {});
      const answer = sendMessageHandler('ethereum' as any, '{}').catch(e => e);
      await vi.advanceTimersByTimeAsync(120_000);
      expect(await answer).toMatchObject({ code: 4900 });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('a request of the page a tab showed before', () => {
  let before: Page;
  beforeEach(async () => {
    before = await openPage(SITE);
    await connect(before);
  });

  it('can’t change the network of the page it shows now', async () => {
    let release = () => {};
    const { externalHandler } = state.background;
    vi.spyOn(state.background, 'externalHandler').mockImplementationOnce(
      async (...args: any[]) => {
        await new Promise<void>(resolve => (release = resolve));
        return externalHandler.apply(state.background, args);
      },
    );
    before
      .send('ethereum', 'wallet_switchEthereumChain', [{ chainId: '0x89' }])
      .catch(() => {});
    await settles();
    const now = await openPage('https://next.example/', before.tabId);
    const changed = vi.fn();
    now.ethereum.on('chainChanged', changed);
    expect(await chainId(now)).toBe('0x1');
    release();
    await settles();
    expect(await chainId(now)).toBe('0x1');
    expect(changed).not.toHaveBeenCalled();
    // nor with the same site before and after
    const again = await openPage(SITE, before.tabId);
    expect(await chainId(again)).toBe('0x1');
  });

  it('is answered to nobody, and its popup is told', async () => {
    const answers = holdPopups();
    const asked = before
      .send('ethereum', 'personal_sign', ['0x00', wallet.evmDapp.address])
      .catch(e => e);
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    const now = await openPage(SITE, before.tabId);
    const heard = vi.fn();
    now.window.addEventListener('message', ({ data }: any) => {
      if (data.type === 'answer') heard(data);
    });
    await vi.waitFor(() =>
      expect(state.popups.at(-1).signal.aborted).toBe(true),
    );
    answers[0](true);
    await settles();
    expect(heard).not.toHaveBeenCalled();
    // the page itself hears so if it is shown again
    expect(await asked).toMatchObject({ code: 4900 });
  });

  it('opens no popup if it was still waiting for its turn', async () => {
    const answers = holdPopups();
    const [first, second] = [
      await openPage('https://one.example/'),
      await openPage('https://two.example/'),
    ];
    connect(first).catch(() => {});
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    connect(second).catch(() => {});
    await settles();
    await openPage('https://three.example/', second.tabId);
    await settles();
    const count = state.popups.length;
    answers[0](true);
    await settles();
    expect(state.popups).toHaveLength(count);
  });

  it('works again when the page is shown again', async () => {
    before.window.fire('pagehide');
    await openPage('https://next.example/', before.tabId);
    before.window.fire('pageshow', { persisted: true });
    expect(await settle(request(before, 'eth_accounts'))).toEqual([
      wallet.evmDapp.address,
    ]);
  });
});

describe('two tabs at once', () => {
  it('each get their own answers and network', async () => {
    const [first, second] = [
      await openPage(SITE),
      await openPage('https://other.example/'),
    ];
    await Promise.all([connect(first), connect(second)]);
    await switchTo(first, '0x89');
    const ids = await Promise.all(
      Array.from({ length: 10 }, (_, i) => chainId(i % 2 ? second : first)),
    );
    expect(ids).toEqual(ids.map((_, i) => (i % 2 ? '0x1' : '0x89')));
  });

  it('also when both show the same site', async () => {
    const [first, second] = [await openPage(SITE), await openPage(SITE)];
    const answers = holdPopups();
    state.popups.length = 0;
    const connecting = [connect(first), connect(second)].map(settle);
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    answers[0](true);
    expect(await Promise.all(connecting)).toEqual([
      [wallet.evmDapp.address],
      [wallet.evmDapp.address],
    ]);
    const sign = (page: Page) =>
      settle(request(page, 'personal_sign', ['0x00', wallet.evmDapp.address]));
    const signing = [sign(first), sign(second)];
    await vi.waitFor(() => expect(answers).toHaveLength(3));
    answers[2](false);
    expect(await signing[1]).toMatchObject({ code: 4001 });
    answers[1](true);
    expect(await signing[0]).toBe('approved');
  });
});

describe('what the wallet tells the page in a tab', () => {
  const news = { method: 'changeAddress', params: ['0xnew'] };
  let page: Page;
  const changed = vi.fn();
  beforeEach(async () => {
    page = await openPage(SITE);
    changed.mockClear();
    page.ethereum.on('accountsChanged', changed);
    await chainId(page);
  });
  const tell = (origin: string) =>
    fromWallet(page.tabId, origin, 'enkrypt_sendToTab', news);

  it('reaches it', async () => {
    expect(await tell('https://dapp.example')).toEqual({ result: 'true' });
    await vi.waitFor(() => expect(changed).toHaveBeenCalledWith(['0xnew']));
  });

  it('reaches no page of another site', async () => {
    for (const origin of ['https://other.example', 'http://dapp.example', ''])
      expect(await tell(origin)).toEqual({ result: 'false' });
    await openPage('https://next.example/', page.tabId);
    await settles();
    expect(await tell('https://dapp.example')).toEqual({ result: 'false' });
    await settles();
    expect(changed).not.toHaveBeenCalled();
  });

  it('reaches it after the background has restarted', async () => {
    await restartBackground();
    await vi.waitFor(async () =>
      expect(await tell('https://dapp.example')).toEqual({ result: 'true' }),
    );
    await vi.waitFor(() => expect(changed).toHaveBeenCalledWith(['0xnew']));
  });
});

describe('after a restart of the background', () => {
  it('an open request ends, and the page goes on', async () => {
    const page = await openPage(SITE);
    await connect(page);
    const answers = holdPopups();
    const signing = settle(
      request(page, 'personal_sign', ['0x00', wallet.evmDapp.address]),
    );
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    await restartBackground();
    expect(await signing).toMatchObject({
      code: 4900,
      message: expect.stringContaining('restarted'),
    });
    expect(await settle(request(page, 'eth_accounts'))).toEqual([
      wallet.evmDapp.address,
    ]);
  });

  it('a subscription goes on under the ID the page knows', async () => {
    let subscriptions = 0;
    state.node = (method: string) =>
      method === 'eth_subscribe'
        ? { result: `0x${++subscriptions}` }
        : { result: null };
    const page = await openPage(SITE);
    const heard = vi.fn();
    page.ethereum.on('message', heard);
    expect(await request(page, 'eth_subscribe', ['newHeads'])).toBe('0x1');
    for (const id of ['0x2', '0x3']) {
      await restartBackground();
      await vi.waitFor(() => expect(`0x${subscriptions}`).toBe(id), 4000);
      await settles();
      await fromWallet(
        page.tabId,
        'https://dapp.example',
        'enkrypt_sendToTab',
        {
          method: 'eth_subscription',
          params: { subscription: id, result: id },
        },
      );
      await vi.waitFor(() =>
        expect(heard.mock.lastCall?.[0]).toMatchObject({
          data: { subscription: '0x1', result: id },
        }),
      );
    }
  });
});

describe('after an update of the add-on', () => {
  it('an open page works with the new content script', async () => {
    const page = await openPage(SITE);
    await connect(page);
    const answers = holdPopups();
    const signing = settle(
      request(page, 'personal_sign', ['0x00', wallet.evmDapp.address]),
    );
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    // the old one is gone without a word
    page.window.clear('content');
    await restartBackground();
    relay(page.window, page.runtime as any);
    expect(await signing).toMatchObject({ code: 4900 });
    expect(await settle(request(page, 'eth_accounts'))).toEqual([
      wallet.evmDapp.address,
    ]);
  });
});

describe('approvals', () => {
  it('are for one scheme, host and port', async () => {
    const page = await openPage(SITE);
    await connect(page);
    await switchTo(page, '0x89');
    for (const url of [
      'http://dapp.example/',
      'https://dapp.example:8443/',
      'https://sub.dapp.example/',
    ]) {
      const other = await openPage(url);
      expect(await request(other, 'eth_accounts')).toEqual([]);
      expect(await settle(switchTo(other, '0xa'))).toMatchObject(unauthorized);
      expect(await chainId(other)).toBe('0x1');
    }
    const same = await openPage('https://dapp.example:443/other?page');
    expect(await request(same, 'eth_accounts')).toHaveLength(1);
    expect(await chainId(same)).toBe('0x89');
    expect(await new DomainState().getAllStates()).toEqual({
      'https://dapp.example': { selectedNetwork: 'MATIC' },
    });
  });

  it('show the scheme or port only if it is unusual', async () => {
    for (const url of [SITE, 'http://localhost:3000/', 'https://a.example:81/'])
      await connect(await openPage(url));
    expect(state.popups.map((popup: Popup) => popup.site)).toEqual([
      'dapp.example',
      'http://localhost:3000',
      'a.example:81',
    ]);
  });

  it('of a site don’t count for a sandboxed page at its address', async () => {
    await connect(await openPage(SITE));
    const sandboxed = await openPage(SITE, undefined, { origin: 'null' });
    expect(await request(sandboxed, 'eth_accounts')).toEqual([]);
    expect(await settle(connect(sandboxed))).toMatchObject(unauthorized);
  });
});

describe('a popup that stays open for long', () => {
  it('still gets its answer to the page', async () => {
    const page = await openPage(SITE);
    const answers = holdPopups();
    const connecting = connect(page);
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      await vi.advanceTimersByTimeAsync(60 * 60_000);
    } finally {
      vi.useRealTimers();
    }
    answers[0](true);
    expect(await settle(connecting)).toEqual([wallet.evmDapp.address]);
    expect(state.popups).toHaveLength(1);
  });
});
