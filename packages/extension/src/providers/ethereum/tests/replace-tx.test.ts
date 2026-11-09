// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { randomBytes } from 'crypto';
import { bytesToHex } from '@ethereumjs/util';
import {
  buildReplacement,
  isRefusal,
  minReplacementFee,
  originalFromRpc,
  originalFromSigned,
  OriginalTx,
  planReplacement,
  replacementFees,
} from '../libs/transaction/replace';

const GWEI = 1_000_000_000n;
const ETH = 10n ** 18n;
const FROM = '0x1111111111111111111111111111111111111111';
const TO = '0x2222222222222222222222222222222222222222';
const TOKEN = '0x3333333333333333333333333333333333333333';

const plainSend = (over: Partial<OriginalTx> = {}): OriginalTx => ({
  nonce: 7n,
  to: TO,
  value: ETH / 10n,
  data: '0x',
  gasLimit: 21000n,
  fees: { maxFeePerGas: 20n * GWEI, maxPriorityFeePerGas: 1n * GWEI },
  accessList: [],
  ...over,
});

const plan = (over: Partial<Parameters<typeof planReplacement>[0]> = {}) =>
  planReplacement({
    original: plainSend(),
    from: FROM,
    isCancel: false,
    market: { maxFeePerGas: 10n * GWEI, maxPriorityFeePerGas: GWEI / 2n },
    balance: ETH,
    l1Fee: 0n,
    cancelGasLimit: 21000n,
    reduceValue: false,
    coin: 'ETH',
    ...over,
  });

describe('minReplacementFee', () => {
  it('is 10% more, rounded up', () => {
    expect(minReplacementFee(100n)).toBe(110n);
    expect(minReplacementFee(101n)).toBe(112n);
    expect(minReplacementFee(1n)).toBe(2n);
    expect(minReplacementFee(0n)).toBe(0n);
    expect(minReplacementFee(20n * GWEI)).toBe(22n * GWEI);
  });
});

describe('replacementFees', () => {
  it('raises a legacy gas price to the minimum or the going rate', () => {
    expect(replacementFees({ gasPrice: 10n }, { gasPrice: 9n })).toEqual({
      gasPrice: 11n,
    });
    expect(replacementFees({ gasPrice: 10n }, { gasPrice: 20n })).toEqual({
      gasPrice: 20n,
    });
  });

  it('raises both EIP-1559 fields by at least 10%', () => {
    expect(
      replacementFees(
        { maxFeePerGas: 30n, maxPriorityFeePerGas: 2n },
        { maxFeePerGas: 25n, maxPriorityFeePerGas: 1n },
      ),
    ).toEqual({ maxFeePerGas: 33n, maxPriorityFeePerGas: 3n });
    expect(
      replacementFees(
        { maxFeePerGas: 30n, maxPriorityFeePerGas: 2n },
        { maxFeePerGas: 40n, maxPriorityFeePerGas: 5n },
      ),
    ).toEqual({ maxFeePerGas: 40n, maxPriorityFeePerGas: 5n });
  });

  it('never lets the tip exceed the max fee', () => {
    const fees = replacementFees(
      { maxFeePerGas: 10n, maxPriorityFeePerGas: 10n },
      { maxFeePerGas: 5n, maxPriorityFeePerGas: 20n },
    );
    expect(fees).toEqual({ maxFeePerGas: 20n, maxPriorityFeePerGas: 20n });
  });

  it('keeps a legacy original legacy on a fee-market chain', () => {
    expect(
      replacementFees(
        { gasPrice: 10n },
        { maxFeePerGas: 15n, maxPriorityFeePerGas: 1n },
      ),
    ).toEqual({ gasPrice: 15n });
  });
});

