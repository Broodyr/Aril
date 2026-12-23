import { beforeEach, describe, expect, it } from 'vitest';
import {
  accountsOf,
  openSend,
  type Page,
  settle,
  substrate,
  world,
} from './harness';
import { MINT, readEvm, USDC } from './nodes';
import ethereum from '@/providers/ethereum/networks/eth';
import assetHub from '@/providers/polkadot/networks/assethub/assethub-dot';
import kusama from '@/providers/polkadot/networks/kusama';
import solana from '@/providers/solana/networks/solana';
import {
  foreignFormat,
  isAccountAddress,
} from '@/providers/polkadot/libs/address';
import { polkadotEncodeAddress } from '@enkryptcom/utils';
import { Keypair, SystemProgram } from '@solana/web3.js';
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { fillWallet, RECIPIENT } from './ordinary-sends';

// Recipients that are valid, but aren't somebody's account on this network.

beforeEach(fillWallet);

const tick = async (page: Page) => {
  page.all('.send-consent input')[0].click();
  await settle();
};
const sendIt = async (page: Page) => {
  await page.pressSend();
  await settle();
  expect(page.isConfirming()).toBe(true);
  await page.pressConfirm();
  await settle();
};

describe('Polkadot', () => {
  const open = async (to: string) => {
    const page = await openSend(assetHub);
    await settle();
    await page.setAmount('1.5');
    await page.setTo(to);
    await settle();
    return page;
  };
  const inFormat = (prefix: number) =>
    polkadotEncodeAddress(RECIPIENT.dot, prefix);

  it.each([
    ['Kusama', 2, 'the format of Kusama'],
    ['general', 42, 'a general format'],
    ['Acala', 10, 'the format of Acala'],
  ])(
    'an address in %s format has to be agreed to',
    async (_n, prefix, says) => {
      const page = await open(inFormat(prefix));
      expect(page.isOn()).toBe(false);
      expect(page.text()).toContain(says);
      // and what the same key is called here
      expect(page.text()).toContain(`has the address ${RECIPIENT.dot}`);
      await page.pressSend();
      expect(page.isConfirming()).toBe(false);
      await tick(page);
      expect(page.isOn()).toBe(true);
      await sendIt(page);
      expect(substrate.sent).toHaveLength(1);
    },
  );

  it('agreeing to one address isn’t agreeing to the next', async () => {
    const page = await open(inFormat(2));
    await tick(page);
    await page.setTo(polkadotEncodeAddress(RECIPIENT.dotNew, 2));
    await settle();
    expect(page.isOn()).toBe(false);
    await page.setTo(RECIPIENT.dot);
    await settle();
    expect(page.isOn()).toBe(true);
    expect(page.all('.send-consent')).toHaveLength(0);
  });

  it.each([
    [
      'hex',
      '0x8eaf04151687736326c9fea17e25fc5287613693c912909cb226aa4794f26a48',
    ],
    ['short hex', '0x01020304'],
  ])('%s is refused, with the reason', async (_n, to) => {
    const page = await open(to);
    expect(page.isOn()).toBe(false);
    expect(page.text()).toContain('This is a key in hex, not an address');
  });

  it.each([1, 2, 4, 8])('an account number of %i bytes is refused', async n => {
    const short = polkadotEncodeAddress(new Uint8Array(n).fill(7), 0);
    expect(isAccountAddress(short)).toBe(false);
    const page = await open(short);
    expect(page.isOn()).toBe(false);
    expect(page.text()).toContain('This is a short account number');
  });

  it('the wallet’s own accounts are never in a foreign format', async () => {
    for (const network of [assetHub, kusama])
      for (const { address } of await accountsOf(network))
        expect(foreignFormat(network.displayAddress(address), network)).toBe(
          '',
        );
  });
});

