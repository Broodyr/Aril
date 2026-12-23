import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fromBase, toBase } from '@enkryptcom/utils';
import {
  accountsOf,
  openSend,
  pause,
  settle,
  signed,
  substrate,
  world,
} from './harness';
import { chains, TestChain } from './chains';
import { NATIVE, readBitcoin, readEvm, USDC } from './nodes';
import { fillWallet } from './ordinary-sends';

// Someone in a hurry: changes the account, the recipient, the token and the
// amount in any order, and presses Send whenever it can be pressed, while the
// answers come in any order. Whatever is signed has to be what was entered.

/** The same numbers for the same seed. */
const dice = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};

/** What was entered last. */
interface Entered {
  from: number;
  to: string;
  token?: string;
  /** undefined: Max */
  amount?: string;
}

const names = Object.keys(chains) as (keyof typeof chains)[];
const SEEDS = Array.from(
  { length: Number(process.env.HURRIED ?? 6) },
  (_, i) => i + 1,
);

beforeEach(fillWallet);

const balanceOf = (chain: TestChain, address: string, token?: string) => {
  if (chain === chains.evm)
    return world.evm.balances[address.toLowerCase()][token ? USDC : NATIVE];
  if (chain === chains.dot) {
    const { free, assets } = substrate.accounts[address];
    return token ? assets!['1337'] : free;
  }
  if (chain === chains.sol) {
    const shown = chain.network.displayAddress(address);
    return token
      ? world.solana.tokens[shown]
      : BigInt(world.solana.accounts[shown]);
  }
  return 0n;
};

const check = async (chain: TestChain, entered: Entered, shown: string) => {
  const { network } = chain;
  const account = (await accountsOf(network))[entered.from];
  const [raw] = chain.sent();
  const sent = chain.read(raw);
  const decimals = entered.token ? 6 : network.decimals;
  for (const { address } of signed) expect(address).toBe(account.address);
  if (sent.from)
    expect(network.displayAddress(sent.from)).toBe(
      network.displayAddress(account.address),
    );
  expect(network.displayAddress(sent.to)).toBe(
    network.displayAddress(entered.to),
  );
  expect(!!sent.token).toBe(!!entered.token);
  expect(shown).toContain(network.displayAddress(entered.to));
  expect(shown).toContain(account.name);
  if (sent.amount !== undefined)
    expect(shown).toContain(
      `Amount${fromBase(sent.amount.toString(), decimals)} `,
    );

  if (entered.amount !== undefined) {
    expect(sent.amount).toBe(BigInt(toBase(entered.amount, decimals)));
  } else if (chain === chains.btc) {
    // everything: every coin of the account, and nothing comes back
    const { inputs, outputs } = readBitcoin(raw);
    expect(inputs).toHaveLength(entered.from ? 2 : 5);
    expect(outputs).toHaveLength(1);
  } else if (chain === chains.dot && !entered.token) {
    expect(sent.amount).toBeUndefined();
  } else {
    const balance = balanceOf(chain, account.address, entered.token);
    if (entered.token) expect(sent.amount).toBe(balance);
    else {
      const fee =
        chain === chains.evm
          ? readEvm(raw).gasLimit * readEvm(raw).price
          : 5000n;
      expect(sent.amount).toBe(balance - fee);
    }
  }
  if (chain === chains.evm) {
    const tx = readEvm(raw);
    expect(tx.price).toBeGreaterThanOrEqual(world.evm.baseFee);
    expect(Number(tx.gasLimit)).toBe(entered.token ? 52_123 : 21_000);
  }
};

describe.each(names)('%s', name => {
  const chain = chains[name];
  const { network, account, token } = chain;

  it.each(SEEDS)('a hurried send, no. %i', async seed => {
    const roll = dice(seed * 7919 + names.indexOf(name));
    const pick = <T>(list: T[]): T => list[Math.floor(roll() * list.length)];
    if (chain !== chains.btc) world.names['alice.eth'] = chain.to;
    world.before = async what => {
      if (what !== 'keyring') await pause(roll() * 60);
      return undefined;
    };
    const page = await openSend(network);
    await vi.waitFor(
      () => expect(page.all('.send-token-select').length).toBe(1),
      5000,
    );
    const entered: Entered = { from: 0, to: '', amount: '' };
    let isMax = false;
    const setAmount = async () => {
      if (roll() < 0.45) {
        await page.max();
        isMax = true;
        delete entered.amount;
        return;
      }
      entered.amount = pick(['0.0011', '0.0025', '0.6', '0.013']);
      isMax = false;
      await page.setAmount(entered.amount);
    };
    const setTo = async () => {
      const to = pick([chain.to, chain.other, 'alice.eth']);
      if (to === 'alice.eth' && chain === chains.btc) return;
      entered.to = to === 'alice.eth' ? chain.to : to;
      await page.setTo(to);
    };
    const steps = [
      setTo,
      setTo,
      setAmount,
      setAmount,
      async () => {
        const from = pick([0, 1]);
        if (from === entered.from) return;
        await page.pickFrom(`${account} ${from + 1}`);
        entered.from = from;
        // the rules: Max goes, and so does an amount of another token
        if (isMax || entered.token) entered.amount = '';
        isMax = false;
        delete entered.token;
      },
      async () => {
        // the list is only there once the balances are
        if (!token || !page.all('.send-input-amount').length) return;
        const next = pick([token, undefined]);
        if (!!next === !!entered.token) return;
        const coin = {
          evm: 'Ethereum',
          dot: 'Polkadot',
          sol: 'Solana',
          btc: '',
        };
        await page.pickToken(next ?? coin[name]).catch(() => {});
        // a click on a list that is just closing picks nothing
        const shown = page.all('.send-token-select h5')[0]?.textContent;
        if (/USD/.test(shown ?? '') === !!entered.token) return;
        entered.token = next;
        entered.amount = '';
        isMax = false;
      },
    ];
    for (let i = 0; i < 40 && !page.isConfirming(); i++) {
      if (page.all('.send-input-amount').length) await pick(steps)();
      else await pause(20);
      if (roll() < 0.4) await pause(roll() * 90);
      // also when it looks off: then it must do nothing
      if (roll() < 0.7) await page.pressSend();
    }
    // no luck so far: with patience it has to work
    if (!page.isConfirming()) {
      world.before = undefined;
      await settle();
      await page.setTo((entered.to = chain.to));
      await page.setAmount((entered.amount = entered.token ? '0.6' : '0.013'));
      await settle();
      expect(page.isOn(), page.text()).toBe(true);
      await page.pressSend();
    }
    await vi.waitFor(() => expect(page.isConfirming()).toBe(true), 5000);
    await settle(150);
    const shown = page.confirmText()!;
    await page.pressConfirm();
    await settle(150);
    expect(chain.sent()).toHaveLength(1);
    await check(chain, entered, shown);
  });
});
