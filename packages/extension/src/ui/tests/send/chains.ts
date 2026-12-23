import ethereum from '@/providers/ethereum/networks/eth';
import bitcoin from '@/providers/bitcoin/networks/bitcoin';
import assetHub from '@/providers/polkadot/networks/assethub/assethub-dot';
import solana from '@/providers/solana/networks/solana';
import { BaseNetwork } from '@/types/base-network';
import { accountsOf, substrate, world } from './harness';
import { NATIVE, NodeError, readBitcoin, readEvm } from './nodes';
import { RECIPIENT } from './ordinary-sends';
import {
  readExtrinsic,
  RpcFailure,
} from '@/providers/polkadot/tests/fake-node';
import { decodeCall } from '@/providers/ethereum/libs/transaction/calls';
import {
  PublicKey,
  SystemInstruction,
  SystemProgram,
  TransactionInstruction,
  VersionedTransaction,
} from '@solana/web3.js';
import {
  decodeTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
  TOKEN_PROGRAM_ID,
} from '@solana/spl-token';
import { address as btcAddress } from 'bitcoinjs-lib';

// What the tests of the send screens need to know of each chain: its network,
// how to read a sent transaction without the wallet's code, and how its nodes
// refuse one.

export interface Read {
  from?: string;
  to: string;
  /** base units; undefined: everything, which the chain works out */
  amount?: bigint;
  /** undefined: the network's coin */
  token?: string;
}

export interface TestChain {
  network: BaseNetwork;
  /** the account's name without its number */
  account: string;
  to: string;
  /** another recipient */
  other: string;
  token?: string;
  /** what the balances, and a send's terms, are looked up with */
  balances: RegExp;
  terms: RegExp;
  broadcast: RegExp;
  sent: () => string[];
  read: (raw: string) => Read;
  /** an answer that refuses a transaction, and what it says */
  refuse: () => { answer: () => unknown; says: string };
  /** "I have this one already", in each way it is said */
  known: Record<string, () => unknown>;
}

const OTHER_SOLANA = '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin';

const fail = (error: Error) => () => {
  throw error;
};

const readSolana = (raw: string): Read => {
  const { message } = VersionedTransaction.deserialize(
    Buffer.from(raw, 'base64'),
  );
  const keys = message.staticAccountKeys;
  const instructions = message.compiledInstructions.map(
    i =>
      new TransactionInstruction({
        programId: keys[i.programIdIndex],
        data: Buffer.from(i.data),
        keys: i.accountKeyIndexes.map(index => ({
          pubkey: keys[index],
          isSigner: message.isAccountSigner(index),
          isWritable: message.isAccountWritable(index),
        })),
      }),
  );
  const from = keys[0].toBase58();
  const coin = instructions.find(i =>
    i.programId.equals(SystemProgram.programId),
  );
  if (coin) {
    const { toPubkey, lamports } = SystemInstruction.decodeTransfer(coin);
    return { from, to: toPubkey.toBase58(), amount: BigInt(lamports) };
  }
  const transfer = instructions.find(i =>
    i.programId.equals(TOKEN_PROGRAM_ID),
  )!;
  const {
    keys: { mint, destination },
    data,
  } = decodeTransferCheckedInstruction(transfer, TOKEN_PROGRAM_ID);
  // the transaction names the token account, not its owner
  const owner = [
    RECIPIENT.sol,
    OTHER_SOLANA,
    ...Object.keys(world.solana.accounts),
  ].find(o =>
    getAssociatedTokenAddressSync(mint.pubkey, new PublicKey(o), true).equals(
      destination.pubkey,
    ),
  )!;
  return { from, to: owner, amount: data.amount, token: 'USDC' };
};

