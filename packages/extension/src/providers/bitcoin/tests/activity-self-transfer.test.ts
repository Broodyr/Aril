// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { haskoinHandler } from '../libs/activity-handlers';
import { HaskoinTxType } from '../types';

const OWN = 'tb1qown';
const OWN_2 = 'tb1qown2';
const OTHER = 'tb1qother';

vi.mock('@/libs/market-data', () => ({ default: class {} }));
vi.mock('../libs/hd-account', () => ({
  getHDAccount: async () => ({ address: 'pubkey' }),
}));

const output = (address: string | null, value: number) => ({
  address: address as string,
  value,
  pkscript: '00',
});
const tx = (
  inputs: string[],
  outputs: HaskoinTxType['outputs'],
): HaskoinTxType => ({
  txid: 'a',
  size: 110,
  version: 2,
  locktime: 0,
  fee: 110,
  inputs: inputs.map(address => ({
    txid: 'prev',
    pkscript: '00',
    value: 1000,
    address,
  })),
  outputs,
  block: { mempool: 1 },
  time: 1,
});
const activityOf = async (transaction: HaskoinTxType) => {
  const network = {
    name: 'test',
    api: async () => ({
      networkInfo: {},
      getHDScan: async () => ({
        addresses: [
          { address: OWN, txCount: 1 },
          { address: OWN_2, txCount: 1 },
        ],
      }),
      getTransactions: async () => [transaction],
    }),
  };
  const [activity] = await haskoinHandler(network as any, 'pubkey');
  return activity;
};

describe('Activity: coins that stay in the account', () => {
  it('marks a transaction paying only own addresses, like a Cancel', async () => {
    const activity = await activityOf(tx([OWN], [output(OWN_2, 890)]));
    expect(activity.isSelfTransfer).toBe(true);
    expect(activity.isIncoming).toBe(false);
    expect(activity.to).toBe(OWN_2);
    expect(activity.value).toBe('890');
  });

  it('leaves a send with change as a send', async () => {
    const activity = await activityOf(
      tx([OWN], [output(OTHER, 600), output(OWN_2, 290)]),
    );
    expect(activity.isSelfTransfer).toBe(false);
    expect(activity.to).toBe(OTHER);
    expect(activity.value).toBe('600');
  });

  it('counts a data output as leaving the account', async () => {
    const activity = await activityOf(tx([OWN], [output(null, 0)]));
    expect(activity.isSelfTransfer).toBe(false);
  });

  it('leaves an incoming payment alone', async () => {
    const activity = await activityOf(tx([OTHER], [output(OWN, 500)]));
    expect(activity.isSelfTransfer).toBe(false);
    expect(activity.isIncoming).toBe(true);
  });
});
