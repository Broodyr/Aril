import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  accountsOf,
  hold,
  openSend,
  pause,
  sendCalmly,
  settle,
  signed,
  world,
} from './harness';
import { chains } from './chains';
import { fillWallet } from './ordinary-sends';
import { HaskoinAPI } from '@/providers/bitcoin/libs/api';

// A change of the account, the token or the recipient while the answers for the
// old one, or the new one, are still on their way.

beforeEach(fillWallet);

const nothingSigned = () => expect(signed).toEqual([]);

describe.each(Object.entries(chains))('%s', (_name, chain) => {
  const { network, account, to, other, token } = chain;

  it('Max, another account, Send: nothing is signed before its balance is in', async () => {
    const page = await openSend(network);
    await settle();
    await page.setTo(to);
    await page.max();
    await settle();
    expect(page.isOn(), page.text()).toBe(true);
    const balances = hold(chain.balances);
    await page.pickFrom(`${account} 2`);
    expect(page.isOn()).toBe(false);
    await page.pressSend();
    await settle();
    expect(page.isOn()).toBe(false);
    await page.pressSend();
    expect(page.isConfirming()).toBe(false);
    balances.release();
    await settle();
    // Max was the other account's everything
    expect(page.isOn(), page.text()).toBe(false);
    expect(page.amount()).toBe('');
    nothingSigned();

    await page.max();
    await sendCalmly(page);
    const [second] = (await accountsOf(network)).slice(1);
    const { from } = chain.read(chain.sent()[0]);
    if (from)
      expect(network.displayAddress(from)).toBe(
        network.displayAddress(second.address),
      );
  });

  it('a typed amount stays, and is sent from the new account', async () => {
    const page = await openSend(network);
    await settle();
    await page.setTo(to);
    await page.setAmount('0.002');
    await settle();
    await page.pickFrom(`${account} 2`);
    await settle();
    expect(page.amount()).toBe('0.002');
    const shown = await sendCalmly(page);
    expect(shown).toContain(`${account} 2`);
  });

  it('what comes late for the first account is dropped', async () => {
    const page = await openSend(network);
    await settle();
    await page.setTo(to);
    await page.setAmount('0.002');
    const late = hold(chain.terms);
    await pause(60);
    await page.pickFrom(`${account} 2`);
    await settle();
    const forFirst = late.held.length;
    late.release();
    await settle();
    expect(forFirst).toBeGreaterThan(0);
    await sendCalmly(page);
    const second = (await accountsOf(network))[1];
    expect(signed.length).toBeGreaterThan(0);
    for (const { address } of signed) expect(address).toBe(second.address);
    expect(chain.sent()).toHaveLength(1);
  });

  it.skipIf(!token)('another token clears Max and the amount', async () => {
    const page = await openSend(network);
    await settle();
    await page.setTo(to);
    await page.max();
    await settle();
    expect(page.isOn(), page.text()).toBe(true);
    const terms = hold(chain.terms);
    await page.pickToken(token!);
    await page.pressSend();
    await settle();
    expect(page.isConfirming()).toBe(false);
    terms.release();
    await settle();
    expect(page.amount()).toBe('');
    expect(page.isOn()).toBe(false);
    nothingSigned();
  });

  it('Send waits for the terms of what is on screen', async () => {
    const page = await openSend(network);
    await settle();
    await page.setTo(to);
    await page.setAmount(chain === chains.btc ? '0.001' : '0.6');
    await settle();
    expect(page.isOn(), page.text()).toBe(true);
    if (chain === chains.btc) return; // needs nothing more from the network
    const terms = hold(chain.terms);
    await page.setTo(other);
    await page.pressSend();
    await settle();
    expect(page.isConfirming()).toBe(false);
    terms.release();
    await settle();
    await sendCalmly(page);
    expect(chain.read(chain.sent()[0]).to.toLowerCase()).toBe(
      other.toLowerCase(),
    );
  });
});

describe.each([
  ['evm', chains.evm],
  ['dot', chains.dot],
  ['sol', chains.sol],
])('a name on %s', (_name, chain) => {
  const { network, to, other } = chain;

  it('does not replace a recipient that was entered after it', async () => {
    let answer = (_address: string) => {};
    world.names['alice.eth'] = new Promise(resolve => (answer = resolve));
    const page = await openSend(network);
    await settle();
    await page.setTo('alice.eth');
    await vi.waitFor(() => expect(world.asked).toContain('name'), 3000);
    await page.setTo(other);
    answer(to);
    await settle();
    await page.setAmount('0.6');
    await sendCalmly(page);
    expect(chain.read(chain.sent()[0]).to.toLowerCase()).toBe(
      other.toLowerCase(),
    );
  });

  it('is looked up once, for what was typed last', async () => {
    const page = await openSend(network);
    await settle();
    const looked: string[] = [];
    world.before = (what, params) => {
      if (what === 'name') looked.push(params);
      return undefined;
    };
    for (const text of ['al', 'alice', 'alice.e', 'alice.et', 'alice.eth'])
      await page.setTo(text);
    await pause(150);
    await page.setTo(other);
    await pause(150);
    expect([...new Set(looked)]).toEqual(['alice.eth']);
  });

  it('is shown with its address, also to confirm', async () => {
    world.names['alice.eth'] = to;
    const page = await openSend(network);
    await settle();
    await page.setTo('alice.eth');
    await page.setAmount('0.6');
    await vi.waitFor(() => expect(page.text()).toContain('alice.eth →'), 3000);
    expect(page.text().split('alice.eth →')[1]).toContain(
      network.displayAddress(to),
    );
    const shown = await sendCalmly(page);
    expect(shown).toContain('alice.eth');
    expect(shown).toContain(network.displayAddress(to));
  });
});

it('a token send pressed quickly is not signed with a plain send’s fee', async () => {
  const { network, to } = chains.evm;
  const page = await openSend(network);
  await settle();
  const estimate = hold(
    (what, [tx]) => what === 'evm eth_estimateGas' && tx.data !== '0x',
  );
  await page.pickToken('USDC');
  await page.setTo(to);
  await page.setAmount('5');
  await page.pressSend();
  await settle();
  await page.pressSend();
  if (page.isConfirming()) {
    // as someone in a hurry would
    estimate.release();
    await page.pressConfirm();
    await settle();
  }
  const { readEvm } = await import('./nodes');
  for (const raw of world.evm.sent)
    expect(readEvm(raw).price).toBeGreaterThanOrEqual(world.evm.baseFee);
  expect(page.isConfirming()).toBe(false);
  estimate.release();
  await settle();
  await sendCalmly(page);
  expect(readEvm(world.evm.sent[0]).price).toBeGreaterThanOrEqual(
    world.evm.baseFee,
  );
});

it.each([
  ['stays if the account has one address', true],
  ['becomes a fresh address of the account', false],
])(
  'moving exposed coins: a recipient entered before they are in %s',
  async (_what, isSingle) => {
    const { network, to } = chains.btc;
    const [{ address }] = await accountsOf(network);
    if (isSingle)
      vi.spyOn(HaskoinAPI.prototype, 'getChangeAddress').mockResolvedValue({
        address: network.displayAddress(address),
      });
    const coins = hold(chains.btc.terms);
    const page = await openSend(network, { query: { move: 'exposed' } });
    await page.setTo(to);
    await vi.waitFor(() => expect(coins.held.length).toBeGreaterThan(0));
    coins.release();
    await settle();
    expect((await page.recipient()) === to).toBe(isSingle);
  },
);
