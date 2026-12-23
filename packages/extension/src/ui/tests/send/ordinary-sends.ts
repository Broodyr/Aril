import ethereum from '@/providers/ethereum/networks/eth';
import base from '@/providers/ethereum/networks/base';
import scroll from '@/providers/ethereum/networks/scroll';
import bnb from '@/providers/ethereum/networks/bsc';
import opBnb from '@/providers/ethereum/networks/op-bnb';
import optimism from '@/providers/ethereum/networks/op';
import bitcoin from '@/providers/bitcoin/networks/bitcoin';
import litecoin from '@/providers/bitcoin/networks/litecoin';
import dogecoin from '@/providers/bitcoin/networks/dogecoin';
import assetHub from '@/providers/polkadot/networks/assethub/assethub-dot';
import solana from '@/providers/solana/networks/solana';
import { BaseNetwork } from '@/types/base-network';
import { BitcoinNetwork } from '@/providers/bitcoin/types/bitcoin-network';
import { EnkryptAccount, SignerType } from '@enkryptcom/types';
import { address as btcAddress } from 'bitcoinjs-lib';
import { deriveChildPublicKey } from '@enkryptcom/signer-bitcoin';
import {
  accountsOf,
  openSend,
  sendCalmly,
  settle,
  signed,
  substrate,
  world,
} from './harness';
import { DAI, MINT, NATIVE, USDC } from './nodes';

// Ordinary sends and the transactions they come to: `signed-sends.test.ts`
// compares them with what the screens signed before they shared their logic.

export const RECIPIENT = {
  evm: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
  btc: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4',
  ltc: 'ltc1qjmxnz78nmc8nq77wuxh25n2es7rzm5c2rkk4wh',
  doge: 'DBus3bamQjgJULBJtYXpEzDWQRwF5iwxgC',
  dot: '14E5nqKAp3oAJcmzgZhUD2RcptBeUBScxKHgJKU4HPNcKVf3',
  dotNew: '15oF4uVJwmo4TdGW7VfQxNLavjCXviqxT9S1MgbjMNHr6Sp5',
  sol: 'HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk',
};

export interface OrdinarySend {
  network: BaseNetwork;
  to: string;
  /** left out: Max */
  amount?: string;
  /** the token's name in the list */
  token?: string;
  /** the fee tier's name */
  fee?: string;
  from?: number;
  /** a Bitcoin fee rate of one's own */
  rate?: string;
  query?: Record<string, string>;
  /** changes the world before Send opens */
  given?: () => unknown;
}

const GWEI = 10n ** 9n;
const cheap = () => {
  world.evm.baseFee = 5_000_003n;
  world.evm.tips = [0n, 0n, 1_000_001n, 2_000_002n];
  world.evm.gasPrice = 5_100_000n;
};
const l1 = (perByte: bigint) => () => {
  cheap();
  world.evm.l1Fee = bytes => 1_000_000_007n + BigInt(bytes) * perByte;
};
const legacy = () => {
  world.evm.baseFee = 0n;
  world.evm.gasPrice = 3n * GWEI;
};
const FEES = ['Economy', 'Recommended', 'Higher priority', 'Highest priority'];

