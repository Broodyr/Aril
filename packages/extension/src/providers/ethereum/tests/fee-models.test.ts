// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { numberToHex, toBN } from 'web3-utils';
import { GasPriceTypes } from '@/providers/common/types';
import Transaction from '../libs/transaction';
import {
  getNoRewardTip,
  getPriorityFeeBasedOnType,
  needsNoRewardTip,
} from '../libs/transaction/gas-utils';
import { FormattedFeeHistory } from '../libs/transaction/types';
import scroll from '../networks/scroll';
import blast from '../networks/blast';
import opBNB from '../networks/op-bnb';
import zksync from '../networks/zksync';
import base from '../networks/base';

const GWEI = 1_000_000_000;
const FROM = '0x7cb57b5a97eabe94205c07890be4c1ad31e486a8';
const TO = '0x0000000000000000000000000000000000000abc';
const OP_ORACLE = '0x420000000000000000000000000000000000000F';
const SCROLL_ORACLE = '0x5300000000000000000000000000000000000002';

/** A node: fee-market if nextBaseFee and rewards are given, else legacy. */
const fakeWeb3 = (options: {
  baseFee?: number;
  rewards?: number[];
  gasPrice?: number;
  oracle?: string;
  l1Fee?: number | (() => number);
  gasLimit?: number;
}) => {
  const getL1Fee = vi.fn(() => ({
    call: () =>
      Promise.resolve(
        String(
          typeof options.l1Fee === 'function'
            ? options.l1Fee()
            : (options.l1Fee ?? 0),
        ),
      ),
  }));
  const contract = vi.fn();
  class Contract {
    methods = { getL1Fee };
    constructor(_abi: unknown, address: string) {
      contract(address);
    }
  }
  return {
    getL1Fee,
    contract,
    web3: {
      Contract,
      getCode: (address: string) =>
        Promise.resolve(address === options.oracle ? '0x60' : '0x'),
      getBlock: () =>
        Promise.resolve({
          baseFeePerGas: options.baseFee || undefined,
        }),
      getFeeHistory: () =>
        options.baseFee
          ? Promise.resolve({
              oldestBlock: '0x1',
              baseFeePerGas: [
                numberToHex(options.baseFee),
                numberToHex(options.baseFee),
              ],
              gasUsedRatio: [0.5],
              reward: [
                (options.rewards ?? [0, 0, 0, 0]).map(r => numberToHex(r)),
              ],
            })
          : Promise.reject(new Error('no history')),
      getGasPrice: () => Promise.resolve(String(options.gasPrice ?? 0)),
      getTransactionCount: () => Promise.resolve(0),
      estimateGas: () => Promise.resolve(options.gasLimit ?? 21000),
    } as any,
  };
};

const transaction = (web3: any, chainId: string) =>
  new Transaction(
    {
      from: FROM,
      to: TO,
      value: '0x1',
      chainId: chainId as `0x${string}`,
    } as any,
    web3,
  );

