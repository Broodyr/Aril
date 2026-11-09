import { describe, it, expect } from 'vitest';
import { isActiveChainId } from '../libs/transaction/chain-id';

describe('isActiveChainId', () => {
  it('accepts the active chain in hex, decimal or number form', () => {
    expect(isActiveChainId('0x1', '0x1')).toBe(true);
    expect(isActiveChainId('0x01', '0x1')).toBe(true);
    expect(isActiveChainId(1, '0x1')).toBe(true);
    expect(isActiveChainId('8453', '0x2105')).toBe(true);
    expect(isActiveChainId('0x2105', '0x2105')).toBe(true);
  });

  it('refuses another chain', () => {
    expect(isActiveChainId('0x1', '0x539')).toBe(false);
    expect(isActiveChainId(1, '0x2105')).toBe(false);
    expect(isActiveChainId('0x0', '0x1')).toBe(false);
  });

  it("refuses what isn't a number", () => {
    expect(isActiveChainId('mainnet', '0x1')).toBe(false);
    expect(isActiveChainId('', '0x1')).toBe(false);
    expect(isActiveChainId({}, '0x1')).toBe(false);
    expect(isActiveChainId(['0x1'], '0x1')).toBe(false);
    expect(isActiveChainId(true, '0x1')).toBe(false);
  });
});
