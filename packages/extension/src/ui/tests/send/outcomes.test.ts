import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityStatus } from '@/types/activity';
import {
  accountsOf,
  activitiesOf,
  hold,
  openSend,
  pause,
  sendCalmly,
  settle,
  signed,
  substrate,
  world,
  type Page,
} from './harness';
import { answerBroadcast, chains, type TestChain } from './chains';
import { RpcFailure } from '@/providers/polkadot/tests/fake-node';
import { fillWallet } from './ordinary-sends';

// What the wallet makes of each answer to a broadcast.

beforeEach(fillWallet);

const AGAIN = 'Send the same again';

describe.each(Object.entries(chains))('%s', (_name, chain) => {
  const { network, to } = chain;
  const activities = async () =>
    activitiesOf(network, (await accountsOf(network))[0].address);
  const send = async () => {
    const page = await openSend(network);
    await settle();
    await page.setTo(to);
    await page.setAmount('0.0021');
    await sendCalmly(page);
    return page;
  };
  /** what the server says or doesn't say, instead of an answer */
  const instead = (answer: () => unknown) => {
    const old = world.before;
    world.before = async (what, params) => {
      if (!chain.broadcast.test(what)) return old?.(what, params);
      chain.sent().push(sentWith(params));
      return answer();
    };
    return () => (world.before = old);
  };
  const sentWith = (params: any) =>
    typeof params === 'string' ? params : params[0];

  beforeEach(async () => {
    const { default: ActivityState } = await import('@/libs/activity-state');
    await new ActivityState().deleteAllActivities({
      address: network.displayAddress((await accountsOf(network))[0].address),
      network: network.name as any,
    });
  });

  it('is saved as pending before it leaves', async () => {
    const broadcast = hold(chain.broadcast);
    const page = await send();
    expect(broadcast.held.length).toBeGreaterThan(0);
    const [saved] = await activities();
    expect(saved).toMatchObject({ status: ActivityStatus.pending });
    expect(saved.transactionHash).toBeTruthy();
    broadcast.release();
    await settle();
    const all = await activities();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({
      status: ActivityStatus.pending,
      transactionHash: saved.transactionHash,
    });
    expect(page.text()).not.toContain(AGAIN);
  });

  it('is failed when the node refuses it, and says why', async () => {
    const { answer, says } = chain.refuse();
    answerBroadcast(chain, answer);
    const page = await send();
    expect(page.text()).toContain(says);
    expect(page.text()).not.toContain(AGAIN);
    const all = await activities();
    expect(all).toHaveLength(1);
    expect(all[0].status).toBe(ActivityStatus.failed);
  });

  it.each(Object.entries(chain.known))(
    'is sent when the node says "%s"',
    async (_says, answer) => {
      answerBroadcast(chain, answer);
      const page = await send();
      expect(page.text()).not.toContain(AGAIN);
      expect((await activities()).map(a => a.status)).toEqual([
        ActivityStatus.pending,
      ]);
    },
  );

  it.each([
    [
      'the connection breaks',
      () => {
        throw new TypeError('NetworkError when attempting to fetch resource.');
      },
    ],
    [
      'the server has an outage',
      () => {
        if (chain === chains.dot || chain === chains.evm)
          throw new Error('disconnected: 1006: Abnormal Closure');
        return new Response('<html>Service Unavailable</html>', {
          status: 503,
        });
      },
    ],
  ])('is unknown when %s', async (_what, answer) => {
    const restore = instead(answer);
    const page = await send();
    expect(page.text()).toContain(AGAIN);
    expect(page.text()).not.toContain('Confirm and send');
    expect((await activities()).map(a => a.status)).toEqual([
      ActivityStatus.pending,
    ]);
    const signatures = signed.length;
    const [first] = chain.sent();

    restore();
    await page.pressConfirm();
    await settle();
    expect(chain.sent().length).toBeGreaterThan(1);
    for (const raw of chain.sent()) expect(raw).toBe(first);
    expect(signed).toHaveLength(signatures);
    expect(page.text()).not.toContain(AGAIN);
    const all = await activities();
    expect(all.map(a => a.status)).toEqual([ActivityStatus.pending]);
  });

  it('is unknown when the node never answers', async () => {
    const page = await openSend(network);
    await settle();
    await page.setTo(to);
    await page.setAmount('0.0021');
    await settle();
    await page.pressSend();
    await vi.waitFor(() => expect(page.isConfirming()).toBe(true));
    await settle();
    const broadcast = hold(chain.broadcast);
    await page.pressConfirm();
    await vi.waitFor(() => expect(page.text()).toContain(AGAIN), 5000);
    const signatures = signed.length;
    expect((await activities()).map(a => a.status)).toEqual([
      ActivityStatus.pending,
    ]);
    // an answer after all
    broadcast.release();
    await settle();
    expect(page.text()).not.toContain(AGAIN);
    // Ethereum and Bitcoin have a second server, which is asked when the first
    // stays silent: both get the same transaction, signed once
    expect(new Set(chain.sent()).size).toBe(1);
    expect(signed).toHaveLength(signatures);
  });

  it('is sent again although the first try is still unanswered', async () => {
    const page = await openSend(network);
    await settle();
    await page.setTo(to);
    await page.setAmount('0.0021');
    await settle();
    await page.pressSend();
    await vi.waitFor(() => expect(page.isConfirming()).toBe(true));
    await settle();
    const silence = hold(chain.broadcast);
    await page.pressConfirm();
    await vi.waitFor(() => expect(page.text()).toContain(AGAIN), 5000);
    const signatures = signed.length;
    const tries = silence.held.length;
    await page.pressConfirm();
    await vi.waitFor(() => expect(silence.held.length).toBeGreaterThan(tries));
    silence.let(tries);
    await vi.waitFor(() => expect(chain.sent()).toHaveLength(1));
    await vi.waitFor(() => expect(page.text()).toContain('Assets'), 8000);
    expect(signed).toHaveLength(signatures);
  });

  it('a second press signs nothing', async () => {
    const page = await openSend(network);
    await settle();
    await page.setTo(to);
    await page.setAmount('0.0021');
    await settle();
    await page.pressSend();
    await vi.waitFor(() => expect(page.isConfirming()).toBe(true));
    await settle();
    page.pressConfirm();
    page.pressConfirm();
    await pause(50);
    await settle();
    expect(chain.sent()).toHaveLength(1);
  });
});

