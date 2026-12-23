import { beforeEach, describe, expect, it, vi } from 'vitest';
// goes first: web3.js keeps the `fetch` it finds
import {
  accountsOf,
  activitiesOf,
  hold,
  mount,
  openSend,
  sendCalmly,
  settle,
  signed,
  world,
} from './harness';
import { ref } from 'vue';
import bs58 from 'bs58';
import { keccak256 } from 'web3-utils';
import { PublicKey, SystemProgram, Transaction } from '@solana/web3.js';
import { EnkryptAccount } from '@enkryptcom/types';
import { bufferToHex, hexToBuffer } from '@enkryptcom/utils';
import { Activity, ActivityStatus } from '@/types/activity';
import ActivityState, { isOvertaken } from '@/libs/activity-state';
import type { InternalOnMessageResponse } from '@/types/messenger';
import { chains, type TestChain } from './chains';
import { fillWallet } from './ordinary-sends';
import { NodeError, readBitcoin, signatureOf } from './nodes';

// What isn't the wallet's own send: a site's transaction, Speed up and Cancel.
// The rules are those of `outcomes.test.ts`.

const { popup } = vi.hoisted(() => ({
  popup: { params: [] as unknown[], answers: [] as any[], ifClosed: [] as any },
}));
vi.mock('@/libs/window-promise', () => ({
  WindowPromiseHandler: async () => ({
    Request: ref({ params: popup.params }),
    Resolve: ref((a: InternalOnMessageResponse) => popup.answers.push(a)),
    IfClosed: (a: InternalOnMessageResponse) => popup.ifClosed.push(a),
    options: { origin: 'https://dapp.example', site: 'dapp.example' },
  }),
}));

import EthereumPopup from '@/providers/ethereum/ui/eth-verify-transaction.vue';
import SolanaPopup from '@/providers/solana/ui/sol-verify-transaction.vue';
import ReplaceEthereum from '@/providers/ethereum/ui/replace-transaction.vue';
import SpeedUpBitcoin from '@/providers/bitcoin/ui/speed-up-transaction.vue';
import sendRaw from '@/providers/ethereum/methods/eth_sendRawTransaction';
import { FORWARD } from '@/libs/dapp-gate';

const AGAIN = 'Send the same again';
const lose = () => {
  throw new TypeError('NetworkError when attempting to fetch resource.');
};

/** The servers take a broadcast, and their answer gets lost. */
const loseAnswers = (chain: TestChain) => {
  const old = world.before;
  world.before = (what, params) => {
    if (!chain.broadcast.test(what)) return old?.(what, params);
    chain.sent().push(typeof params === 'string' ? params : params[0]);
    return lose();
  };
  return () => (world.before = old);
};
const refuse = (chain: TestChain, answer: () => unknown) => {
  world.before = what =>
    chain.broadcast.test(what) ? (answer() as any) : undefined;
};

const accountOf = async ({ network }: TestChain) =>
  (await accountsOf(network))[0];
const activitiesIn = async (chain: TestChain) =>
  activitiesOf(chain.network, (await accountOf(chain)).address);

beforeEach(async () => {
  await fillWallet();
  Object.assign(popup, { params: [], answers: [], ifClosed: [] });
  for (const chain of Object.values(chains))
    await new ActivityState().deleteAllActivities({
      address: chain.network.displayAddress((await accountOf(chain)).address),
      network: chain.network.name as any,
    });
});

const pages: Record<
  string,
  { chain: TestChain; open: () => Promise<ReturnType<typeof mount>> }
