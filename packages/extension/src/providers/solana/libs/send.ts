import {
  AccountInfo,
  ComputeBudgetProgram,
  Connection,
  PublicKey,
  SystemInstruction,
  SystemProgram,
  Transaction,
  TransactionMessage,
  VersionedTransaction,
} from '@solana/web3.js';
import {
  ACCOUNT_SIZE,
  createAssociatedTokenAccountInstruction,
  createTransferCheckedInstruction,
  decodeTransferCheckedInstruction,
  getAccount,
  getAssociatedTokenAddressSync,
  MINT_SIZE,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  TokenAccountNotFoundError,
  TokenInvalidAccountOwnerError,
} from '@solana/spl-token';
import { fromBase } from '@enkryptcom/utils';
import { formatFloatingPointValue } from '@/libs/utils/number-formatter';
import type {
  SendQuestion,
  SendView,
} from '@/providers/common/libs/send/send-state';
import { NATIVE_TOKEN_ADDRESS } from '@/providers/ethereum/libs/common';
import type { SOLToken } from '../types/sol-token';
import { getAddress, SolanaNetwork } from '../types/sol-network';
import {
  breaksRent,
  hasComputeUnitLimit,
  NATIVE_TRANSFER_COMPUTE_LIMIT,
} from './send-rules';

// Fork: what a send on Solana comes to. The transaction is built while the form
// is filled in, and the one on screen is the one that is confirmed: after that
// only its lifetime is renewed, and a token transfer gets a compute limit.

type SolToken = Pick<
  SOLToken,
  'contract' | 'symbol' | 'decimals' | 'balance' | 'price'
>;

export interface SolanaTerms {
  transaction: Transaction;
  /** what goes to the recipient, in base units */
  amount: bigint;
  /** the network's fee and a new token account's rent, in lamports */
  fee: bigint;
  /** the least an account without data has to hold, in lamports */
  rentMinimum: bigint;
  /** the recipient would hold less than that */
  leavesRecipientShort: boolean;
  /** what is at the recipient's address */
  recipientKind: RecipientKind;
}

/**
 * wallet: a person's account, or one that doesn't exist yet. The next three can
 * never pass on what is sent to them; `other` belongs to a program, such as
 * staked SOL.
 */
export type RecipientKind =
  'wallet' | 'token' | 'tokenAccount' | 'program' | 'other';

/** where Token-2022 says what an account is, and what it says of a mint */
const TYPE_AT = ACCOUNT_SIZE;
const IS_MINT = 1;

export const kindOf = (
  account: Pick<AccountInfo<Buffer>, 'owner' | 'data' | 'executable'> | null,
): RecipientKind => {
  if (!account) return 'wallet';
  const { owner, data, executable } = account;
  if (executable) return 'program';
  if (owner.equals(SystemProgram.programId))
    // one with data is a nonce account
    return data.length ? 'other' : 'wallet';
  if (owner.equals(TOKEN_PROGRAM_ID) || owner.equals(TOKEN_2022_PROGRAM_ID)) {
    const isMint = data.length === MINT_SIZE || data[TYPE_AT] === IS_MINT;
    return isMint ? 'token' : 'tokenAccount';
  }
  return 'other';
};

export const isCoin = (token: Pick<SolToken, 'contract'>): boolean =>
  token.contract === NATIVE_TOKEN_ADDRESS;

