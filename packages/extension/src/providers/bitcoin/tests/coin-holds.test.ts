import { describe, it, expect, vi, beforeEach } from 'vitest';
import { clearStored } from '@/libs/common/tests/memory-browser-storage';
import { NetworkNames } from '@enkryptcom/types';

vi.mock(
  '@/libs/common/browser-storage',
  () => import('@/libs/common/tests/memory-browser-storage'),
);

const { getHeldCoins, setCoinHeld } = await import('../libs/coin-holds');
const BTC = NetworkNames.Bitcoin;

describe('coin holds', () => {
  beforeEach(clearStored);

  it('starts with nothing on hold', async () => {
    expect(await getHeldCoins(BTC)).toEqual(new Set());
  });

  it('holds a coin and lets go of it again', async () => {
    await setCoinHeld(BTC, 'aa:0', true);
    expect(await getHeldCoins(BTC)).toEqual(new Set(['aa:0']));
    await setCoinHeld(BTC, 'aa:0', false);
    expect(await getHeldCoins(BTC)).toEqual(new Set());
  });

  it('keeps each network apart', async () => {
    await setCoinHeld(BTC, 'aa:0', true);
    expect(await getHeldCoins(NetworkNames.BitcoinTest)).toEqual(new Set());
  });

  it("doesn't lose a change when toggles land together", async () => {
    await Promise.all([
      setCoinHeld(BTC, 'aa:0', true),
      setCoinHeld(BTC, 'bb:0', true),
      setCoinHeld(BTC, 'cc:0', true),
    ]);
    expect(await getHeldCoins(BTC)).toEqual(new Set(['aa:0', 'bb:0', 'cc:0']));
  });
});