> = {
  'an Ethereum site': {
    chain: chains.evm,
    open: async () => {
      const account = await accountOf(chains.evm);
      popup.params = [
        {
          from: account.address,
          to: chains.evm.to,
          value: '0x2386f26fc10000',
          chainId: '0x1',
        },
        account,
        chains.evm.network.name,
      ];
      return mount(EthereumPopup);
    },
  },
  'a Solana site': {
    chain: chains.sol,
    open: async () => {
      const account = await accountOf(chains.sol);
      const own = new PublicKey(hexToBuffer(account.address));
      const old = world.before;
      world.before = (what, params) => {
        if (what === 'sol simulateTransaction')
          return {
            context: { slot: 1 },
            value: {
              err: null,
              logs: [],
              accounts: params[1].accounts.addresses.map((a: string) => ({
                lamports: a === own.toBase58() ? 900_000_000 : 100_000_000,
                owner: SystemProgram.programId.toBase58(),
                executable: false,
                rentEpoch: 0,
                data: ['', 'base64'],
              })),
            },
          };
        if (what === 'sol getMultipleAccounts')
          return {
            context: { slot: 1 },
            value: params[0].map(() => ({
              lamports: 1_000_000_000,
              owner: SystemProgram.programId.toBase58(),
              executable: false,
              rentEpoch: 0,
              data: ['', 'base64'],
            })),
          };
        return old?.(what, params);
      };
      const tx = new Transaction({
        feePayer: own,
        recentBlockhash: world.solana.blockhash,
      }).add(
        SystemProgram.transfer({
          fromPubkey: own,
          toPubkey: new PublicKey(chains.sol.to),
          lamports: 100_000_000,
        }),
      );
      popup.params = [
        'sol_signAndSendTransaction',
        JSON.stringify({
          address: own.toBase58(),
          hex: bufferToHex(tx.serialize({ requireAllSignatures: false })),
        }),
        '{"maxRetries":3}',
        account,
        chains.sol.network.name,
      ];
      return mount(SolanaPopup);
    },
  },
};
const hashOf = (chain: TestChain, raw: string) =>
  chain === chains.evm
    ? keccak256(raw)
    : bufferToHex(bs58.decode(signatureOf(raw)));

describe.each(Object.entries(pages))('%s', (_name, { chain, open }) => {
  const send = async () => {
    const page = await open();
    await settle();
    await vi.waitFor(() => expect(page.isOn('Send'), page.text()).toBe(true));
    await page.press('Send');
    await settle();
    return page;
  };

  it('gets the hash of what was sent', async () => {
    await send();
    const [raw] = chain.sent();
    expect(popup.answers).toEqual([
      { result: JSON.stringify(hashOf(chain, raw)) },
    ]);
    expect((await activitiesIn(chain)).map(a => a.status)).toEqual([
      ActivityStatus.pending,
    ]);
  });

  it('is told nothing when the answer is lost, and the same bytes go again', async () => {
    const restore = loseAnswers(chain);
    const page = await send();
    expect(popup.answers).toEqual([]);
    expect(page.text()).toContain("don't pay a second time");
    expect((await activitiesIn(chain)).map(a => a.status)).toEqual([
      ActivityStatus.pending,
    ]);
    const signatures = signed.length;
    const before = chain.sent().length;
    restore();
    await page.press(AGAIN);
    await settle();
    expect(chain.sent().length).toBeGreaterThan(before);
    expect(new Set(chain.sent()).size).toBe(1);
    expect(signed).toHaveLength(signatures);
    expect(popup.answers).toEqual([
      { result: JSON.stringify(hashOf(chain, chain.sent()[0])) },
    ]);
  });

  it('gets the hash when it is left unknown, or the popup closed', async () => {
    loseAnswers(chain);
    const page = await send();
    const answer = {
      result: JSON.stringify(hashOf(chain, chain.sent()[0])),
    };
    // before anything is sent, closing it still means a refusal
    expect(popup.ifClosed[0]).toEqual(answer);
    await page.press('Close');
    expect(popup.answers).toEqual([answer]);
  });

  it('is saved as pending before it leaves', async () => {
    const broadcast = hold(chain.broadcast);
    await send();
    expect(broadcast.held.length).toBeGreaterThan(0);
    const [saved] = await activitiesIn(chain);
    expect(saved?.status).toBe(ActivityStatus.pending);
    expect(saved.transactionHash).toBeTruthy();
  });

  it("gets the node's error when it is refused", async () => {
    const { says } = chain.refuse();
    refuse(chain, () => chain.refuse().answer());
    await send();
    expect(popup.answers).toHaveLength(1);
    const [{ error, result }] = popup.answers;
    expect(result).toBeUndefined();
    expect(error.message).toContain(says);
    expect(error.code).not.toBe(4001);
    expect((await activitiesIn(chain)).map(a => a.status)).toEqual([
      ActivityStatus.failed,
    ]);
  });

  it('an answer that comes late still counts', async () => {
    const broadcast = hold(chain.broadcast);
    const page = await send();
    await vi.waitFor(() => expect(page.text()).toContain(AGAIN), 5000);
    broadcast.release();
    await settle();
    expect(popup.answers).toHaveLength(1);
    expect(popup.answers[0].error).toBeUndefined();
  });
});

