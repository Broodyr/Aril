// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { HaskoinTxType, HaskoinUnspentType } from '../types';
import {
  currentFeeRate,
  isRefusal,
  loadSpareCoins,
  OwnAddress,
  planCancel,
  planSpeedUp,
  speedUpRefusal,
} from '../libs/speed-up';

const SCRIPT = `0014${'ab'.repeat(20)}`;
const MINE_1 = 'tb1qmine1';
const MINE_CHANGE = 'tb1qminechange';
const THEM = 'tb1qthem';
const own = new Map<string, OwnAddress>([
  [MINE_1, { path: { change: 0, index: 0 }, publicKey: '0xaa' }],
  [MINE_CHANGE, { path: { change: 1, index: 0 }, publicKey: '0xbb' }],
]);
const DUST = 546;
const NEXT = { address: 'tb1qnext', path: { change: 1 as const, index: 1 } };

// one input, two outputs: 140.5 vB in the shared size table
const txWithChange = (over: Partial<HaskoinTxType> = {}): HaskoinTxType => ({
  txid: 'old',
  size: 222,
  version: 2,
  locktime: 0,
  fee: 141,
  weight: 561,
  inputs: [
    {
      txid: 'parent',
      output: 1,
      sequence: 0xfffffffd,
      pkscript: SCRIPT,
      value: 100_000,
      address: MINE_1,
    },
  ],
  outputs: [
    { address: THEM, pkscript: SCRIPT, value: 40_000 },
    { address: MINE_CHANGE, pkscript: SCRIPT, value: 59_859 },
  ],
  block: { mempool: 1 },
  time: 1,
  ...over,
});
const maxTx = (): HaskoinTxType =>
  txWithChange({
    fee: 110,
    outputs: [{ address: THEM, pkscript: SCRIPT, value: 99_890 }],
  });
const coin = (
  txid: string,
  value: number,
  address = MINE_1,
): HaskoinUnspentType => ({
  address,
  block: { height: 10, position: 0 },
  txid,
  index: 0,
  pkscript: SCRIPT,
  value,
  hdPath: { change: 0, index: 3 },
  publicKey: '0xcc',
});
const base = { own, spareCoins: [], nextChange: NEXT, dust: DUST };

const planOf = (r: ReturnType<typeof planSpeedUp>) => {
  if (isRefusal(r)) throw new Error(r.refused);
  return r.plan;
};
const conserved = (p: ReturnType<typeof planOf>) =>
  p.inputs.reduce((s, i) => s + i.witnessUtxo.value, 0) -
  p.outputs.reduce((s, o) => s + o.value, 0);

describe('Speed up: when a transaction can be replaced', () => {
  it('refuses a confirmed transaction', () => {
    expect(
      speedUpRefusal(txWithChange({ block: { height: 5, position: 0 } }), own),
    ).toContain('already confirmed');
  });

  it('refuses a transaction that does not signal RBF', () => {
    const tx = txWithChange();
    tx.inputs[0].sequence = 0xffffffff;
    expect(speedUpRefusal(tx, own)).toContain("doesn't signal RBF");
  });

  it('refuses coins from outside the account', () => {
    const tx = txWithChange();
    tx.inputs[0].address = 'tb1qsomeoneelse';
    expect(speedUpRefusal(tx, own)).toContain("aren't from this account");
  });

  it('refuses when a later transaction spends an output', () => {
    const tx = txWithChange();
    tx.outputs[1].spent = true;
    expect(speedUpRefusal(tx, own)).toContain('cancel that transaction');
  });

  it('accepts a pending RBF send of our own coins', () => {
    expect(speedUpRefusal(txWithChange(), own)).toBeNull();
  });
});