export const prepareSend = async (
  web3: Connection,
  { from, to, token, amount }: SendQuestion<SolToken>,
  /** micro-lamports for a compute unit */
  priorityFee: number,
): Promise<SolanaTerms> => {
  const sender = new PublicKey(getAddress(from));
  const recipient = to ? new PublicKey(getAddress(to)) : sender;
  const balance = BigInt(token.balance ?? 0);
  const isMax = amount === 'max';
  const start = () => {
    const transaction = new Transaction();
    if (priorityFee !== 0)
      transaction.add(
        ComputeBudgetProgram.setComputeUnitPrice({
          microLamports: priorityFee,
        }),
      );
    return transaction;
  };
  const price = async (transaction: Transaction): Promise<bigint> => {
    const fee = await transaction.getEstimatedFee(web3);
    if (fee === null) throw new Error('The network gave no fee');
    return BigInt(fee);
  };
  const [{ blockhash }, rent, recipientAccount] = await Promise.all([
    web3.getLatestBlockhash(),
    web3.getMinimumBalanceForRentExemption(0),
    to ? web3.getAccountInfo(recipient) : null,
  ]);
  const recipientKind = kindOf(recipientAccount);
  const rentMinimum = BigInt(rent);

  if (isCoin(token)) {
    const build = (lamports: bigint) => {
      const transaction = start()
        .add(
          ComputeBudgetProgram.setComputeUnitLimit({
            units: NATIVE_TRANSFER_COMPUTE_LIMIT,
          }),
        )
        .add(
          SystemProgram.transfer({
            fromPubkey: sender,
            toPubkey: recipient,
            lamports,
          }),
        );
      transaction.feePayer = sender;
      transaction.recentBlockhash = blockhash;
      return transaction;
    };
    // Fork: a plain account's rent, and no top-up: upstream paid a new address
    // more than was asked for, labelled as a fee.
    const recipientHas = recipientAccount?.lamports ?? 0;
    // the fee doesn't depend on the amount
    const fee = await price(build(isMax ? balance : (amount ?? 0n)));
    const left = balance > fee ? balance - fee : 0n;
    const lamports = isMax ? left : (amount ?? 0n);
    return {
      transaction: build(lamports),
      amount: lamports,
      fee,
      rentMinimum,
      leavesRecipientShort:
        !!to &&
        lamports > 0n &&
        breaksRent(BigInt(recipientHas) + lamports, rentMinimum),
      recipientKind,
    };
  }

  const mint = new PublicKey(token.contract);
  const program = (await web3.getAccountInfo(mint))?.owner;
  if (!program) throw new Error(`${token.symbol} wasn't found on the network`);
  const accountOf = (owner: PublicKey) =>
    getAssociatedTokenAddressSync(mint, owner, undefined, program);
  const units = isMax ? balance : (amount ?? 0n);
  const isThere = await getAccount(
    web3,
    accountOf(recipient),
    undefined,
    program,
  )
    .then(() => true)
    .catch(e => {
      // Fork: a failed lookup isn't "they have no token account".
      if (
        e instanceof TokenAccountNotFoundError ||
        e instanceof TokenInvalidAccountOwnerError
      )
        return false;
      throw e;
    });
  const transaction = start();
  if (!isThere)
    transaction.add(
      createAssociatedTokenAccountInstruction(
        sender,
        accountOf(recipient),
        recipient,
        mint,
        program,
      ),
    );
  // Fork: "checked" makes the chain refuse a wrong decimals value, and
  // Token-2022 mints with extensions accept nothing else.
  transaction.add(
    createTransferCheckedInstruction(
      accountOf(sender),
      mint,
      accountOf(recipient),
      sender,
      units,
      token.decimals,
      [],
      program,
    ),
  );
  transaction.feePayer = sender;
  transaction.recentBlockhash = blockhash;
  const storage = isThere
    ? 0
    : await web3.getMinimumBalanceForRentExemption(ACCOUNT_SIZE);
  return {
    transaction,
    amount: units,
    fee: (await price(transaction)) + BigInt(storage),
    rentMinimum,
    leavesRecipientShort: false,
    recipientKind,
  };
};

export interface SolanaPlan {
  amount?: bigint;
  fee?: bigint;
  problem: string;
  /** what the user has to agree to first */
  warning: string;
  /** how many lamports are missing */
  short: bigint;
  canSend: boolean;
}

const NOT_PAYABLE: Partial<Record<RecipientKind, string>> = {
  token:
    'This is the address of a token itself, not of a person: what is sent there is lost. Ask for a wallet address.',
  tokenAccount:
    "This is an account that holds someone's tokens, not their wallet. Ask for the wallet address.",
  program:
    'This is the address of a program, not of a person: what is sent there is lost. Ask for a wallet address.',
};

