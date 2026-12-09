import { describe, expect, it } from 'vitest';
import {
  ASSET_POSTAGE,
  buildAssetSplit,
  planAssetSplit,
  SplitPlan,
} from '../libs/asset-split';
import { feeForSize } from '../libs/tx-plan';
import { PaymentType } from '../types/bitcoin-network';
import { InscriptionRef, WalletCoin } from '../types';

const P2WPKH = PaymentType.P2WPKH;

const coin = (
  txid: string,
  value: number,
  flags: Partial<WalletCoin> = {},
): WalletCoin =>
  ({
    txid,
    index: 0,
    address: 'a',
    value,
    carriesRunes: false,
    runesUnchecked: false,
    held: false,
    possibleDust: false,
    keyPublic: false,
    localAsset: false,
    ...flags,
  }) as WalletCoin;

const ins = (number: number, offset: number | null): InscriptionRef => ({
  id: `i${number}`,
  number: String(number),
  offset,
});

const ok = <T>(plan: SplitPlan<T> | string): SplitPlan<T> => {
  if (typeof plan === 'string') throw new Error(plan);
  return plan;
};

const split = (
  locked: WalletCoin[],
  plain: WalletCoin[] = [],
  maxOutputs = 20,
) =>
  planAssetSplit({
    locked,
    plain,
    feeRate: 2,
    paymentType: P2WPKH,
    maxOutputs,
  });

describe('planAssetSplit', () => {
  it('frees the BTC behind an inscription on the first sat', () => {
    const plan = ok(split([coin('c', 100_000, { inscriptions: [ins(7, 0)] })]));
    const fee = feeForSize(1, 2, 2, P2WPKH);
    expect(plan.outputs).toEqual([
      { value: ASSET_POSTAGE, asset: true, carries: ['inscription #7'] },
      { value: 100_000 - ASSET_POSTAGE - fee, asset: false, carries: [] },
    ]);
    expect(plan.fee).toBe(fee);
    expect(plan.freed + plan.kept + plan.fee).toBe(100_000);
  });

  it('cuts around an inscription in the middle of a coin', () => {
    const plan = ok(
      split([coin('c', 100_000, { inscriptions: [ins(1, 40_000)] })]),
    );
    expect(plan.outputs.map(o => [o.value, o.asset])).toEqual([
      [40_000, false],
      [ASSET_POSTAGE, true],
      [100_000 - 40_000 - ASSET_POSTAGE - plan.fee, false],
    ]);
  });

  it('keeps the inscribed sat inside its output (first-in-first-out)', () => {
    const offsets = [0, 300, 5_000, 5_100, 60_000];
    const c = coin('c', 100_000, {
      inscriptions: offsets.map((o, i) => ins(i, o)),
    });
    const plan = ok(split([c]));
    const ranges: [number, number, boolean][] = [];
    let pos = 0;
    for (const o of plan.outputs) {
      ranges.push([pos, pos + o.value, o.asset]);
      pos += o.value;
    }
    for (const o of offsets) {
      const holder = ranges.find(([s, e]) => o >= s && o < e)!;
      expect(holder[2]).toBe(true);
    }
    // gaps under the postage joined an asset output; every plain one is spendable
    plan.outputs
      .filter(o => !o.asset)
      .forEach(o => expect(o.value).toBeGreaterThanOrEqual(ASSET_POSTAGE));
    expect(pos + plan.fee).toBe(100_000);
  });

  it('puts runes on output 0 and never writes a runestone', () => {
    const plan = ok(split([coin('r', 50_000, { carriesRunes: true })]));
    expect(plan.outputs[0]).toEqual({
      value: ASSET_POSTAGE,
      asset: true,
      carries: ['runes'],
    });
    expect(plan.outputs[1].asset).toBe(false);
  });

  it('a coin that might carry runes goes first, so output 0 is its', () => {
    const plan = ok(
      split([
        coin('i', 20_000, { inscriptions: [ins(1, 0)] }),
        coin('r', 20_000, { runesUnchecked: true, carriesRunes: true }),
      ]),
    );
    expect(plan.inputs.map(c => c.txid)).toEqual(['r', 'i']);
    expect(plan.outputs[0].carries).toEqual(['runes']);
  });

  it('keeps a coin whole when a position is unknown or it is our own asset output', () => {
    const unknown = ok(
      split(
        [coin('u', 10_000, { inscriptions: [ins(3, null)] })],
        [coin('p', 50_000)],
      ),
    );
    expect(unknown.outputs[0]).toEqual({
      value: 10_000,
      asset: true,
      carries: ['inscription #3'],
    });
    const local = ok(
      split(
        [coin('l', ASSET_POSTAGE, { localAsset: true })],
        [coin('p', 50_000)],
      ),
    );
    expect(local.outputs[0].value).toBe(ASSET_POSTAGE);
    expect(local.outputs[0].asset).toBe(true);
    // our own outputs may hold runes: output 0 is theirs
    expect(local.outputs[0].carries).toContain('runes');
  });

  it('needs a plain coin for the fee when the locked coin is only postage', () => {
    const small = coin('s', ASSET_POSTAGE, { inscriptions: [ins(1, 0)] });
    expect(split([small])).toBe('insufficient');
    const plan = ok(split([small], [coin('p', 10_000)]));
    expect(plan.outputs.map(o => o.asset)).toEqual([true, false]);
    expect(plan.kept).toBe(ASSET_POSTAGE);
  });

  it('a leftover too small for its own output stays with the asset', () => {
    const fee = feeForSize(1, 1, 2, P2WPKH);
    const plan = ok(
      split([
        coin('c', ASSET_POSTAGE + fee + 100, { inscriptions: [ins(1, 0)] }),
      ]),
    );
    expect(plan.outputs).toEqual([
      { value: ASSET_POSTAGE + 100, asset: true, carries: ['inscription #1'] },
    ]);
    expect(plan.freed).toBe(0);
  });

  it('refuses when there are not enough unused addresses', () => {
    const c = coin('c', 100_000, {
      inscriptions: [ins(1, 0), ins(2, 10_000), ins(3, 20_000)],
    });
    expect(split([c], [], 3)).toBe('too-many-outputs');
    expect(typeof split([c], [], 6)).toBe('object');
  });
});