describe('Coins a replacement may add', () => {
  const tx = () => txWithChange();
  const spent = () => ({
    ...coin(tx().inputs[0].txid, 5000),
    index: tx().inputs[0].output!,
  });

  it('leaves out the coins it already spends', async () => {
    const spare = coin('spare', 5000);
    expect(await loadSpareCoins(tx(), async () => [spent(), spare])).toEqual([
      spare,
    ]);
  });

  it('leaves out unconfirmed coins', async () => {
    const pending = {
      ...coin('pending', 5000),
      block: { height: 0, position: 0 },
    };
    expect(await loadSpareCoins(tx(), async () => [pending])).toEqual([]);
  });

  it('a failed lookup means unchecked, not a stopped replacement', async () => {
    expect(
      await loadSpareCoins(tx(), async () => {
        throw new Error('runes lookup failed');
      }),
    ).toBeNull();
  });

  it('with no coins to add, the change still pays', () => {
    const plan = planOf(planSpeedUp({ ...base, tx: tx(), feeRate: 2 }));
    expect(plan.addedCoins).toBe(0);
    expect(plan.change).toBeGreaterThan(DUST);
  });
});

describe('Cancel', () => {
  const cancel = (tx: HaskoinTxType, feeRate: number) =>
    planCancel({ tx, own, returnAddress: MINE_1, feeRate, dust: DUST });

  it('pays the same coins back to the account, minus the new fee', () => {
    const plan = planOf(cancel(txWithChange(), 5));
    expect(plan.inputs.map(i => i.hash)).toEqual(['parent']);
    expect(plan.outputs).toEqual([
      { address: MINE_1, value: 100_000 - plan.fee },
    ]);
    expect(plan.fee).toBe(Math.ceil(109.5 * 5));
    expect(conserved(plan)).toBe(plan.fee);
  });

  it('always beats the old fee by the new size (BIP-125)', () => {
    const plan = planOf(cancel(txWithChange(), 0.5));
    expect(plan.fee).toBeGreaterThanOrEqual(141 + 110);
  });

  it('refuses what speed up refuses', () => {
    const tx = txWithChange();
    tx.outputs[1].spent = true;
    const result = cancel(tx, 5);
    expect(isRefusal(result) && result.refused).toContain(
      'cancel that transaction',
    );
  });

  it('refuses when only dust would come back', () => {
    const tx = txWithChange();
    tx.inputs[0].value = 900;
    const result = cancel(tx, 5);
    expect(isRefusal(result) && result.refused).toContain('Not enough coins');
  });
});

