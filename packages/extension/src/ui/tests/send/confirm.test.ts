import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { portfolioCache } from '@/libs/portfolio';
import { FRESH_FOR } from '@/providers/ethereum/libs/transaction/prepared';
import {
  accountsOf,
  openSend,
  pause,
  settle,
  signed,
  substrate,
  world,
} from './harness';
import { answerBroadcast, chains, TestChain } from './chains';
import { NATIVE, readEvm } from './nodes';
import { fillWallet } from './ordinary-sends';

// Between the confirm screen and the signature.

beforeEach(fillWallet);
afterEach(() => vi.restoreAllMocks());

/** Up to the confirm screen; without an amount, Max. */
const toConfirm = async (chain: TestChain, amount?: string) => {
  const page = await openSend(chain.network);
  await settle();
  await page.setTo(chain.to);
  if (amount) await page.setAmount(amount);
  else await page.max();
  await settle();
  await page.pressSend();
  await vi.waitFor(() => expect(page.isConfirming()).toBe(true));
  await settle();
  return page;
};
const later = (ms: number) => {
  const now = Date.now;
  vi.spyOn(Date, 'now').mockImplementation(() => now() + ms);
};

describe('Ethereum, looked at a while later', () => {
  const { evm } = chains;

  it('signs what is shown if it still goes through', async () => {
    const page = await toConfirm(evm, '0.5');
    world.evm.baseFee = (world.evm.baseFee * 11n) / 10n;
    later(FRESH_FOR + 1000);
    await page.pressConfirm();
    await settle();
    // still the price of before, which covers the new base fee
    expect(readEvm(world.evm.sent[0]).price).toBe(25_200_000_000n);
  });

  it('shows a new fee first if the network has moved on', async () => {
    const page = await toConfirm(evm, '0.5');
    const before = page.confirmText();
    world.evm.baseFee *= 2n;
    later(FRESH_FOR + 1000);
    await page.pressConfirm();
    // the second half of a double click
    await page.pressConfirm();
    await settle();
    expect(signed).toEqual([]);
    expect(page.confirmText()).toContain('the fee is a new one');
    expect(page.confirmText()).not.toBe(before);
    await pause(1050);
    vi.restoreAllMocks();
    await page.pressConfirm();
    await settle();
    const tx = readEvm(world.evm.sent[0]);
    expect(tx.price).toBeGreaterThanOrEqual(world.evm.baseFee);
    expect(tx.value).toBe(5n * 10n ** 17n);
  });

  it('Max follows the new fee, and shows the new amount', async () => {
    const page = await toConfirm(evm);
    world.evm.baseFee *= 2n;
    later(FRESH_FOR + 1000);
    await page.pressConfirm();
    await settle();
    expect(signed).toEqual([]);
    expect(page.confirmText()).toContain('the amount are new ones');
    const shown = page.confirmText()!;
    await pause(1050);
    vi.restoreAllMocks();
    await page.pressConfirm();
    await settle();
    const tx = readEvm(world.evm.sent[0]);
    const [balance] = Object.values(world.evm.balances).map(b => b[NATIVE]);
    expect(tx.value).toBe(balance - tx.gasLimit * tx.price);
    const { fromBase } = await import('@enkryptcom/utils');
    expect(shown).toContain(`Amount${fromBase(tx.value.toString(), 18)} ETH`);
  });

  it('a used nonce means another look, not a doomed transaction', async () => {
    const page = await toConfirm(evm, '0.5');
    world.evm.nonce++;
    later(FRESH_FOR + 1000);
    await page.pressConfirm();
    await settle();
    expect(signed).toEqual([]);
    await pause(1050);
    vi.restoreAllMocks();
    await page.pressConfirm();
    await settle();
    expect(readEvm(world.evm.sent[0]).nonce).toBe(world.evm.nonce);
  });
});

it('Polkadot’s "everything" is what the signing account holds now', async () => {
  const page = await openSend(chains.dot.network);
  await settle();
  await page.setTo(chains.dot.to);
  await page.max();
  await settle();
  const [first] = await accountsOf(chains.dot.network);
  // it arrived after the form was filled in
  substrate.accounts[first.address].free += 50_000_000_000n;
  await page.pressSend();
  await vi.waitFor(() => expect(page.isConfirming()).toBe(true));
  await settle();
  expect(page.confirmText()).toContain('Everything, about14.8605432101 DOT');
});

describe.each(Object.entries(chains))('%s', (_name, chain) => {
  it('refuses to show a transaction other than the one asked for', async () => {
    const page = await toConfirm(
      chain,
      '0.6'.replace('0.6', chain === chains.btc ? '0.001' : '0.6'),
    );
    const params = JSON.parse(
      Buffer.from(page.route().query.txData as string, 'base64').toString(),
    );
    params.toAddress = chain.other;
    await page.router.push({
      name: 'verify-transaction',
      query: {
        id: chain.network.name,
        txData: Buffer.from(JSON.stringify(params)).toString('base64'),
        again: '1',
      },
    });
    // the same view stays, so it has to be opened anew
    await page.router.push('/');
    await pause(20);
    page.router.back();
    await settle();
    expect(page.confirmText()).toMatch(/isn't the (transaction|send)/);
    await page.pressConfirm();
    await settle();
    expect(signed).toEqual([]);
  });

  it('after a send, what the portfolio kept of the account goes', async () => {
    const forget = vi.spyOn(portfolioCache, 'forget');
    const page = await toConfirm(chain, chain === chains.btc ? '0.001' : '0.6');
    await page.pressConfirm();
    await settle();
    const [{ address }] = await accountsOf(chain.network);
    expect(forget).toHaveBeenCalledWith(chain.network.name, address);
  });

  it('can be confirmed again after a clear refusal', async () => {
    const { answer } = chain.refuse();
    answerBroadcast(chain, answer);
    const page = await toConfirm(chain, chain === chains.btc ? '0.001' : '0.6');
    await page.pressConfirm();
    await settle();
    expect(page.text()).toContain('Not sent.');
    expect(page.text()).toContain('Confirm and send');
  });
});
