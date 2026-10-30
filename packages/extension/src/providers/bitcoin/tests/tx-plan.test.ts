import { describe, it, expect } from 'vitest';
import { planBTCSend, feeForSize, selectCoins } from '../libs/tx-plan';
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

describe('selectCoins', () => {
  const coins = (...values: number[]) =>
    values.map((value, i) => ({ value, id: `utxo${i}` }));
  const select = (utxos: { value: number }[], amount: number, feeRate = 10) =>
    selectCoins({ utxos, amount, feeRate, paymentType: P2WPKH, dust: DUST });

  it('spends one large coin rather than every coin', () => {
    const { coins: picked, plan } = select(
      coins(5_000, 1_000_000, 20_000, 8_000),
      100_000,
    );
    expect(picked.map(c => c.value)).toEqual([1_000_000]);
    expect(plan.insufficient).toBe(false);
    expect(plan.change).toBe(1_000_000 - 100_000 - plan.fee);
  });

  it('prefers a set that needs no change output', () => {
    const amount = 30_000;
    const exact = amount + feeForSize(2, 1, 10, P2WPKH); // two coins cover it exactly
    const { coins: picked, plan } = select(
      coins(500_000, exact - 12_000, 12_000, 3_000),
      amount,
    );
    expect(picked.map(c => c.value).sort((a, b) => a - b)).toEqual([
      12_000,
      exact - 12_000,
    ]);
    expect(plan.change).toBe(0);
    expect(plan.amount + plan.fee).toBe(exact);
  });

  it('falls back to largest-first when no changeless set exists', () => {
    const { coins: picked, plan } = select(
      coins(40_000, 70_000, 60_000),
      100_000,
    );
    expect(picked.map(c => c.value)).toEqual([70_000, 60_000]);
    expect(plan.insufficient).toBe(false);
    expect(plan.change).toBeGreaterThan(0);
  });

  it('returns every coin, flagged insufficient, when the balance is short', () => {
    const { coins: picked, plan } = select(coins(10_000, 20_000), 50_000);
    expect(picked).toHaveLength(2);
    expect(plan.insufficient).toBe(true);
  });

  it('leaves out coins worth less than the fee to spend them', () => {
    // 68 vB per input at 10 sat/vB = 680 sats: a 600-sat coin costs more than it adds
    const { coins: picked } = select(coins(600, 600, 200_000), 100_000);
    expect(picked.map(c => c.value)).toEqual([200_000]);
  });

  it('agrees with planBTCSend on the chosen coins', () => {
    const utxos = coins(1_234, 56_789, 98_765, 43_210, 77_777, 5_555);
    for (const amount of [1_000, 50_000, 120_000, 200_000]) {
      const { coins: picked, plan } = select(utxos, amount, 7.5);
      expect(plan).toEqual(
        planBTCSend({
          inputCount: picked.length,
          inputTotal: picked.reduce((s, c) => s + c.value, 0),
          amount,
          isMax: false,
          feeRate: 7.5,
          paymentType: P2WPKH,
          dust: DUST,
        }),
      );
      expect(plan.insufficient).toBe(false);
    }
  });

  it('counts fixed inputs (an ordinal) in the fee', () => {
    const plain = select(coins(50_000), 0);
    const withOrdinal = selectCoins({
      utxos: coins(50_000),
      amount: 0,
      feeRate: 10,
      paymentType: P2WPKH,
      dust: DUST,
      fixedInputs: 1,
    });
    expect(withOrdinal.plan.fee - plain.plan.fee).toBe(680);
  });

  it('stays fast on a large wallet', () => {
    const utxos = coins(
      ...Array.from({ length: 200 }, (_, i) => 1_000 + i * 997),
    );
    const start = Date.now();
    const { plan } = select(utxos, 1_234_567);
    expect(plan.insufficient).toBe(false);
    expect(Date.now() - start).toBeLessThan(1_000);
  });
});