const evm = (): Record<string, OrdinarySend> => {
  const to = RECIPIENT.evm;
  const sends: Record<string, OrdinarySend> = {
    'an amount with all decimals': {
      network: ethereum,
      to,
      amount: '0.123456789012345678',
    },
    'a whole amount': { network: ethereum, to, amount: '1' },
    'from the second account': {
      network: ethereum,
      to,
      amount: '0.5',
      from: 1,
    },
    USDC: { network: ethereum, to, amount: '12.345678', token: 'USDC' },
    'Max USDC': { network: ethereum, to, token: 'USDC' },
    'Max DAI': { network: ethereum, to, token: 'Dai', fee: 'Economy' },
    'a dear network': {
      network: ethereum,
      to,
      amount: '0.01',
      given: () => {
        world.evm.baseFee = 187n * GWEI + 13n;
        world.evm.tips = [GWEI, 2n * GWEI, 3n * GWEI, 9n * GWEI];
      },
    },
    'Base, USDC': {
      network: base,
      to,
      amount: '3',
      token: 'USDC',
      given: l1(3n),
    },
    Optimism: { network: optimism, to, amount: '0.2', given: l1(5n) },
    BNB: { network: bnb, to, amount: '0.2', given: legacy },
    'Max BNB': { network: bnb, to, given: legacy },
    'BNB, a token': {
      network: bnb,
      to,
      amount: '0.2',
      token: 'Dai',
      given: legacy,
    },
  };
  for (const fee of FEES) {
    sends[`the fee "${fee}"`] = { network: ethereum, to, amount: '0.3', fee };
    sends[`Max with the fee "${fee}"`] = { network: ethereum, to, fee };
    sends[`Base with the fee "${fee}"`] = {
      network: base,
      to,
      amount: '0.3',
      fee,
      given: l1(0n),
    };
  }
  for (const [name, network, given] of [
    ['Max on Base', base, l1(0n)],
    ['Max on Scroll', scroll, l1(0n)],
    [
      'Max on opBNB',
      opBnb,
      () => {
        legacy();
        world.evm.l1Fee = () => 7_000_000_001n;
      },
    ],
  ] as const)
    sends[name] = { network, to, given };
  return sends;
};

const btc = (): Record<string, OrdinarySend> => {
  const to = RECIPIENT.btc;
  const sends: Record<string, OrdinarySend> = {
    'an amount': { network: bitcoin, to, amount: '0.0012' },
    'without change': { network: bitcoin, to, amount: '0.00049' },
    'an old kind of address': {
      network: bitcoin,
      to: '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2',
      amount: '0.0002',
    },
    Max: { network: bitcoin, to },
    'Max from the second account': { network: bitcoin, to, from: 1 },
    'most of the coins': { network: bitcoin, to, amount: '0.0025' },
  };
  for (const fee of FEES) {
    sends[`the fee "${fee}"`] = { network: bitcoin, to, amount: '0.0007', fee };
    sends[`Max with the fee "${fee}"`] = { network: bitcoin, to, fee };
  }
  return sends;
};

const otherCoins = (): Record<string, OrdinarySend> => ({
  Litecoin: { network: litecoin, to: RECIPIENT.ltc, amount: '3.21' },
  'Max Litecoin': { network: litecoin, to: RECIPIENT.ltc },
  Dogecoin: {
    network: dogecoin,
    to: RECIPIENT.doge,
    amount: '7.5',
    given: () => (world.otherCoin.rates.average = 1_003_000),
  },
  'Max Dogecoin': { network: dogecoin, to: RECIPIENT.doge, from: 1 },
});

const dot = (): Record<string, OrdinarySend> => {
  const to = RECIPIENT.dot;
  const network = assetHub;
  return {
    'an amount': { network, to, amount: '1.2345678901' },
    'a whole amount': { network, to, amount: '2' },
    'to a new account': { network, to: RECIPIENT.dotNew, amount: '0.5' },
    Max: { network, to },
    'Max with locked coins': {
      network,
      to,
      given: () => {
        Object.values(substrate.accounts)[0].frozen = 30_000_000_000n;
      },
    },
    'Max from an account that has to stay': { network, to, from: 1 },
    USDC: { network, to, amount: '4.5', token: 'USD Coin' },
    'Max USDC': { network, to, token: 'USD Coin' },
  };
};

const sol = (): Record<string, OrdinarySend> => {
  const to = RECIPIENT.sol;
  const network = solana;
  return {
    'an amount': { network, to, amount: '0.123456789' },
    'to a new address': {
      network,
      to,
      amount: '0.2',
      given: () => delete world.solana.accounts[to],
    },
    'without a priority fee': {
      network,
      to,
      amount: '0.3',
      given: () => (world.solana.priorityFee = 0),
    },
    Max: { network, to },
    'Max from the second account': { network, to, from: 1 },
    USDC: { network, to, amount: '1.25', token: 'USDC' },
    'Max USDC': { network, to, token: 'USDC' },
    'USDC to someone without any': {
      network,
      to,
      amount: '1.25',
      token: 'USDC',
      given: () => delete world.solana.tokens[to],
    },
  };
};