describe('planReplacement', () => {
  it('repeats the original at a higher fee', () => {
    const r = plan();
    if (isRefusal(r)) throw new Error(r.refused);
    expect(r.needsConsent).toBeFalsy();
    expect(r.plan).toMatchObject({
      to: TO,
      value: ETH / 10n,
      data: '0x',
      gasLimit: 21000n,
      fees: {
        maxFeePerGas: 22n * GWEI,
        maxPriorityFeePerGas: (11n * GWEI) / 10n,
      },
      valueReduction: 0n,
    });
    expect(r.plan.maxNetworkFee).toBe(21000n * 22n * GWEI);
  });

  it('counts the L1 fee', () => {
    const r = plan({ l1Fee: 123n });
    if (isRefusal(r)) throw new Error(r.refused);
    expect(r.plan.maxNetworkFee).toBe(21000n * 22n * GWEI + 123n);
  });

  it('takes the higher fee from a Max send only with consent', () => {
    // a Max send: balance = value + gas limit × old max fee + L1 fee
    const l1Fee = 1000n;
    const original = plainSend();
    const balance = original.value + 21000n * 20n * GWEI + l1Fee;
    const asked = plan({ original, balance, l1Fee });
    if (isRefusal(asked)) throw new Error(asked.refused);
    expect(asked.needsConsent).toBe(true);
    const shortfall = 21000n * 2n * GWEI;
    expect(asked.plan.valueReduction).toBe(shortfall);
    expect(asked.plan.value).toBe(original.value - shortfall);
    expect(asked.plan.value + asked.plan.maxNetworkFee).toBe(balance);

    const agreed = plan({ original, balance, l1Fee, reduceValue: true });
    if (isRefusal(agreed)) throw new Error(agreed.refused);
    expect(agreed.needsConsent).toBe(false);
    expect(agreed.plan.value).toBe(asked.plan.value);
  });

  it("refuses to shrink a contract call or a token send's amount", () => {
    const tokenSend = plainSend({
      to: TOKEN,
      value: 0n,
      data: '0xa9059cbb' + '00'.repeat(64),
      gasLimit: 65000n,
    });
    const r = plan({ original: tokenSend, balance: 65000n * 20n * GWEI });
    expect(isRefusal(r) && r.refused).toBe('Not enough ETH to pay this fee.');

    const payableCall = plainSend({ data: '0xd0e30db0', gasLimit: 50000n });
    const r2 = plan({
      original: payableCall,
      balance: payableCall.value + 50000n * 20n * GWEI,
    });
    expect(isRefusal(r2) && r2.refused).toMatch(/on top of what/);
  });

  it('refuses a Max that would leave nothing', () => {
    const r = plan({ balance: 21000n * 22n * GWEI });
    expect(isRefusal(r)).toBe(true);
  });

  it('cancels by sending nothing to yourself', () => {
    const tokenSend = plainSend({
      to: TOKEN,
      value: 0n,
      data: '0xa9059cbb' + '00'.repeat(64),
      gasLimit: 65000n,
      accessList: [{ address: TOKEN, storageKeys: [] }],
    });
    const r = plan({ original: tokenSend, isCancel: true });
    if (isRefusal(r)) throw new Error(r.refused);
    expect(r.plan).toMatchObject({
      to: FROM,
      value: 0n,
      data: '0x',
      gasLimit: 21000n,
      accessList: [],
    });
  });

  it("gives a Cancel the estimated gas, or 21000 when there's no estimate", () => {
    const none = plan({ isCancel: true, cancelGasLimit: 0n });
    const low = plan({ isCancel: true, cancelGasLimit: 12000n });
    const high = plan({ isCancel: true, cancelGasLimit: 30000n });
    if (isRefusal(none) || isRefusal(low) || isRefusal(high))
      throw new Error('refused');
    expect(none.plan.gasLimit).toBe(21000n);
    expect(low.plan.gasLimit).toBe(12000n);
    expect(high.plan.gasLimit).toBe(30000n);
  });

  it('refuses a Cancel it cannot pay for', () => {
    const r = plan({ isCancel: true, balance: 1000n });
    expect(isRefusal(r) && r.refused).toBe('Not enough ETH to pay this fee.');
  });
});

describe('signed originals', () => {
  const key = randomBytes(32);

  it('reads back an EIP-1559 send and keeps its nonce in the replacement', () => {
    const r = plan();
    if (isRefusal(r)) throw new Error(r.refused);
    const signed = buildReplacement(r.plan, 7n, 8453n).sign(key);
    const hex = bytesToHex(signed.serialize());
    const read = originalFromSigned(hex, 8453n);
    expect(read).toMatchObject({
      nonce: 7n,
      to: TO,
      value: ETH / 10n,
      data: '0x',
      gasLimit: 21000n,
      fees: r.plan.fees,
    });
    expect(originalFromSigned(hex, 1n)).toBeNull();
  });

  it('reads back a legacy send for its own chain only', () => {
    const r = plan({ original: plainSend({ fees: { gasPrice: 5n * GWEI } }) });
    if (isRefusal(r)) throw new Error(r.refused);
    expect(r.plan.fees).toEqual({ gasPrice: 10n * GWEI });
    const signed = buildReplacement(r.plan, 3n, 56n).sign(key);
    const hex = bytesToHex(signed.serialize());
    expect(originalFromSigned(hex, 56n)).toMatchObject({
      nonce: 3n,
      fees: { gasPrice: 10n * GWEI },
    });
    expect(originalFromSigned(hex, 1n)).toBeNull();
  });

  it('refuses what is not a transaction', () => {
    expect(originalFromSigned('0x1234', 1n)).toBeNull();
    expect(originalFromSigned('', 1n)).toBeNull();
  });
});

describe('originalFromRpc', () => {
  it('reads web3 shapes', () => {
    expect(
      originalFromRpc({
        nonce: 5,
        to: TO,
        value: '1000',
        input: '0x',
        gas: 21000,
        gasPrice: '30',
        maxFeePerGas: '30',
        maxPriorityFeePerGas: '2',
        type: '0x2',
      }),
    ).toEqual({
      nonce: 5n,
      to: TO,
      value: 1000n,
      data: '0x',
      gasLimit: 21000n,
      fees: { maxFeePerGas: 30n, maxPriorityFeePerGas: 2n },
      accessList: [],
    });
    expect(
      originalFromRpc({
        nonce: '0x1',
        to: null,
        value: '0x0',
        gas: '0x5208',
        gasPrice: '7',
      })?.fees,
    ).toEqual({ gasPrice: 7n });
  });

  it('refuses kinds this wallet does not make', () => {
    expect(
      originalFromRpc({ nonce: 1, value: 0, gas: 1, gasPrice: 1, type: 3 }),
    ).toBeNull();
  });
});