describe('Speed up: who pays', () => {
  it('takes the extra fee from the change, recipient untouched', () => {
    const plan = planOf(
      planSpeedUp({ ...base, tx: txWithChange(), feeRate: 5 }),
    );
    expect(plan.fee).toBe(Math.ceil(140.5 * 5));
    expect(plan.outputs[0]).toEqual({ address: THEM, value: 40_000 });
    expect(plan.outputs[1].address).toBe(MINE_CHANGE);
    expect(plan.outputs[1].value).toBe(59_859 + 141 - plan.fee);
    expect(plan.recipientReduction).toBe(0);
    expect(plan.newChangePath).toBeUndefined();
    expect(conserved(plan)).toBe(plan.fee);
  });

  it('signs each original input with its own address', () => {
    const plan = planOf(
      planSpeedUp({ ...base, tx: txWithChange(), feeRate: 5 }),
    );
    expect(plan.inputs).toEqual([
      {
        hash: 'parent',
        index: 1,
        witnessUtxo: { script: SCRIPT, value: 100_000 },
        hdPath: { change: 0, index: 0 },
        publicKey: '0xaa',
      },
    ]);
  });

  it('always beats the old fee by the new size (BIP-125)', () => {
    // A rate that would give a lower fee than the original paid.
    const plan = planOf(
      planSpeedUp({ ...base, tx: txWithChange(), feeRate: 0.5 }),
    );
    expect(plan.fee).toBeGreaterThanOrEqual(141 + 141);
  });

  it('counts a larger recipient script in the size', () => {
    const taproot = `5120${'cd'.repeat(32)}`;
    const tx = txWithChange();
    tx.outputs[0].pkscript = taproot;
    const plan = planOf(planSpeedUp({ ...base, tx, feeRate: 10 }));
    expect(plan.fee).toBe(Math.ceil((140.5 + 12) * 10));
  });

  it('drops the change when what is left of it would be dust', () => {
    const tx = txWithChange();
    tx.outputs[0].value = 99_000;
    tx.outputs[1].value = 859; // 100000 - 99000 - 141
    const plan = planOf(planSpeedUp({ ...base, tx, feeRate: 4 }));
    expect(plan.outputs).toEqual([{ address: THEM, value: 99_000 }]);
    expect(plan.fee).toBe(1000);
    expect(plan.change).toBe(0);
  });

  it('adds a confirmed coin and a new change output when change cannot pay', () => {
    const plan = planOf(
      planSpeedUp({
        ...base,
        tx: maxTx(),
        feeRate: 10,
        spareCoins: [coin('small', 1000, 'tb1qother'), coin('big', 50_000)],
      }),
    );
    expect(plan.addedCoins).toBe(1);
    expect(plan.inputs[1].hash).toBe('big');
    expect(plan.inputs[1].hdPath).toEqual({ change: 0, index: 3 });
    expect(plan.outputs[0]).toEqual({ address: THEM, value: 99_890 });
    expect(plan.outputs[1].address).toBe(NEXT.address);
    expect(plan.newChangePath).toEqual(NEXT.path);
    expect(plan.recipientReduction).toBe(0);
    expect(conserved(plan)).toBe(plan.fee);
  });

  it('adds every coin of an address together', () => {
    const plan = planOf(
      planSpeedUp({
        ...base,
        tx: maxTx(),
        feeRate: 10,
        spareCoins: [
          coin('alone', 40_000, 'tb1qother'),
          coin('sibling', 2_000),
          coin('big', 50_000),
          coin('dust', 300), // costs more than it holds: stays
        ],
      }),
    );
    expect(plan.inputs.slice(1).map(i => i.hash)).toEqual(['big', 'sibling']);
    expect(plan.addedCoins).toBe(2);
    expect(conserved(plan)).toBe(plan.fee);
  });

  it('asks before the recipient gets less', () => {
    const result = planSpeedUp({ ...base, tx: maxTx(), feeRate: 10 });
    if (isRefusal(result)) throw new Error(result.refused);
    expect(result.needsConsent).toBe(true);
    expect(result.plan.recipientReduction).toBe(
      99_890 - (100_000 - result.plan.fee),
    );
  });

  it('reduces the recipient once the user agreed', () => {
    const result = planSpeedUp({
      ...base,
      tx: maxTx(),
      feeRate: 10,
      reduceRecipient: true,
    });
    if (isRefusal(result)) throw new Error(result.refused);
    expect(result.needsConsent).toBeFalsy();
    expect(result.plan.outputs).toHaveLength(1);
    expect(result.plan.outputs[0].value).toBe(100_000 - result.plan.fee);
    expect(conserved(result.plan)).toBe(result.plan.fee);
  });

  it('refuses to reduce an amount down to dust', () => {
    const tx = txWithChange({
      fee: 110,
      inputs: [{ ...txWithChange().inputs[0], value: 1000 }],
      outputs: [{ address: THEM, pkscript: SCRIPT, value: 890 }],
    });
    const result = planSpeedUp({
      ...base,
      tx,
      feeRate: 10,
      reduceRecipient: true,
    });
    expect(isRefusal(result) && result.refused).toContain('Not enough coins');
  });

  it('treats a lone output as the payment, even to an own address', () => {
    const tx = maxTx();
    tx.outputs[0].address = MINE_CHANGE;
    const result = planSpeedUp({ ...base, tx, feeRate: 10 });
    if (isRefusal(result)) throw new Error(result.refused);
    expect(result.needsConsent).toBe(true);
  });

  it('reports the current rate from the weight when it has one', () => {
    expect(currentFeeRate(txWithChange())).toBeCloseTo(141 / 140.25);
    expect(currentFeeRate(txWithChange({ weight: undefined }))).toBeCloseTo(
      141 / 222,
    );
  });
});