describe('L1 data fees', () => {
  it('Scroll: asks its own oracle, with room for the signature', async () => {
    const { web3, contract, getL1Fee } = fakeWeb3({
      baseFee: 100_000,
      rewards: [100, 100, 100, 100],
      oracle: SCROLL_ORACLE,
      l1Fee: 260_000_000_000,
    });
    const costs = await transaction(web3, scroll.chainID).prepareTiers();
    expect(contract).toHaveBeenCalledWith(SCROLL_ORACLE);
    expect(contract).not.toHaveBeenCalledWith(OP_ORACLE);
    const asked = getL1Fee.mock.calls[0] as unknown as [string];
    const padded = asked[0].length;
    // The unsigned tx plus 67 bytes.
    expect(asked[0].endsWith('ff'.repeat(67))).toBe(true);
    expect(padded).toBeGreaterThan(134);
    // Economy: (base + tip) * gas, plus the L1 fee, which is most of it.
    const economy = costs.tiers[GasPriceTypes.ECONOMY].fee;
    expect(economy.toString()).toBe(
      toBN(100_100).muln(21000).add(toBN(260_000_000_000)).toString(),
    );
  });

  it('an OP-stack chain still asks the OP oracle, without padding', async () => {
    const { web3, contract, getL1Fee } = fakeWeb3({
      baseFee: 100_000,
      rewards: [100, 100, 100, 100],
      oracle: OP_ORACLE,
      l1Fee: 5,
    });
    await transaction(web3, base.chainID).prepareTiers();
    expect(contract).toHaveBeenCalledWith(OP_ORACLE);
    const asked = getL1Fee.mock.calls[0] as unknown as [string];
    expect(asked[0].endsWith('ff'.repeat(67))).toBe(false);
  });

  it('opBNB: a zero base fee goes the legacy way and still pays L1', async () => {
    const { web3 } = fakeWeb3({
      gasPrice: GWEI,
      oracle: OP_ORACLE,
      l1Fee: 7_000,
    });
    const costs = await transaction(web3, opBNB.chainID).prepareTiers();
    expect(costs.tiers[GasPriceTypes.ECONOMY].fee.toString()).toBe(
      toBN(GWEI).muln(21000).addn(7_000).toString(),
    );
  });

  it('a legacy chain without an oracle has no L1 part', async () => {
    const { web3 } = fakeWeb3({ gasPrice: GWEI });
    const costs = await transaction(web3, '0x38').prepareTiers();
    expect(costs.tiers[GasPriceTypes.ECONOMY].fee.toString()).toBe(
      toBN(GWEI).muln(21000).toString(),
    );
  });

  it('a failed oracle call fails the estimate on Scroll', async () => {
    const { web3, getL1Fee } = fakeWeb3({
      baseFee: 100_000,
      rewards: [100, 100, 100, 100],
      oracle: SCROLL_ORACLE,
    });
    getL1Fee.mockImplementation(() => ({
      call: () => Promise.reject(new Error('oracle down')),
    }));
    await expect(
      transaction(web3, scroll.chainID).prepareTiers(),
    ).rejects.toThrow('oracle down');
  });

  it('the gas price that is signed leaves out the L1 fee', async () => {
    const onScroll = fakeWeb3({
      baseFee: 100_000,
      rewards: [100, 100, 100, 100],
      oracle: SCROLL_ORACLE,
      l1Fee: 260_000_000_000,
    });
    const scrollTiers = await transaction(
      onScroll.web3,
      scroll.chainID,
    ).prepareTiers();
    expect(scrollTiers.tiers[GasPriceTypes.ECONOMY].transaction).toMatchObject({
      maxFeePerGas: 100_100n,
    });
    const onOpBnb = fakeWeb3({
      gasPrice: GWEI,
      oracle: OP_ORACLE,
      l1Fee: 21_000,
    });
    const legacy = await transaction(
      onOpBnb.web3,
      opBNB.chainID,
    ).prepareTiers();
    expect(legacy.tiers[GasPriceTypes.ECONOMY].transaction).toMatchObject({
      gasPrice: BigInt(GWEI),
    });
  });

  it('sending everything leaves exactly each tier’s fee', async () => {
    const { web3 } = fakeWeb3({
      baseFee: 100_000,
      rewards: [100, 200, 300, 400],
      oracle: OP_ORACLE,
      l1Fee: 5_000_000,
    });
    const asked: any[] = [];
    web3.estimateGas = async (tx: any) => {
      asked.push(BigInt(tx.value));
      return 21000;
    };
    const balance = 10n ** 15n;
    const { tiers } = await transaction(web3, base.chainID).prepareTiers(
      balance,
    );
    for (const { transaction: tx, fee } of Object.values(tiers))
      expect(tx.value).toBe(balance - fee);
    // some nodes refuse to estimate a send that leaves nothing for the fee
    for (const value of asked)
      expect(value).toBeLessThanOrEqual(
        balance - tiers[GasPriceTypes.FASTEST].fee,
      );
    const poor = await transaction(web3, base.chainID).prepareTiers(1000n);
    expect(poor.tiers[GasPriceTypes.ECONOMY].transaction.value).toBe(0n);
  });
});