export const chains: Record<'evm' | 'btc' | 'dot' | 'sol', TestChain> = {
  evm: {
    network: ethereum,
    account: 'EVM Account',
    to: RECIPIENT.evm,
    other: '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC',
    token: 'USDC',
    balances: /^evm balances/,
    terms: /^evm eth_/,
    broadcast: /^evm (broadcast|eth_sendRawTransaction)/,
    sent: () => world.evm.sent,
    read: raw => {
      const tx = readEvm(raw);
      const call = decodeCall(tx.data);
      return call.kind === 'transfer'
        ? { from: tx.from, to: call.to, amount: call.amount, token: 'USDC' }
        : { from: tx.from, to: tx.to, amount: tx.value };
    },
    refuse: () => ({
      answer: fail(new NodeError('insufficient funds for gas * price + value')),
      says: 'insufficient funds',
    }),
    known: {
      'already known': fail(new NodeError('already known')),
      'known transaction': fail(new NodeError('known transaction: ab')),
    },
  },
  btc: {
    network: bitcoin,
    account: 'Bitcoin Account',
    to: RECIPIENT.btc,
    other: '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2',
    balances: /^btc balances/,
    terms: /^btc (coins|ordinals|runes)/,
    broadcast: /^btc (second )?broadcast/,
    sent: () => world.bitcoin.sent,
    read: raw => {
      const { outputs } = readBitcoin(raw);
      return {
        to: btcAddress.fromOutputScript(
          Buffer.from(outputs[0].script, 'hex'),
          bitcoin.networkInfo,
        ),
        amount: BigInt(outputs[0].value),
      };
    },
    refuse: () => ({
      answer: () => ({
        error: 'user-error',
        message: 'min relay fee not met',
      }),
      says: 'min relay fee not met',
    }),
    known: {
      'already in the mempool': () => ({
        error: 'user-error',
        message: 'txn-already-in-mempool',
      }),
    },
  },
  dot: {
    network: assetHub,
    account: 'Substrate Account',
    to: RECIPIENT.dot,
    other: RECIPIENT.dotNew,
    token: 'USD Coin',
    balances: /^dot state_(getKeysPaged|queryStorageAt|subscribeStorage)/,
    terms: /^dot state_(call|subscribeStorage)/,
    broadcast: /^dot author_submitExtrinsic/,
    sent: () => substrate.sent,
    read: raw => {
      const { signer, call, args } = readExtrinsic(substrate, raw);
      const id = (args.dest ?? args.target).Id as string;
      const number = (value?: string) =>
        value === undefined ? undefined : BigInt(value.split(',').join(''));
      return {
        from: signer,
        to: id,
        amount: number(args.value ?? args.amount),
        token: call.startsWith('assets.') ? 'USDC' : undefined,
      };
    },
    refuse: () => ({
      answer: fail(
        new RpcFailure(
          1010,
          'Invalid Transaction: Inability to pay some fees , e.g. account balance too low',
        ),
      ),
      says: 'Inability to pay some fees',
    }),
    known: {
      'already imported': fail(
        new RpcFailure(1013, 'Transaction is already imported'),
      ),
    },
  },
  sol: {
    network: solana,
    account: 'Solana Account',
    to: RECIPIENT.sol,
    other: OTHER_SOLANA,
    token: 'USDC',
    balances: /^sol (getBalance|getTokenAccountsByOwner)/,
    terms: /^sol (getPriority|getLatest|getFee|getMinimum|getAccountInfo)/,
    broadcast: /^sol sendTransaction/,
    sent: () => world.solana.sent,
    read: readSolana,
    refuse: () => ({
      answer: fail(
        new NodeError(
          'Transaction simulation failed: Attempt to debit an account but found no record of a prior credit.',
          -32002,
        ),
      ),
      says: 'Attempt to debit an account',
    }),
    known: {
      'already processed': fail(
        new NodeError(
          'Transaction simulation failed: This transaction has already been processed',
          -32002,
        ),
      ),
    },
  },
};

/** Changes what the chain answers to a broadcast. */
export const answerBroadcast = (
  chain: TestChain,
  answer: (raw: string) => unknown,
) => {
  if (chain === chains.evm) world.evm.submit = answer;
  if (chain === chains.btc) {
    world.bitcoin.submit = answer;
    world.bitcoin.submitFallback = raw => {
      const a: any = answer(raw);
      return a?.error
        ? new Response(a.message, { status: 400 })
        : (a?.txid ?? a);
    };
  }
  if (chain === chains.dot) substrate.submit = answer as any;
  if (chain === chains.sol) world.solana.submit = answer;
};

/** The base units an account holds, of the coin or of its USDC. */
export const holds = async (chain: TestChain, index: number) => {
  const address = (await accountsOf(chain.network))[index].address;
  const shown = chain.network.displayAddress(address);
  if (chain === chains.evm)
    return world.evm.balances[address.toLowerCase()][NATIVE];
  if (chain === chains.dot) return substrate.accounts[address].free;
  if (chain === chains.sol) return BigInt(world.solana.accounts[shown]);
  return 0n;
};
