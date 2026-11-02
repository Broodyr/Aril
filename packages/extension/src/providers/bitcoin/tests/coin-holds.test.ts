import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NetworkNames } from '@enkryptcom/types';

const stored = new Map<string, unknown>();
vi.mock('@/libs/common/browser-storage', () => ({
  default: class {
    get = async (key: string) => {
      await Promise.resolve();
      return stored.get(key);
    };
    set = async (key: string, value: unknown) => {
      await Promise.resolve();
      stored.set(key, value);
    };
  },
}));

const { getHeldCoins, setCoinHeld } = await import('../libs/coin-holds');
const BTC = NetworkNames.Bitcoin;

describe('coin holds', () => {
  beforeEach(() => stored.clear());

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
