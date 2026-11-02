import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NetworkNames } from '@enkryptcom/types';
import { HaskoinUnspentType } from '../types';

const cacheFetch = vi.fn();
vi.mock('@/libs/cache-fetch', () => ({ default: cacheFetch }));

const { filterOutOrdinals } = await import('../libs/filter-ordinals');

const utxo = (txid: string, index: number, value: number) =>
  ({ txid, index, value }) as HaskoinUnspentType;

describe('filterOutOrdinals', () => {
  beforeEach(() => cacheFetch.mockReset());

  it('drops exactly the inscribed outputs and keeps small plain coins', async () => {
    cacheFetch.mockResolvedValue({
      code: 0,
      data: { total: 1, list: [{ output: 'aa:0' }] },
    });
    const kept = await filterOutOrdinals('bc1q', NetworkNames.Bitcoin, [
      utxo('aa', 0, 546), // inscription
      utxo('bb', 1, 500), // small plain coin: upstream hid this
      utxo('cc', 0, 100_000),
    ]);
    expect(kept.map(u => `${u.txid}:${u.index}`)).toEqual(['bb:1', 'cc:0']);
  });

  it('rejects when the ordinals service fails', async () => {
    cacheFetch.mockResolvedValue({ code: 1 });
    await expect(
      filterOutOrdinals('bc1q', NetworkNames.Bitcoin, [utxo('aa', 0, 546)]),
    ).rejects.toThrow("can't retrieve ordinals");
  });

  it('rejects on an empty page instead of asking forever', async () => {
    cacheFetch.mockResolvedValue({ code: 0, data: { total: 5, list: [] } });
    await expect(
      filterOutOrdinals('bc1q', NetworkNames.Bitcoin, [utxo('aa', 0, 546)]),
    ).rejects.toThrow("can't retrieve ordinals");
  });

  it('skips the lookup on networks without ordinals', async () => {
    const utxos = [utxo('aa', 0, 546)];
    expect(
      await filterOutOrdinals('ltc1q', NetworkNames.Litecoin, utxos),
    ).toEqual(utxos);
    expect(cacheFetch).not.toHaveBeenCalled();
  });
});