it('the same payment again, refused: the first may still be out', async () => {
  const { chain, open } = pages['an Ethereum site'];
  const send = async () => {
    const page = await open();
    await settle();
    await vi.waitFor(() => expect(page.isOn('Send')).toBe(true));
    await page.press('Send');
    await settle();
    return page;
  };
  const restore = loseAnswers(chain);
  await (await send()).press('Close');
  restore();
  document.body.textContent = '';
  refuse(chain, () => {
    throw new NodeError('replacement transaction underpriced');
  });
  const page = await send();
  expect(page.text()).toContain(AGAIN);
  expect((await activitiesIn(chain)).map(a => a.status)).toEqual([
    ActivityStatus.pending,
  ]);
});

describe('eth_sendRawTransaction', () => {
  const raw = `0x02${'ab'.repeat(40)}`;
  const run = () =>
    (sendRaw as any).run({
      params: raw,
      network: chains.evm.network,
    }) as Promise<string>;

  it('gives the hash when sent, and when that isn’t known', async () => {
    expect(await run()).toBe(keccak256(raw));
    loseAnswers(chains.evm);
    expect(await run()).toBe(keccak256(raw));
    world.before = undefined;
    hold(chains.evm.broadcast);
    expect(await run()).toBe(keccak256(raw));
  });

  it('gives the hash when sent once more after it went through', async () => {
    world.evm.submit = () => {
      throw new NodeError('insufficient funds for gas * price + value');
    };
    world.before = what =>
      what === 'evm eth_getTransactionByHash'
        ? { hash: keccak256(raw) }
        : undefined;
    expect(await run()).toBe(keccak256(raw));
  });

  it("gives the node's own error when refused", async () => {
    world.evm.submit = () => {
      throw new NodeError('intrinsic gas too low', -32000);
    };
    await expect(run()).rejects.toMatchObject({
      code: -32000,
      message: 'intrinsic gas too low',
    });
  });

  it('leaves one with blobs to the node, whose hash it can’t work out', async () => {
    const answer = await (sendRaw as any).run({
      params: `0x03${'ab'.repeat(40)}`,
      network: chains.evm.network,
    });
    expect(answer).toBe(FORWARD);
    expect(world.evm.sent).toEqual([]);
  });

  it('refuses what isn’t a transaction', () => {
    expect(() => sendRaw.parse(['hello'], 'm')).toThrow();
    expect(sendRaw.parse([raw], 'm')).toBe(raw);
  });
});

/** a pending send, and what its servers say of it */
const pending = async (chain: TestChain): Promise<Activity> => {
  const page = await openSend(chain.network);
  await settle();
  await page.setTo(chain.to);
  await page.setAmount('0.0021');
  await sendCalmly(page);
  document.body.textContent = '';
  const [activity] = await activitiesIn(chain);
  if (chain === chains.btc) {
    const raw = chain.sent()[0];
    const { id, inputs, outputs } = readBitcoin(raw);
    const { default: network } =
      await import('@/providers/bitcoin/networks/bitcoin');
    const { address } = await import('bitcoinjs-lib');
    const coins = world.bitcoin.coins;
    const addressOf = (script: string) =>
      address.fromOutputScript(Buffer.from(script, 'hex'), network.networkInfo);
    const spent = inputs.map(input => {
      const [txid, index] = input.split(':');
      const i = coins.findIndex(
        (c, n) => keccak256(`${c.address}:${n}`).slice(2) === txid,
      );
      return {
        txid,
        output: Number(index),
        sequence: 0xfffffffd,
        address: coins[i].address,
        value: coins[i].value,
        pkscript: coins[i].script,
      };
    });
    const size = 141;
    world.bitcoin.known[id] = {
      txid: id,
      size,
      weight: size * 4,
      fee:
        spent.reduce((s, i) => s + i.value, 0) -
        outputs.reduce((s, o) => s + o.value, 0),
      block: { mempool: 1 },
      inputs: spent,
      outputs: outputs.map(({ script, value }) => ({
        address: addressOf(script),
        pkscript: script,
        value,
        spent: false,
      })),
    };
  }
  chain.sent().length = 0;
  return activity;
};
/** Speed up or Cancel, for one of those */
const openDialog = async (chain: TestChain, isCancel: boolean) => {
  const Dialog = chain === chains.evm ? ReplaceEthereum : SpeedUpBitcoin;
  const activity = await pending(chain);
  const events: string[] = [];
  const page = mount(Dialog, {
    activity,
    network: chain.network,
    account: (await accountOf(chain)) as EnkryptAccount,
    isCancel,
    onClose: () => events.push('close'),
    onReplaced: () => events.push('replaced'),
  });
  await settle();
  return { page, activity, events };
};

