import { describe, it, expect } from 'vitest';
import {
  planBTCSend,
  feeForSize,
  selectCoins,
  isPossibleDust,
  isSpendable,
  summarizeHeldBack,
} from '../libs/tx-plan';
import { PaymentType } from '../types/bitcoin-network';
import { WalletCoin } from '../types';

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

  describe('every coin of an address together', () => {
    const at = (address: string, ...values: number[]) =>
      values.map((value, i) => ({ value, address, id: `${address}${i}` }));
    const selectGrouped = (
      utxos: { value: number; address: string }[],
      amount: number,
      feeRate = 10,
    ) =>
      selectCoins({
        utxos,
        amount,
        feeRate,
        paymentType: P2WPKH,
        dust: DUST,
        groupKey: c => c.address,
      });

    it('takes the other coins of an address it spends from', () => {
      const utxos = [...at('a', 200_000, 30_000), ...at('b', 120_000)];
      expect(select(utxos, 100_000).coins.map(c => c.value)).toEqual([200_000]);
      const { coins: picked, plan } = selectGrouped(utxos, 100_000);
      expect(picked.map(c => c.id)).toEqual(['a0', 'a1']);
      expect(plan.insufficient).toBe(false);
    });

    it('can prefer another address when that needs no change', () => {
      const amount = 50_000;
      const exact = amount + feeForSize(2, 1, 10, P2WPKH);
      const utxos = [
        ...at('a', 400_000, 5_000),
        ...at('b', exact - 20_000, 20_000),
      ];
      const { coins: picked, plan } = selectGrouped(utxos, amount);
      expect(picked.map(c => c.id)).toEqual(['b0', 'b1']);
      expect(plan.change).toBe(0);
    });

    it('leaves a coin out that costs more than it holds', () => {
      const { coins: picked } = selectGrouped(at('a', 200_000, 500), 100_000);
      expect(picked.map(c => c.value)).toEqual([200_000]);
    });

    it('agrees with planBTCSend and never splits an address', () => {
      const utxos = [
        ...at('a', 1_234, 56_789),
        ...at('b', 98_765),
        ...at('c', 43_210, 77_777, 5_555),
      ];
      for (const amount of [1_000, 50_000, 120_000, 200_000]) {
        const { coins: picked, plan } = selectGrouped(utxos, amount, 7.5);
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
        for (const address of new Set(picked.map(c => c.address)))
          expect(picked.filter(c => c.address === address)).toHaveLength(
            utxos.filter(c => c.address === address).length,
          );
      }
    });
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

describe('selection around coins set apart', () => {
  const coin = (
    txid: string,
    value: number,
    flags: Partial<WalletCoin> = {},
  ): WalletCoin =>
    ({
      txid,
      index: 0,
      value,
      carriesRunes: false,
      held: false,
      possibleDust: false,
      ...flags,
    }) as WalletCoin;
  const wallet = [
    coin('rune', 80_000, { carriesRunes: true }),
    coin('held', 40_000, { held: true }),
    coin('dust', 546, { possibleDust: true }),
    coin('plain', 10_000),
  ];
  const spendable = wallet.filter(isSpendable);
  const select = (amount: number, utxos = spendable) =>
    selectCoins({
      utxos,
      amount,
      feeRate: 1,
      paymentType: P2WPKH,
      dust: DUST,
    });
  const ids = (coins: WalletCoin[]) => coins.map(c => c.txid);

  it('only rune and held coins stop being spendable; small ones stay', () => {
    expect(ids(spendable)).toEqual(['dust', 'plain']);
    expect(isSpendable(coin('tiny', 330))).toBe(true);
    expect(isSpendable(coin('tiny', 330, { possibleDust: true }))).toBe(true);
  });

  it('never picks a rune or held coin, even when they would cover the send', () => {
    const { coins, plan } = select(9_000);
    expect(ids(coins)).toEqual(['plain']);
    expect(plan.insufficient).toBe(false);
  });

  it('reports not enough rather than reach for a rune or held coin', () => {
    const { coins, plan } = select(50_000);
    expect(plan.insufficient).toBe(true);
    expect(ids(coins)).not.toContain('rune');
    expect(ids(coins)).not.toContain('held');
  });

  it("doesn't touch a dust coin when another coin covers the send", () => {
    expect(ids(select(5_000).coins)).toEqual(['plain']);
  });

  it('can still spend a dust coin: it warns, it never excludes', () => {
    // needs both coins: 10,000 alone can't pay 10,200 plus the fee
    const { coins, plan } = select(10_200);
    expect(ids(coins)).toEqual(['plain', 'dust']);
    expect(plan.insufficient).toBe(false);
  });

  it('Max spends only spendable coins, dust included', () => {
    const inputTotal = spendable.reduce((sum, c) => sum + c.value, 0);
    const plan = planBTCSend({
      inputCount: spendable.length,
      inputTotal,
      amount: 0,
      isMax: true,
      feeRate: 1,
      paymentType: P2WPKH,
      dust: DUST,
    });
    const fee = feeForSize(2, 1, 1, P2WPKH);
    expect(inputTotal).toBe(10_546);
    expect(plan).toEqual({
      amount: 10_546 - fee,
      fee,
      change: 0,
      insufficient: false,
    });
  });

  it('adds up what the balance counts but a send cannot use', () => {
    // 130,546 in coins plus 5,000 inscribed or unconfirmed, so not listed
    expect(summarizeHeldBack(wallet, 135_546)).toEqual({
      runes: 80_000,
      held: 40_000,
      other: 5_000,
      total: 125_000,
    });
  });

  it('nothing held back when every coin is spendable', () => {
    expect(summarizeHeldBack(spendable, 10_546).total).toBe(0);
  });

  it('counts a held rune coin as runes: lifting the hold would not free it', () => {
    const both = coin('both', 700, { carriesRunes: true, held: true });
    expect(summarizeHeldBack([both], 700)).toEqual({
      runes: 700,
      held: 0,
      other: 0,
      total: 700,
    });
  });

  it('a balance older than the coins never makes a negative figure', () => {
    expect(summarizeHeldBack(spendable, 100).other).toBe(0);
  });
});

describe('isPossibleDust', () => {
  it('needs a small coin on an address with other history', () => {
    expect(isPossibleDust(1000, 2)).toBe(true);
    expect(isPossibleDust(1001, 2)).toBe(false);
    expect(isPossibleDust(546, 1)).toBe(false);
  });
});
