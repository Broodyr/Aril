import { describe, it, expect } from 'vitest';
import { planBTCSend, feeForSize } from '../libs/tx-plan';
import { PaymentType } from '../types/bitcoin-network';

const P2WPKH = PaymentType.P2WPKH;
const DUST = 546;
const base = {
  inputCount: 2,
  inputTotal: 100_000,
  feeRate: 10,
  paymentType: P2WPKH,
  dust: DUST,
};

describe('planBTCSend', () => {
  const fee1 = feeForSize(2, 1, 10, P2WPKH);
  const fee2 = feeForSize(2, 2, 10, P2WPKH);

  it('a one-output tx is one P2WPKH output (31 vB) cheaper', () => {
    expect(fee2 - fee1).toBe(310);
  });

  it('Max sends everything minus a one-output fee, with no change', () => {
    const plan = planBTCSend({ ...base, amount: 0, isMax: true });
    expect(plan).toEqual({
      amount: 100_000 - fee1,
      fee: fee1,
      change: 0,
      insufficient: false,
    });
  });

  it('a normal send pays a two-output fee and returns change', () => {
    const plan = planBTCSend({ ...base, amount: 50_000, isMax: false });
    expect(plan).toEqual({
      amount: 50_000,
      fee: fee2,
      change: 50_000 - fee2,
      insufficient: false,
    });
  });

  it('change below the dust limit goes to the fee instead', () => {
    const amount = 100_000 - fee2 - 300; // would leave 300 sats of change
    const plan = planBTCSend({ ...base, amount, isMax: false });
    expect(plan.change).toBe(0);
    expect(plan.fee).toBe(fee2 + 300);
    expect(plan.amount + plan.fee).toBe(100_000);
    expect(plan.insufficient).toBe(false);
  });

  it('change exactly at the dust limit is kept', () => {
    const amount = 100_000 - fee2 - DUST;
    const plan = planBTCSend({ ...base, amount, isMax: false });
    expect(plan.change).toBe(DUST);
    expect(plan.fee).toBe(fee2);
  });

  it('flags a send the inputs cannot cover', () => {
    const plan = planBTCSend({
      ...base,
      amount: 100_000 - fee1 + 1,
      isMax: false,
    });
    expect(plan.insufficient).toBe(true);
  });

  it('flags Max when the balance only covers the fee', () => {
    const plan = planBTCSend({
      ...base,
      inputTotal: fee1 + 100,
      amount: 0,
      isMax: true,
    });
    expect(plan.insufficient).toBe(true);
  });

  it('rounds fractional sat/vB fees up to whole sats', () => {
    const plan = planBTCSend({
      ...base,
      feeRate: 1.5,
      amount: 0,
      isMax: true,
    });
    expect(Number.isInteger(plan.fee)).toBe(true);
  });
});