const history = (tips: number[][]): FormattedFeeHistory =>
  ({
    blocks: tips.map(t => ({
      number: 1,
      baseFeePerGas: toBN(1),
      gasUsedRatio: 0.5,
      priorityFeePerGas: t.map(x => toBN(x)),
    })),
    highestBaseFee: toBN(1),
    pendingBlock: {},
  }) as any;

describe('Tips where blocks show none', () => {
  it('quiet OP stack: the node suggestion, not 1 gwei', () => {
    // Mode, live: base 0.00000025 gwei, gas price 0.001 gwei.
    expect(getNoRewardTip('1000000', '252').toString()).toBe('999748');
  });

  it('Arbitrum and zkSync: room for the base fee, not 20x it', () => {
    // Arbitrum, live: base 0.02 gwei, gas price 0.02001 gwei.
    expect(getNoRewardTip('20010000', '20000000').toString()).toBe('80000000');
    // zkSync, live: gas price equals base.
    expect(getNoRewardTip('45250000', '45250000').toString()).toBe('181000000');
  });

  it('high base fee: never over the old 1 gwei unless the node asks', () => {
    // Conflux and Gravity.
    expect(getNoRewardTip('20000000000', '20000000000').toString()).toBe(
      String(GWEI),
    );
    expect(getNoRewardTip('30000000000', '20000000000').toString()).toBe(
      '10000000000',
    );
  });

  it('a gas price below the base fee counts as no suggestion', () => {
    expect(getNoRewardTip('1000', '2000').toString()).toBe('8000');
  });

  it('applies only to tiers without rewards', () => {
    const paying = history([[5, 6, 7, 8]]);
    expect(needsNoRewardTip(paying)).toBe(false);
    expect(
      getPriorityFeeBasedOnType(paying, GasPriceTypes.REGULAR).toString(),
    ).toBe('6');

    const none = { ...history([[0, 0, 0, 0]]), noRewardTip: toBN(99) };
    expect(needsNoRewardTip(none)).toBe(true);
    expect(
      getPriorityFeeBasedOnType(none, GasPriceTypes.FASTEST).toString(),
    ).toBe('99');

    // Economy takes the lowest percentile that pays, so it stays the cheapest.
    const partly = { ...history([[0, 6, 7, 8]]), noRewardTip: toBN(99) };
    expect(needsNoRewardTip(partly)).toBe(false);
    expect(
      getPriorityFeeBasedOnType(partly, GasPriceTypes.ECONOMY).toString(),
    ).toBe('6');
    expect(
      getPriorityFeeBasedOnType(partly, GasPriceTypes.REGULAR).toString(),
    ).toBe('6');
  });

  it('empty blocks need it too; a missing value is still 1 gwei', () => {
    const empty = history([]);
    expect(needsNoRewardTip(empty)).toBe(true);
    expect(
      getPriorityFeeBasedOnType(empty, GasPriceTypes.ECONOMY).toString(),
    ).toBe(String(GWEI));
  });

  it('a fee-market send uses it, end to end', async () => {
    const { web3 } = fakeWeb3({
      baseFee: 45_250_000,
      gasPrice: 45_250_000,
      gasLimit: 177_052,
    });
    const costs = await transaction(web3, zksync.chainID).prepareTiers();
    // zkSync real fee: about 104,000 gas at 0.04525 gwei, so a maximum.
    expect(costs.tiers[GasPriceTypes.ECONOMY].fee.toString()).toBe(
      toBN(45_250_000 + 181_000_000)
        .muln(177_052)
        .toString(),
    );
  });

  it('a failed gas price lookup keeps the old fallback', async () => {
    const { web3 } = fakeWeb3({ baseFee: 45_250_000, gasLimit: 21000 });
    web3.getGasPrice = () => Promise.reject(new Error('down'));
    const costs = await transaction(web3, zksync.chainID).prepareTiers();
    expect(costs.tiers[GasPriceTypes.ECONOMY].fee.toString()).toBe(
      toBN(45_250_000 + GWEI)
        .muln(21000)
        .toString(),
    );
  });
});

describe('Named chains', () => {
  it('Blast uses a node that answers', () => {
    expect(blast.node).toBe('https://rpc.blast.io');
  });
});