describe.each([
  ['Ethereum', chains.evm],
  ['Bitcoin', chains.btc],
])('%s', (_name, chain) => {
  const open = (isCancel: boolean) => openDialog(chain, isCancel);
  const statuses = async (original: Activity) => {
    const all = await activitiesIn(chain);
    const is = (a: Activity) => a.transactionHash === original.transactionHash;
    return {
      original: all.find(is)?.status,
      others: all.filter(a => !is(a)).map(a => a.status),
    };
  };
  const { pending: waiting, failed, dropped } = ActivityStatus;

  describe.each([
    ['Speed up', false],
    ['Cancel transaction', true],
  ])('%s', (name, isCancel) => {
    it('takes the place of the original once a node has it', async () => {
      const { page, activity, events } = await open(isCancel);
      const broadcast = hold(chain.broadcast);
      await page.press(name);
      await settle();
      expect(await statuses(activity)).toEqual({
        original: waiting,
        others: [waiting],
      });
      broadcast.release();
      await settle();
      expect(chain.sent()).toHaveLength(1);
      expect(events).toEqual(['replaced', 'close']);
      expect(await statuses(activity)).toEqual({
        original: dropped,
        others: [waiting],
      });
    });

    it('lost: both stay pending, and the same bytes go again', async () => {
      const { page, activity, events } = await open(isCancel);
      const restore = loseAnswers(chain);
      await page.press(name);
      await settle();
      expect(page.text()).toContain('it can only go through once');
      expect(page.text()).not.toContain('Not sent');
      expect(await statuses(activity)).toEqual({
        original: waiting,
        others: [waiting],
      });
      const signatures = signed.length;
      const before = chain.sent().length;
      restore();
      await page.press(AGAIN);
      await settle();
      expect(chain.sent().length).toBeGreaterThan(before);
      expect(new Set(chain.sent()).size).toBe(1);
      expect(signed).toHaveLength(signatures);
      expect(events).toEqual(['replaced', 'close']);
      expect(await statuses(activity)).toEqual({
        original: dropped,
        others: [waiting],
      });
    });

    it('left unknown, the list is loaded again', async () => {
      const { page, events } = await open(isCancel);
      loseAnswers(chain);
      await page.press(name);
      await settle();
      await page.press('Close');
      expect(events).toEqual(['replaced', 'close']);
    });

    it('refused: says so, and the original goes on', async () => {
      const { page, activity, events } = await open(isCancel);
      refuse(chain, () => chain.refuse().answer());
      await page.press(name);
      await settle();
      expect(page.text()).toContain('Not sent');
      expect(page.text()).not.toContain(AGAIN);
      expect(events).toEqual([]);
      expect(await statuses(activity)).toEqual({
        original: waiting,
        others: [failed],
      });
    });
  });
});

it('Speed up asks about an odd fee before it sends', async () => {
  const chain = chains.btc;
  const { page } = await openDialog(chain, false);
  const field = document.querySelector<HTMLInputElement>('#speed-up-rate')!;
  const type = async (rate: string) => {
    field.value = rate;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
  };
  // what the wallet suggests is fine
  expect(page.isOn('Speed up'), page.text()).toBe(true);
  await type('100');
  expect(page.isOn('Speed up')).toBe(false);
  expect(page.text()).toMatch(/the fee is 0\.\d+ BTC, \d+% of the amount/);
  document.querySelector<HTMLElement>('.odd-fee input')!.click();
  await settle();
  expect(page.isOn('Speed up')).toBe(true);
  await type('101');
  expect(page.isOn('Speed up')).toBe(false);
  expect(chain.sent()).toEqual([]);
});

it('of a Bitcoin send and its replacements, one that went through ends the others', () => {
  const entry = (
    transactionHash: string,
    status: ActivityStatus,
    replaces?: string[],
  ) => ({ transactionHash, status, replaces }) as Activity;
  const { pending, success } = ActivityStatus;
  const overtaken = (all: Activity[]) =>
    all.filter(a => isOvertaken(a, all)).map(a => a.transactionHash);
  const [b, c, other] = [
    entry('b', pending, ['a']),
    entry('c', pending, ['b', 'a']),
    entry('x', pending),
  ];
  expect(overtaken([entry('a', pending), b, c, other])).toEqual([]);
  expect(overtaken([entry('a', success), b, c, other])).toEqual(['b', 'c']);
  expect(
    overtaken([entry('a', pending), entry('b', success, ['a']), c, other]),
  ).toEqual(['a', 'c']);
});