export const ordinarySends = { evm, btc, otherCoins, dot, sol };

/** A coin on one of an account's addresses. */
export const coin = (
  account: EnkryptAccount,
  change: 0 | 1,
  index: number,
  value: number,
  network: BitcoinNetwork = bitcoin,
) => {
  const address = network.displayAddress(
    deriveChildPublicKey(account.extendedPublicKey!, change, index),
  );
  return {
    address,
    value,
    height: 800_000,
    script: btcAddress
      .toOutputScript(address, network.networkInfo)
      .toString('hex'),
  };
};

/** What the two accounts of each chain hold. */
export const fillWallet = async () => {
  const [evm1, evm2] = await accountsOf(ethereum);
  world.evm.balances = {
    [evm1.address.toLowerCase()]: {
      [NATIVE]: 2_345_678_901_234_567_890n,
      [USDC]: 98_765_432n,
      [DAI]: 12_345_678_901_234_567_891n,
    },
    [evm2.address.toLowerCase()]: {
      [NATIVE]: 1_000_000_000_000_000_001n,
      [USDC]: 5_000_000n,
    },
  };
  const [btc1, btc2] = await accountsOf(bitcoin);
  world.bitcoin.coins = [
    coin(btc1, 0, 0, 50_000),
    coin(btc1, 0, 1, 120_000),
    coin(btc1, 0, 1, 30_000),
    coin(btc1, 0, 3, 7_000),
    coin(btc1, 1, 0, 90_000),
    coin(btc2, 0, 0, 1_000_000),
    coin(btc2, 1, 1, 250_000),
  ];
  world.otherCoin.coins = [];
  for (const network of [litecoin, dogecoin]) {
    const [first, second] = await accountsOf(network);
    world.otherCoin.coins.push(
      coin(first, 0, 0, 500_000_000, network),
      coin(first, 0, 2, 1_200_000_000, network),
      coin(first, 1, 0, 330_000_000, network),
      coin(second, 0, 0, 900_000_000, network),
    );
  }
  const [dot1, dot2] = await accountsOf(assetHub);
  substrate.accounts = {
    [dot1.address]: {
      free: 98_765_432_101n,
      nonce: 3,
      assets: { '1337': 10_717_232n },
    },
    [dot2.address]: {
      free: 10_000_000_000_000n,
      nonce: 9,
      consumers: 1,
      assets: { '1337': 5_000_000n },
    },
    [RECIPIENT.dot]: { free: 50_000_000_000n },
  };
  const [sol1, sol2] = (await accountsOf(solana)).map(a =>
    solana.displayAddress(a.address),
  );
  world.solana.accounts = {
    [sol1]: 1_987_654_321,
    [sol2]: 555_000_000,
    [RECIPIENT.sol]: 1_000_000,
  };
  world.solana.tokens = {
    [sol1]: 7_654_321n,
    [sol2]: 1_000_000n,
    [RECIPIENT.sol]: 1n,
  };
};

/** Makes a send through the screens and says what was signed and sent. */
export const makeSend = async (send: OrdinarySend) => {
  await fillWallet();
  await send.given?.();
  const { network, from = 0 } = send;
  const page = await openSend(network, {
    from,
    query: send.query,
  });
  await settle();
  if (send.token) await page.pickToken(send.token);
  if (send.to) await page.setTo(send.to);
  if (send.amount) await page.setAmount(send.amount);
  else if (!send.query) await page.max();
  await settle();
  if (send.fee) await page.pickFee(send.fee);
  if (send.rate) await page.setRate(send.rate);
  const shown = await sendCalmly(page);
  const isSr25519 = network.signer.includes(SignerType.sr25519);
  return {
    shown,
    signed: signed.map(({ payload, path }) => ({ payload, path })),
    // sr25519 signatures differ each time
    sent: isSr25519
      ? substrate.sent.map(raw => `${raw.slice(0, 76)}…${raw.slice(76 + 128)}`)
      : [
          ...world.evm.sent,
          ...world.bitcoin.sent,
          ...world.otherCoin.sent,
          ...world.solana.sent,
        ],
  };
};
export { MINT };
