import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NetworkNames } from '@enkryptcom/types';

const stored = new Map<string, unknown>();
vi.mock('@/libs/common/browser-storage', () => ({
  default: class {
    get = async (key: string) => {
      await Promise.resolve();
      return stored.get(key) ?? null;
    };
    set = async (key: string, value: unknown) => {
      await Promise.resolve();
      stored.set(key, value);
    };
  },
}));

const { getTokenSymbols, withRealCasing } = await import('./index');
const ETH = NetworkNames.Ethereum;
const STETH = '0xae7ab96520de3a18e5e111b5eaab095312d7fe84';
const CBBTC = '0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf';

const lookupFrom = (symbols: Record<string, string>) =>
  vi.fn(async (contract: string) => symbols[contract]);

describe('token symbols state', () => {
  beforeEach(() => stored.clear());

  it('looks a token up once, then answers from storage', async () => {
    const lookup = lookupFrom({ [STETH]: 'stETH' });
    expect(await getTokenSymbols(ETH, [STETH], lookup)).toEqual({
      [STETH]: 'stETH',
    });
    expect(await getTokenSymbols(ETH, [STETH], lookup)).toEqual({
      [STETH]: 'stETH',
    });
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it('looks up only the tokens it has not seen', async () => {
    await getTokenSymbols(ETH, [STETH], lookupFrom({ [STETH]: 'stETH' }));
    const lookup = lookupFrom({ [CBBTC]: 'cbBTC' });
    expect(await getTokenSymbols(ETH, [STETH, CBBTC], lookup)).toEqual({
      [STETH]: 'stETH',
      [CBBTC]: 'cbBTC',
    });
    expect(lookup.mock.calls).toEqual([[CBBTC]]);
  });

  it('matches contracts whatever their casing', async () => {
    const checksummed = '0xae7aB96520DE3A18E5e111B5EaAb095312D7fE84';
    const lookup = lookupFrom({ [STETH]: 'stETH' });
    expect(await getTokenSymbols(ETH, [checksummed], lookup)).toEqual({
      [STETH]: 'stETH',
    });
    await getTokenSymbols(ETH, [STETH], lookup);
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it('keeps each network apart', async () => {
    await getTokenSymbols(ETH, [STETH], lookupFrom({ [STETH]: 'stETH' }));
    const lookup = lookupFrom({});
    expect(await getTokenSymbols(NetworkNames.Base, [STETH], lookup)).toEqual(
      {},
    );
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it('leaves out failed lookups and tries them again next time', async () => {
    const lookup = vi
      .fn<(contract: string) => Promise<string | undefined>>()
      .mockRejectedValueOnce(new Error('rpc down'))
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce('stETH');
    expect(await getTokenSymbols(ETH, [STETH], lookup)).toEqual({});
    expect(await getTokenSymbols(ETH, [STETH], lookup)).toEqual({});
    expect(await getTokenSymbols(ETH, [STETH], lookup)).toEqual({
      [STETH]: 'stETH',
    });
    expect(lookup).toHaveBeenCalledTimes(3);
  });

  it('one failed token does not hide the others', async () => {
    const lookup = vi.fn(async (contract: string) => {
      if (contract === CBBTC) throw new Error('reverted');
      return 'stETH';
    });
    expect(await getTokenSymbols(ETH, [STETH, CBBTC], lookup)).toEqual({
      [STETH]: 'stETH',
    });
  });

  it('shares one lookup between accounts loading at once', async () => {
    const lookup = lookupFrom({ [STETH]: 'stETH', [CBBTC]: 'cbBTC' });
    const results = await Promise.all([
      getTokenSymbols(ETH, [STETH, CBBTC], lookup),
      getTokenSymbols(ETH, [STETH, CBBTC], lookup),
      getTokenSymbols(ETH, [STETH], lookup),
    ]);
    expect(results[0]).toEqual({ [STETH]: 'stETH', [CBBTC]: 'cbBTC' });
    expect(results[2]).toEqual({ [STETH]: 'stETH' });
    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it("doesn't lose symbols saved at the same time", async () => {
    await Promise.all([
      getTokenSymbols(ETH, [STETH], lookupFrom({ [STETH]: 'stETH' })),
      getTokenSymbols(ETH, [CBBTC], lookupFrom({ [CBBTC]: 'cbBTC' })),
    ]);
    expect(stored.get(ETH)).toEqual({ [STETH]: 'stETH', [CBBTC]: 'cbBTC' });
  });
});

describe('withRealCasing', () => {
  it('takes the on-chain casing', () => {
    expect(withRealCasing('steth', 'stETH')).toBe('stETH');
    expect(withRealCasing('cbbtc', 'cbBTC')).toBe('cbBTC');
    expect(withRealCasing('usdc', 'USDC')).toBe('USDC');
  });

  it('upper-cases the CoinGecko symbol without an on-chain one', () => {
    expect(withRealCasing('steth', undefined)).toBe('STETH');
  });

  it('keeps the CoinGecko symbol when on-chain differs in more than case', () => {
    expect(withRealCasing('usdc.e', 'USDC')).toBe('USDC.E');
  });
});
