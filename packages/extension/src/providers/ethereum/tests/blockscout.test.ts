// @vitest-environment node
import { describe, it, expect, afterEach, vi } from 'vitest';
import { NetworkNames } from '@enkryptcom/types';
import getBlockscoutBalances from '../libs/assets-handlers/blockscout';
import { NATIVE_TOKEN_ADDRESS } from '../libs/common';

const ADDRESS = '0x0000000000000000000000000000000000001234';
const TOKEN = '0x2acc95758f8b5f583470ba265eb685a8f45fc9d5';

/** Answers the address and token requests; the shapes are what Rootstock's
 * and Rollux's explorers returned on 2026-11-02. */
const fakeExplorer = (native: Response, tokens: Response) =>
  vi.stubGlobal('fetch', async (url: string) =>
    url.includes('/tokens?') ? tokens : native,
  );
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

afterEach(() => vi.unstubAllGlobals());

describe('Blockscout balances', () => {
  it('reads the native coin and ERC-20 balances', async () => {
    fakeExplorer(
      json({ hash: ADDRESS, coin_balance: '1000' }),
      json({
        items: [
          {
            token: {
              address_hash: TOKEN.toUpperCase().replace('0X', '0x'),
              decimals: '18',
              name: 'RIF',
              symbol: 'RIF',
            },
            value: '255',
          },
        ],
      }),
    );
    expect(
      await getBlockscoutBalances(NetworkNames.Rootstock, ADDRESS),
    ).toEqual([
      { contract: NATIVE_TOKEN_ADDRESS, balance: '0x3e8' },
      { contract: TOKEN, balance: '0xff' },
    ]);
  });

  it('reads an address the explorer has never seen as 0', async () => {
    fakeExplorer(
      json({ hash: ADDRESS, coin_balance: null }),
      json({ items: [] }),
    );
    expect(
      await getBlockscoutBalances(NetworkNames.Rootstock, ADDRESS),
    ).toEqual([{ contract: NATIVE_TOKEN_ADDRESS, balance: '0x0' }]);
    fakeExplorer(
      json({ message: 'Not found' }, 404),
      json({ message: 'Not found' }, 404),
    );
    expect(await getBlockscoutBalances(NetworkNames.Rollux, ADDRESS)).toEqual([
      { contract: NATIVE_TOKEN_ADDRESS, balance: '0x0' },
    ]);
  });

  it('rejects a failed lookup instead of reading it as 0', async () => {
    fakeExplorer(
      new Response('Bad gateway', { status: 502 }),
      json({ items: [] }),
    );
    await expect(
      getBlockscoutBalances(NetworkNames.Rootstock, ADDRESS),
    ).rejects.toBe('Blockscout: HTTP 502');
    fakeExplorer(json({ hash: ADDRESS, coin_balance: '5' }), json({}));
    await expect(
      getBlockscoutBalances(NetworkNames.Rootstock, ADDRESS),
    ).rejects.toBe('Error fetching balance data');
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('NetworkError');
    });
    await expect(
      getBlockscoutBalances(NetworkNames.Rootstock, ADDRESS),
    ).rejects.toThrow('NetworkError');
  });
});
