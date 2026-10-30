import { describe, it, expect } from 'vitest';
import { toBN } from 'web3-utils';
import {
  canPayFee,
  getSendAllAmount,
  getSpendable,
  parseAccountInfo,
} from '../libs/transferable';

const ED = toBN(100);
const FEE = toBN(10);
const account = (
  free: number,
  frozen = 0,
  reserved = 0,
  consumers = 0,
  providers = 1,
) => ({
  consumers,
  providers,
  free: toBN(free),
  reserved: toBN(reserved),
  frozen: toBN(frozen),
});

describe('Fork DOT transferable balance', () => {
  it('spendable is free minus the locked part', () => {
    expect(getSpendable(account(1000)).toString()).toBe('1000');
    expect(getSpendable(account(1000, 300)).toString()).toBe('700');
    // A lock may overlap reserved funds; only the excess binds free.
    expect(getSpendable(account(1000, 300, 200)).toString()).toBe('900');
    expect(getSpendable(account(100, 300)).toString()).toBe('0');
  });

  it('send-all empties an account that can be reaped', () => {
    expect(getSendAllAmount(account(1000), ED, FEE).toString()).toBe('990');
  });

  it('send-all keeps locks and, with consumers, the ED', () => {
    expect(getSendAllAmount(account(1000, 300), ED, FEE).toString()).toBe(
      '690',
    );
    // Holding an asset adds a consumer, so the account must stay alive.
    expect(
      getSendAllAmount(account(1000, 0, 0, 1), ED, FEE).toString(),
    ).toBe('890');
    expect(
      getSendAllAmount(account(1000, 300, 0, 1), ED, FEE).toString(),
    ).toBe('690');
    // A second provider (e.g. a sufficient asset) allows reaping again.
    expect(
      getSendAllAmount(account(1000, 0, 0, 1, 2), ED, FEE).toString(),
    ).toBe('990');
  });

  it('a fee must leave the ED and locks in place', () => {
    expect(canPayFee(account(110), ED, FEE)).toBe(true);
    expect(canPayFee(account(109), ED, FEE)).toBe(false);
    expect(canPayFee(account(0), ED, FEE)).toBe(false);
    expect(canPayFee(account(310, 300), ED, FEE)).toBe(true);
    expect(canPayFee(account(309, 300), ED, FEE)).toBe(false);
  });

  it('reads old and new runtime account layouts', () => {
    const now = parseAccountInfo({
      consumers: 1,
      providers: 1,
      data: { free: '1000', reserved: '5', frozen: '300' },
    });
    expect(now.frozen.toString()).toBe('300');
    expect(now.consumers).toBe(1);
    const old = parseAccountInfo({
      consumers: 0,
      providers: 1,
      data: { free: '1000', reserved: '0', miscFrozen: '50', feeFrozen: '70' },
    });
    expect(old.frozen.toString()).toBe('70');
  });
});