export const planSend = (
  view: SendView<SolToken, SolanaTerms>,
  network: Pick<SolanaNetwork, 'decimals' | 'currencyName'>,
): SolanaPlan => {
  const { token, coin, terms, isMax, entered, recipient, isComplete } = view;
  const amount = isMax ? terms?.amount : entered.base;
  const fee = terms?.fee;
  if (!token || !coin)
    return {
      amount,
      fee,
      problem: '',
      warning: '',
      short: 0n,
      canSend: false,
    };
  const balance = BigInt(token.balance ?? 0);
  const coins = BigInt(coin.balance ?? 0);
  const left = coins - (fee ?? 0n) - (isCoin(token) ? (amount ?? 0n) : 0n);
  const short = left < 0n ? -left : 0n;
  const show = (lamports: bigint) =>
    `${fromBase(lamports.toString(), network.decimals)} ${network.currencyName}`;

  const findProblem = (): string => {
    if (fee !== undefined && fee > coins) return `Not enough funds for fees.`;
    if (!isMax && entered.error) return entered.error;
    if (amount !== undefined) {
      if (amount === 0n)
        return isMax ? 'Not enough balance.' : 'Invalid amount.';
      if (short > 0n)
        return `Not enough funds. You are ~${
          formatFloatingPointValue(fromBase(short.toString(), network.decimals))
            .value
        } ${network.currencyName} short.`;
      if (amount > balance) return 'Not enough balance.';
    }
    const kind = recipient.address && terms?.recipientKind;
    if (kind && NOT_PAYABLE[kind]) return NOT_PAYABLE[kind];
    if (terms && amount !== undefined) {
      if (terms.leavesRecipientShort)
        return `A new Solana address has to receive at least ${show(terms.rentMinimum)}.`;
      if (breaksRent(left, terms.rentMinimum))
        return `Solana doesn't allow leaving less than ${show(terms.rentMinimum)} in an account. Send less, or use Max to send everything.`;
    }
    if (recipient.problem) return recipient.problem;
    return isComplete && view.termsError
      ? `Couldn't prepare this transaction. ${view.termsError}`
      : '';
  };
  const problem = findProblem();
  return {
    amount,
    fee,
    problem,
    warning:
      recipient.address && terms?.recipientKind === 'other'
        ? `${recipient.address} isn't an ordinary wallet: it belongs to a program, which decides who can take out what is there.`
        : '',
    short,
    canSend: isComplete && !!terms && !!amount && !problem,
  };
};

export interface ReadTransfer {
  from: string;
  to: string;
  amount: bigint;
  /** null: the network's coin */
  mint: string | null;
}

/**
 * What a transaction sends, read from its instructions. A token transfer names
 * the recipient's token account, not the recipient, so `owner` is checked
 * against it.
 */
export const readSend = (
  { instructions, feePayer }: Transaction,
  owner: string,
): ReadTransfer => {
  const from = feePayer!.toBase58();
  const wrong = () => new Error("This transaction isn't the send asked for");
  const others = instructions.filter(
    ({ programId }) => !programId.equals(ComputeBudgetProgram.programId),
  );
  const transfer = others[others.length - 1];
  if (!transfer) throw wrong();
  if (transfer.programId.equals(SystemProgram.programId)) {
    const { fromPubkey, toPubkey, lamports } =
      SystemInstruction.decodeTransfer(transfer);
    if (
      others.length !== 1 ||
      fromPubkey.toBase58() !== from ||
      toPubkey.toBase58() !== owner
    )
      throw wrong();
    return { from, to: owner, amount: BigInt(lamports), mint: null };
  }
  const program = [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID].find(id =>
    transfer.programId.equals(id),
  );
  if (!program) throw wrong();
  const { keys, data } = decodeTransferCheckedInstruction(transfer, program);
  const accountOf = (address: string) =>
    getAssociatedTokenAddressSync(
      keys.mint.pubkey,
      new PublicKey(address),
      undefined,
      program,
    );
  // before it, only the recipient's new token account
  const opening = others.slice(0, -1);
  if (
    opening.length > 1 ||
    !keys.source.pubkey.equals(accountOf(from)) ||
    !keys.destination.pubkey.equals(accountOf(owner)) ||
    keys.owner.pubkey.toBase58() !== from ||
    opening.some(
      ({ keys: [, account, wallet] }) =>
        !account.pubkey.equals(keys.destination.pubkey) ||
        wallet.pubkey.toBase58() !== owner,
    )
  )
    throw wrong();
  return {
    from,
    to: owner,
    amount: data.amount,
    mint: keys.mint.pubkey.toBase58(),
  };
};

/** The transaction as it is signed: with a new lifetime and, where there isn't
 * one yet, a limit on what it may use up. */
export const finishSend = async (
  web3: Connection,
  { instructions, feePayer }: Transaction,
  /** what a trial run used; 0 if that can't be said */
  countUnits: () => Promise<number>,
): Promise<{ transaction: VersionedTransaction; lastValidHeight: number }> => {
  const all = [...instructions];
  // Fork: a plain transfer already has its limit (Max depends on it).
  if (!hasComputeUnitLimit(all)) {
    const units = await countUnits();
    if (units)
      all.unshift(
        ComputeBudgetProgram.setComputeUnitLimit({
          units: units + 5000, // adding few extra CUs as a buffer
        }),
      );
  }
  const { blockhash, lastValidBlockHeight } = await web3.getLatestBlockhash();
  return {
    transaction: new VersionedTransaction(
      new TransactionMessage({
        instructions: all,
        recentBlockhash: blockhash,
        payerKey: feePayer!,
      }).compileToV0Message([]),
    ),
    lastValidHeight: lastValidBlockHeight,
  };
};
