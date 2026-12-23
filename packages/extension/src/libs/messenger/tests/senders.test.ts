// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InternalMethods } from '@/types/messenger';
import { ALLOWED_CALLS, isAllowed } from '../allowed-calls';
import { Handlers, listen } from '../background';
import { walletPageOf, webPageOf } from '../senders';
import { BASE, ID, reset, runtimeOf } from './fake-browser';

vi.mock('webextension-polyfill', async () => ({
  default: (await import('./fake-browser')).browser,
}));

const tab = { id: 7 };
const web = { url: 'https://dapp.example/page', frameId: 0, tab };
const wallet = (page: string) => ({ url: BASE + page, frameId: 0 });

/** Which of the wallet's pages may make which call. A new call has to be added
 * here too, with only the pages that need it. */
const CALLS: Record<string, string[]> = {
  enkrypt_createWallet: ['onboard.html'],
  enkrypt_unlock_keyring: ['action.html', 'index.html'],
  enkrypt_resetWallet: ['action.html', 'index.html'],
  enkrypt_sign_hash: ['action.html', 'index.html'],
  enkrypt_eth_decrypt: ['index.html'],
  enkrypt_eth_encryption_pubkey: ['index.html'],
  enkrypt_lock_keyring: ['action.html'],
  enkrypt_is_locked_keyring: ['action.html'],
  enkrypt_revealPhrase: ['action.html'],
  enkrypt_importAccount: ['action.html'],
  enkrypt_renameAccount: ['action.html'],
  enkrypt_deleteAccount: ['action.html'],
  enkrypt_getNewAccount: ['action.html'],
  enkrypt_saveNewAccount: ['action.html'],
  enkrypt_waitForFoundAccounts: ['action.html'],
  enkrypt_changeNetwork: ['action.html'],
  enkrypt_sendToTab: ['action.html'],
  enkrypt_siteDisconnected: ['action.html'],
};

describe('the calls each wallet page may make', () => {
  it('are these, and there are no others', () => {
    expect(ALLOWED_CALLS).toEqual(CALLS);
    expect(Object.values(InternalMethods).sort()).toEqual(
      Object.keys(CALLS).sort(),
    );
    for (const name of ['constructor', '__proto__', '', undefined, null, {}])
      expect(isAllowed('action.html', name)).toBe(false);
  });
});

describe('a sender', () => {
  it('is a wallet page only at that page’s own address', () => {
    for (const page of ['action.html', 'onboard.html', 'index.html']) {
      expect(walletPageOf({ id: ID, ...wallet(page) })).toBe(page);
      expect(walletPageOf({ id: ID, ...wallet(`${page}?a=1#/b`) })).toBe(page);
      expect(webPageOf({ id: ID, ...wallet(page), tab } as any)).toBe(
        undefined,
      );
    }
    for (const sender of [
      undefined,
      {},
      { id: ID },
      { id: ID, ...web },
      { id: ID, url: `https://dapp.example/action.html`, frameId: 0 },
      { id: ID, url: `https://dapp.example/#${BASE}action.html`, frameId: 0 },
      { id: ID, ...wallet('favicon.ico') },
      { id: ID, ...wallet('action.html.evil') },
      { id: ID, url: 'moz-extension://other/action.html', frameId: 0 },
      { id: 'other@addon', ...wallet('action.html') },
      { ...wallet('action.html') },
      // one inside another page
      { id: ID, ...wallet('action.html'), frameId: 3 },
    ])
      expect(walletPageOf(sender as any)).toBeUndefined();
  });

  it('is a web page only as the tab’s own page, not as a frame in it', () => {
    expect(webPageOf({ id: ID, ...web } as any)).toEqual({
      tabId: 7,
      url: 'https://dapp.example/page',
      origin: 'https://dapp.example',
    });
    for (const change of [{ frameId: 2 }, { frameId: undefined }, { tab: {} }])
      expect(webPageOf({ id: ID, ...web, ...change } as any)).toBeUndefined();
  });

  it.each([
    [{ url: 'file:///C:/page.html' }, ''],
    [{ url: undefined }, ''],
    [{ url: 'https://dapp.example/', origin: 'null' }, ''],
    [{ url: 'https://dapp.example/', origin: 'https://dapp.example' }, 0],
    [{ url: 'http://dapp.example:81/a' }, 'http://dapp.example:81'],
    [{ url: 'https://dapp.example:443/a' }, 0],
  ])('at %j has its own origin, or none', (change, origin) => {
    expect(webPageOf({ id: ID, ...web, ...change } as any)?.origin).toBe(
      origin === 0 ? 'https://dapp.example' : origin,
    );
  });
});

describe('an internal call', () => {
  const handlers = {
    externalHandler: vi.fn<Handlers['externalHandler']>(),
    internalHandler: vi.fn(async () => ({ result: 'true' })),
  };
  const call = (sender: object, message: unknown) =>
    runtimeOf(sender).sendMessage(message);
  beforeEach(() => {
    reset();
    vi.clearAllMocks();
    listen(Promise.resolve(handlers));
  });
  const methods = Object.values(InternalMethods);

  it.each(methods)('%s works only from the pages that need it', async m => {
    const message = { message: JSON.stringify({ method: m }) };
    for (const page of ['action.html', 'onboard.html', 'index.html']) {
      handlers.internalHandler.mockClear();
      const answer = await call({ ...wallet(page), tab }, message);
      if (CALLS[m].includes(page)) {
        expect(answer).toEqual({ result: 'true' });
      } else {
        expect(answer).toMatchObject({ error: { code: expect.anything() } });
        expect(handlers.internalHandler).not.toHaveBeenCalled();
      }
    }
  });

  it('is refused from a content script, whatever it says it is', async () => {
    for (const method of methods)
      expect(
        await call(web, {
          message: JSON.stringify({ method }),
          sender: { id: ID, ...wallet('action.html') },
          origin: { context: 'popup' },
          context: 'popup',
        }),
      ).toMatchObject({ error: { code: expect.anything() } });
    expect(handlers.internalHandler).not.toHaveBeenCalled();
  });

  it('gets an error if it can’t be read', async () => {
    for (const message of [null, 5, {}, { message: '{' }, { message: 'null' }])
      expect(await call(wallet('action.html'), message)).toMatchObject({
        error: { message: expect.any(String) },
      });
  });

  it('over a connection reaches nothing', async () => {
    const answers: any[] = [];
    const port = runtimeOf(web).connect();
    port.onMessage.addListener(message => answers.push(message));
    handlers.externalHandler.mockResolvedValue({ error: '{}' });
    port.postMessage({
      id: '1',
      provider: 'enkrypt',
      message: JSON.stringify({ method: InternalMethods.resetWallet }),
    });
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    expect(handlers.internalHandler).not.toHaveBeenCalled();
    // and it comes in as what it is
    expect(handlers.externalHandler.mock.calls[0][1]).toMatchObject({
      tabId: 7,
      origin: 'https://dapp.example',
    });
  });

  it('may take as long as it needs', async () => {
    vi.useFakeTimers();
    try {
      handlers.internalHandler.mockImplementationOnce(
        () =>
          new Promise(resolve =>
            setTimeout(() => resolve({ result: '"late"' }), 10 * 60_000),
          ),
      );
      const answer = call(wallet('action.html'), {
        message: JSON.stringify({
          method: InternalMethods.waitForFoundAccounts,
        }),
      });
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(await answer).toEqual({ result: '"late"' });
    } finally {
      vi.useRealTimers();
    }
  });
});