describe('buildAssetSplit', () => {
  const build = (locked: WalletCoin[], coins: WalletCoin[]) =>
    buildAssetSplit({
      locked,
      coins,
      feeRate: 2,
      paymentType: P2WPKH,
      maxOutputs: 20,
    });

  it('takes every coin of the address, so none stays behind the key', () => {
    const asset = coin('asset', ASSET_POSTAGE, { inscriptions: [ins(1, 0)] });
    const other = coin('other', 30_000);
    const elsewhere = coin('elsewhere', 90_000, { address: 'b' });
    const plan = ok(build([asset], [asset, other, elsewhere]));
    expect(plan.inputs.map(c => c.txid)).toEqual(['asset', 'other']);
  });

  it('adds one more address to pay the fee, preferring one already exposed', () => {
    const asset = coin('asset', ASSET_POSTAGE, { inscriptions: [ins(1, 0)] });
    const hidden = coin('hidden', 5_000, { address: 'b' });
    const exposed = coin('exposed', 50_000, { address: 'c', keyPublic: true });
    const plan = ok(build([asset], [asset, hidden, exposed]));
    expect(plan.inputs.map(c => c.txid)).toEqual(['asset', 'exposed']);
  });

  it('never borrows from an address that holds another locked coin', () => {
    const asset = coin('asset', ASSET_POSTAGE, { inscriptions: [ins(1, 0)] });
    const rich = coin('rich', 90_000, { address: 'b' });
    const runes = coin('runes', 600, { address: 'b', carriesRunes: true });
    expect(build([asset], [asset, rich, runes])).toBe('insufficient');
  });

  it('leaves held coins alone', () => {
    const asset = coin('asset', 20_000, { inscriptions: [ins(1, 0)] });
    const held = coin('held', 30_000, { held: true });
    const plan = ok(build([asset], [asset, held]));
    expect(plan.inputs.map(c => c.txid)).toEqual(['asset']);
  });
});
