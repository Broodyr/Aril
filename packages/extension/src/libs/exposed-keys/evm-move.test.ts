import { describe, it, expect } from 'vitest';
import { findUnseenAccount, nextAssetToMove } from './evm-move';

const NATIVE = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE';
const asset = (
  contract: string | undefined,
  balance: string,
  usd: number | null,
) => ({
  contract,
  balance,
  balanceUSD: usd,
});

describe('EVM exposed-account move (WP12)', () => {
  it('moves priced tokens before the coin that pays the fees', () => {
    const eth = asset(NATIVE.toLowerCase(), '1000', 3);
    const usdc = asset('0xusdc', '5000000', 5);
    expect(nextAssetToMove([eth, usdc], NATIVE).next).toBe(usdc);
    expect(nextAssetToMove([eth, asset('0xusdc', '0', 0)], NATIVE).next).toBe(
      eth,
    );
  });

  it('leaves unpriced tokens and only counts them', () => {
    const spam = asset('0xspam', '999', null);
    expect(nextAssetToMove([spam], NATIVE)).toEqual({
      next: null,
      unpriced: 1,
    });
    expect(
      nextAssetToMove([spam, asset(NATIVE, '1', 0)], NATIVE).unpriced,
    ).toBe(1);
  });

  it('has nothing to move from an empty account', () => {
    expect(nextAssetToMove([asset(NATIVE, '0', 0)], NATIVE).next).toBeNull();
  });

  it('picks the first other account that is not the dApp one and looks unseen', async () => {
    const accounts = [
      { address: '0xA' },
      { address: '0xdapp' },
      { address: '0xseen' },
      { address: '0xfresh' },
    ];
    const target = await findUnseenAccount(
      accounts,
      '0xa',
      a => a === '0xdapp',
      async a => a !== '0xseen',
    );
    expect(target?.address).toBe('0xfresh');
    expect(
      await findUnseenAccount(
        accounts,
        '0xa',
        () => false,
        async () => false,
      ),
    ).toBeNull();
  });
});