describe('Solana', () => {
  const someone = Keypair.fromSeed(new Uint8Array(32).fill(9)).publicKey;
  const open = async (to: string, token?: string) => {
    const page = await openSend(solana, { token });
    await settle();
    await page.setAmount('0.5');
    await page.setTo(to);
    await settle();
    return page;
  };
  const owner = TOKEN_PROGRAM_ID.toBase58();
  const newer = TOKEN_2022_PROGRAM_ID.toBase58();

  describe.each([
    ['SOL', undefined],
    ['a token', MINT],
  ])('sending %s', (_n, token) => {
    it.each([
      ['a token', { owner, size: 82 }, 'address of a token itself'],
      [
        'a newer token',
        { owner: newer, size: 82 },
        'address of a token itself',
      ],
      [
        'a newer token with extensions',
        { owner: newer, size: 300, type: 1 },
        'address of a token itself',
      ],
      ['a token account', { owner, size: 165 }, "holds someone's tokens"],
      [
        'a newer token account',
        { owner: newer, size: 300, type: 2 },
        "holds someone's tokens",
      ],
      [
        'a program',
        {
          owner: 'BPFLoaderUpgradeab1e11111111111111111111111',
          size: 36,
          executable: true,
        },
        'address of a program',
      ],
    ])('%s is refused', async (_what, account, says) => {
      world.solana.special[someone.toBase58()] = account;
      const page = await open(someone.toBase58(), token);
      expect(page.isOn()).toBe(false);
      expect(page.text()).toContain(says);
      expect(page.all('.send-consent')).toHaveLength(0);
    });

    it.each([
      ['staked SOL', 'Stake11111111111111111111111111111111111111'],
      ['a nonce account', SystemProgram.programId.toBase58()],
    ])('%s has to be agreed to', async (_what, program) => {
      world.solana.special[someone.toBase58()] = { owner: program, size: 80 };
      const page = await open(someone.toBase58(), token);
      expect(page.isOn(), page.text()).toBe(false);
      expect(page.text()).toContain("isn't an ordinary wallet");
      await tick(page);
      expect(page.isOn()).toBe(true);
      await sendIt(page);
      expect(world.solana.sent).toHaveLength(1);
    });

    it('a new address and a used one are fine', async () => {
      const page = await open(someone.toBase58(), token);
      expect(page.isOn(), page.text()).toBe(true);
      const [, second] = await accountsOf(solana);
      await page.setTo(solana.displayAddress(second.address));
      await settle();
      expect(page.isOn(), page.text()).toBe(true);
    });
  });

  it('can’t be sent while it isn’t known what the recipient is', async () => {
    const before = world.before;
    world.before = (what, params) => {
      if (what === 'sol getAccountInfo' && params[0] === someone.toBase58())
        throw new TypeError('NetworkError');
      return before?.(what, params);
    };
    const page = await open(someone.toBase58());
    expect(page.isOn()).toBe(false);
    expect(page.text()).toContain('Try again');
  });

  it('a name is looked up for Solana, not for Ethereum', async () => {
    world.names['raffy.eth'] = someone.toBase58();
    const page = await open('raffy.eth');
    expect(world.askedCoins).toEqual(['SOL']);
    expect(page.isOn(), page.text()).toBe(true);
    await sendIt(page);
    expect(world.solana.sent).toHaveLength(1);
  });

  it('says that .sol names can’t be looked up, and asks nobody', async () => {
    const page = await open('someone.sol');
    expect(page.isOn()).toBe(false);
    expect(page.text()).toContain("can't look up .sol names");
    expect(world.asked).not.toContain('name');
  });
});

describe('Ethereum', () => {
  it('sending a token to its own contract has to be agreed to', async () => {
    const page = await openSend(ethereum, { token: USDC });
    await settle();
    await page.setAmount('5');
    await page.setTo(USDC);
    await settle();
    expect(page.isOn()).toBe(false);
    expect(page.text()).toContain('address of the USDC contract itself');
    await page.setTo(RECIPIENT.evm);
    await settle();
    expect(page.isOn()).toBe(true);
    await page.setTo(USDC);
    await settle();
    await tick(page);
    await sendIt(page);
    expect(readEvm(world.evm.sent[0]).to.toLowerCase()).toBe(USDC);
  });

  it('sending the coin there is something else', async () => {
    const page = await openSend(ethereum);
    await settle();
    await page.setAmount('0.01');
    await page.setTo(USDC);
    await settle();
    expect(page.isOn()).toBe(true);
  });
});

it('a DOT name is looked up for Polkadot and Kusama only', async () => {
  world.names['someone.eth'] = RECIPIENT.dot;
  const page = await openSend(assetHub);
  await settle();
  await page.setTo('someone.eth');
  await settle();
  expect(world.askedCoins).toEqual(['DOT', 'KSM']);
});