describe('an answer that got lost', () => {
  const lose = () => {
    throw new TypeError('NetworkError when attempting to fetch resource.');
  };
  const expectUnknown = async (page: Page, { network }: TestChain) => {
    expect(page.text()).toContain(AGAIN);
    expect(page.text()).not.toContain('Not sent');
    const [{ address }] = await accountsOf(network);
    const [last] = await activitiesOf(network, address);
    expect(last.status).toBe(ActivityStatus.pending);
  };

  it.each([
    ['cannot pay the fee', 'Inability to pay some fees'],
    ['is too old', 'Transaction has an ancient birth block'],
  ])(
    'Polkadot: Max emptied the account, and sent again it %s',
    async (_what, reason) => {
      const { network, to } = chains.dot;
      const [{ address }] = await accountsOf(network);
      Object.assign(substrate.accounts[address], { nonce: 7 });
      const page = await openSend(network);
      await settle();
      await page.setTo(to);
      await page.max();
      substrate.submit = () => {
        delete substrate.accounts[address];
        return lose();
      };
      await sendCalmly(page);
      await expectUnknown(page, chains.dot);
      substrate.submit = () => {
        throw new RpcFailure(1010, `Invalid Transaction: ${reason}`);
      };
      await page.pressConfirm();
      await settle();
      await expectUnknown(page, chains.dot);
    },
  );

  it('Bitcoin: the second server has rules of its own', async () => {
    const { network, to } = chains.btc;
    const page = await openSend(network);
    await settle();
    await page.setTo(to);
    await page.setAmount('0.0021');
    world.bitcoin.submit = lose;
    world.bitcoin.submitFallback = () =>
      new Response('mempool min fee not met', { status: 400 });
    await sendCalmly(page);
    await expectUnknown(page, chains.btc);
  });
});

it('a Bitcoin send makes the wallet look at its coins again', async () => {
  const { network, to } = chains.btc;
  const page = await openSend(network);
  await settle();
  await page.setTo(to);
  await page.max();
  await sendCalmly(page);
  const asked = world.asked.length;
  const [account] = await accountsOf(network);
  await (await network.api()).getBalance(account.address);
  expect(world.asked.slice(asked)).toContain('btc balances');
});
