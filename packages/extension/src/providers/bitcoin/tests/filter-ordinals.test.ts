import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NetworkNames } from '@enkryptcom/types';
import { HaskoinUnspentType } from '../types';

const cacheFetch = vi.fn();
vi.mock('@/libs/cache-fetch', () => ({
  default: async (options: any, ttl: number) => {
    const json = await cacheFetch(options, ttl);
    options.check(json);
    return json;
  },
}));

const { markInscriptions, inscriptionOffset } =
  await import('../libs/filter-ordinals');

const utxo = (txid: string, index: number, value: number) =>
  ({ txid, index, value }) as HaskoinUnspentType;

describe('markInscriptions', () => {
  beforeEach(() => cacheFetch.mockReset());

  it('marks exactly the inscribed outputs, with positions, and keeps every coin', async () => {
    cacheFetch.mockResolvedValue({
      code: 0,
      data: {
        total: 2,
        list: [
          {
            output: 'aa:0',
            inscriptionId: 'x',
            inscriptionNumber: 5,
            location: 'aa:0:0',
          },
          {
            output: 'cc:0',
            inscriptionId: 'y',
            inscriptionNumber: 6,
            location: 'cc:0:40000',
          },
        ],
      },
    });
    const coins = await markInscriptions('bc1q', NetworkNames.Bitcoin, [
      utxo('aa', 0, 546), // inscription
      utxo('bb', 1, 500), // small plain coin: upstream hid this
      utxo('cc', 0, 100_000),
    ]);
    expect(coins.map(u => [u.txid, u.inscriptions])).toEqual([
      ['aa', [{ id: 'x', number: '5', offset: 0 }]],
      ['bb', undefined],
      ['cc', [{ id: 'y', number: '6', offset: 40_000 }]],
    ]);
  });

  it('an offset it cannot read is unknown, never guessed', () => {
    expect(inscriptionOffset('aa:0:12', 'aa:0', 546)).toBe(12);
    expect(inscriptionOffset('bb:0:12', 'aa:0', 546)).toBeNull(); // other coin
    expect(inscriptionOffset('aa:0', 'aa:0', 546)).toBeNull();
    expect(inscriptionOffset('aa:0:x', 'aa:0', 546)).toBeNull();
    expect(inscriptionOffset('aa:0:600', 'aa:0', 546)).toBeNull(); // past the coin
    expect(inscriptionOffset(undefined, 'aa:0', 546)).toBeNull();
  });

  it('rejects when the ordinals service fails', async () => {
    cacheFetch.mockResolvedValue({ code: 1 });
    await expect(
      markInscriptions('bc1q', NetworkNames.Bitcoin, [utxo('aa', 0, 546)]),
    ).rejects.toThrow("can't retrieve ordinals");
  });

  it('rejects on an empty page instead of asking forever', async () => {
    cacheFetch.mockResolvedValue({ code: 0, data: { total: 5, list: [] } });
    await expect(
      markInscriptions('bc1q', NetworkNames.Bitcoin, [utxo('aa', 0, 546)]),
    ).rejects.toThrow("can't retrieve ordinals");
  });

  it('skips the lookup on networks without ordinals', async () => {
    const utxos = [utxo('aa', 0, 546)];
    expect(
      await markInscriptions('ltc1q', NetworkNames.Litecoin, utxos),
    ).toEqual(utxos);
    expect(cacheFetch).not.toHaveBeenCalled();
  });
});
