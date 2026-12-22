import {
  AccountInfo,
  AddressLookupTableAccount,
  AddressLookupTableProgram,
  Connection,
  PublicKey,
  SystemProgram,
  VersionedMessage,
  VersionedTransaction,
} from '@solana/web3.js';
import {
  ACCOUNT_SIZE,
  AccountLayout,
  MINT_SIZE,
  MintLayout,
  NATIVE_MINT,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from '@solana/spl-token';
import { fromBase } from '@enkryptcom/utils';
import { BigNumber } from 'bignumber.js';
import { showHidden } from '@/libs/signing/text';
import { DetailRow, Notice } from '@/libs/signing/types';
import { changesControl } from './send-rules';
import type { SPLTokenInfo } from '../types/sol-token';

export interface BalanceChange {
  /** undefined: SOL */
  mint?: string;
  /** in base units, below 0 when it leaves */
  change: bigint;
  decimals: number;
  amount: string;
  name: string;
  symbol: string;
  icon?: string;
}
export interface SolanaDescription {
  /** what gets signed */
  message: Uint8Array;
  /** undefined: the wallet couldn't work out what this does */
  changes?: BalanceChange[];
  /** why not */
  unknownBecause?: string;
  /** in lamports; undefined when the node couldn't say */
  fee?: bigint;
  rows: DetailRow[];
  notices: Notice[];
  instructions: DetailRow[];
}

interface Context {
  connection: Pick<
    Connection,
    'getMultipleAccountsInfo' | 'simulateTransaction' | 'getFeeForMessage'
  >;
  account: PublicKey;
  /** a token's name; may fail */
  getTokenInfo: (mint: string) => Promise<SPLTokenInfo>;
}

// Both looks at the chain are at the same, newest state.
const COMMITMENT = 'processed';
// what one getMultipleAccounts request takes
const BATCH = 100;
const MULTISIG_SIZE = 355;

const getAccounts = async (
  connection: Context['connection'],
  keys: PublicKey[],
): Promise<(AccountInfo<Buffer> | null)[]> => {
  const batches: PublicKey[][] = [];
  for (let i = 0; i < keys.length; i += BATCH)
    batches.push(keys.slice(i, i + BATCH));
  const found = (
    await Promise.all(
      batches.map(batch =>
        connection.getMultipleAccountsInfo(batch, COMMITMENT),
      ),
    )
  ).flat();
  if (found.length !== keys.length) throw new Error('Incomplete answer');
  return found;
};

/** Every account the transaction can change. */
const getWritableAccounts = async (
  message: VersionedMessage,
  connection: Context['connection'],
): Promise<PublicKey[]> => {
  const own = message.staticAccountKeys.filter((_, i) =>
    message.isAccountWritable(i),
  );
  const lookups = message.addressTableLookups;
  if (!lookups.length) return own;
  const tables = await getAccounts(
    connection,
    lookups.map(({ accountKey }) => accountKey),
  );
  const looked = lookups.flatMap(({ writableIndexes }, i) => {
    const table = tables[i];
    if (!table?.owner.equals(AddressLookupTableProgram.programId))
      throw new Error('A lookup table is missing');
    const { addresses } = AddressLookupTableAccount.deserialize(table.data);
    return writableIndexes.map(index => {
      if (!addresses[index]) throw new Error('A lookup table is too short');
      return addresses[index];
    });
  });
  return [...own, ...looked];
};

interface AccountState {
  lamports: bigint;
  program: string;
  data: Buffer;
}
const EMPTY: AccountState = {
  lamports: 0n,
  program: SystemProgram.programId.toBase58(),
  data: Buffer.alloc(0),
};
interface TokenState {
  mint: string;
  owner: string;
  amount: bigint;
  delegate?: string;
  delegatedAmount: bigint;
  closeAuthority?: string;
}

const TOKEN_PROGRAMS = [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID].map(id =>
  id.toBase58(),
);
const readTokens = ({
  program,
  data,
}: AccountState): TokenState | undefined => {
  if (!TOKEN_PROGRAMS.includes(program) || data.length < ACCOUNT_SIZE)
    return undefined;
  // with extensions, the byte after the basic part tells accounts from mints
  if (data.length > ACCOUNT_SIZE && data[ACCOUNT_SIZE] !== 2) return undefined;
  if (data.length === MULTISIG_SIZE) return undefined;
  const raw = AccountLayout.decode(new Uint8Array(data));
  if (raw.state === 0) return undefined;
  return {
    mint: raw.mint.toBase58(),
    owner: raw.owner.toBase58(),
    amount: raw.amount,
    delegate: raw.delegateOption ? raw.delegate.toBase58() : undefined,
    delegatedAmount: raw.delegateOption ? raw.delegatedAmount : 0n,
    closeAuthority: raw.closeAuthorityOption
      ? raw.closeAuthority.toBase58()
      : undefined,
  };
};

/** Something someone else gets a say over. */
interface Handover {
  mint: string;
  to: string;
  kind: 'spend' | 'own' | 'close';
  amount: bigint;
}

interface Effect {
  lamports: bigint;
  tokens: Map<string, bigint>;
  handovers: Handover[];
  /** the program that takes over the account itself */
  newProgram?: string;
}

const compare = (
  me: string,
  keys: string[],
  before: AccountState[],
  after: AccountState[],
): Effect => {
  const mine = keys.indexOf(me);
  const effect: Effect = {
    lamports: mine < 0 ? 0n : after[mine].lamports - before[mine].lamports,
    tokens: new Map(),
    handovers: [],
    newProgram:
      mine >= 0 &&
      after[mine].program !== before[mine].program &&
      after[mine].program !== EMPTY.program
        ? after[mine].program
        : undefined,
  };
  keys.forEach((_, i) => {
    const was = readTokens(before[i]);
    const is = readTokens(after[i]);
    const wasMine = was?.owner === me;
    const isMine = is?.owner === me;
    const add = (mint: string, amount: bigint) =>
      effect.tokens.set(mint, (effect.tokens.get(mint) ?? 0n) + amount);
    if (wasMine) add(was.mint, -was.amount);
    if (isMine) add(is.mint, is.amount);
    if (wasMine && is && !isMine)
      effect.handovers.push({
        mint: is.mint,
        to: is.owner,
        kind: 'own',
        amount: is.amount,
      });
    if (!isMine) return;
    if (
      is.delegate &&
      is.delegate !== me &&
      is.delegatedAmount > 0n &&
      (!wasMine ||
        is.delegate !== was.delegate ||
        is.delegatedAmount > was.delegatedAmount)
    )
      effect.handovers.push({
        mint: is.mint,
        to: is.delegate,
        kind: 'spend',
        amount: is.delegatedAmount,
      });
    if (
      is.closeAuthority &&
      is.closeAuthority !== me &&
      (!wasMine || is.closeAuthority !== was.closeAuthority)
    )
      effect.handovers.push({
        mint: is.mint,
        to: is.closeAuthority,
        kind: 'close',
        amount: is.amount,
      });
  });
  return effect;
};

const simulate = async (
  message: VersionedMessage,
  { connection, account }: Context,
): Promise<Effect> => {
  const keys = await getWritableAccounts(message, connection);
  const addresses = keys.map(key => key.toBase58());
  const [before, { value }] = await Promise.all([
    getAccounts(connection, keys),
    connection.simulateTransaction(new VersionedTransaction(message), {
      commitment: COMMITMENT,
      sigVerify: false,
      accounts: { encoding: 'base64', addresses },
    }),
  ]);
  if (value.err)
    throw new Error(
      `The transaction fails when it is tried out (${typeof value.err === 'string' ? value.err : JSON.stringify(value.err)})`,
    );
  if (value.accounts?.length !== keys.length)
    throw new Error('Incomplete answer');
  return compare(
    account.toBase58(),
    addresses,
    before.map(info =>
      info
        ? {
            lamports: BigInt(info.lamports),
            program: info.owner.toBase58(),
            data: info.data,
          }
        : EMPTY,
    ),
    value.accounts.map(info =>
      info
        ? {
            lamports: BigInt(info.lamports),
            program: info.owner,
            data: Buffer.from(info.data[0], 'base64'),
          }
        : EMPTY,
    ),
  );
};

const format = (amount: bigint, decimals: number) =>
  new BigNumber(fromBase(amount.toString(), decimals)).toFormat();

/** Decimals come from the chain, names from an index that may not answer. */
const lookUpMints = async (
  mints: string[],
  { connection, getTokenInfo }: Context,
) => {
  const [accounts, infos] = await Promise.all([
    mints.length
      ? getAccounts(
          connection,
          mints.map(mint => new PublicKey(mint)),
        )
      : [],
    Promise.all(mints.map(mint => getTokenInfo(mint).catch(() => undefined))),
  ]);
  return new Map(
    mints.map((mint, i) => {
      const data = accounts[i]?.data;
      if (!data || data.length < MINT_SIZE)
        throw new Error(`Token ${mint} can't be read`);
      const { decimals } = MintLayout.decode(
        new Uint8Array(data.subarray(0, MINT_SIZE)),
      );
      const isWrapped = mint === NATIVE_MINT.toBase58();
      const name = isWrapped ? 'Wrapped SOL' : infos[i]?.name;
      const symbol = isWrapped ? 'WSOL' : infos[i]?.symbol;
      return [
        mint,
        {
          decimals,
          name: showHidden(name || 'Unknown token'),
          symbol: showHidden(symbol || name || 'unknown token'),
          icon: infos[i]?.icon,
        },
      ];
    }),
  );
};
type Mints = Awaited<ReturnType<typeof lookUpMints>>;

const describeHandover = (
  { mint, to, kind, amount }: Handover,
  mints: Mints,
): { row: DetailRow; notice: Notice } => {
  const { decimals, symbol } = mints.get(mint)!;
  // u64's maximum is how "no limit" is written
  const isAll = amount >= 2n ** 63n;
  const some = `${isAll ? 'any amount of' : format(amount, decimals)} ${symbol}`;
  const [label, text] = {
    spend: ['May spend your tokens', `lets someone else spend ${some}`],
    own: ['New owner of your tokens', `hands over an account with ${some}`],
    close: [
      'May close your token account',
      `lets someone else close your ${symbol} account and take its SOL`,
    ],
  }[kind];
  return {
    row: { label, value: to, note: some, isCode: true },
    notice: {
      level: 'danger',
      text: `This ${text}. They could use that later, even if nothing moves now. Only continue if you trust this site.`,
    },
  };
};

const PROGRAMS: Record<string, string> = {
  [SystemProgram.programId.toBase58()]: 'System',
  [TOKEN_PROGRAMS[0]]: 'Token',
  [TOKEN_PROGRAMS[1]]: 'Token 2022',
  ComputeBudget111111111111111111111111111111: 'Compute budget (fee)',
  ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL: 'Token account creation',
  MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr: 'Memo',
};

const describeInstructions = (message: VersionedMessage): DetailRow[] =>
  message.compiledInstructions.map(({ programIdIndex, data }, i) => {
    const program =
      message.staticAccountKeys[programIdIndex]?.toBase58() ?? '?';
    return {
      label: `${i + 1}. ${PROGRAMS[program] ?? 'Unknown program'}`,
      value: `0x${Buffer.from(data).toString('hex')}`,
      note: program,
      isCode: true,
    };
  });

/**
 * Fork: what a transaction does to this account, read from the message that
 * gets signed. The accounts it can change are compared as they are and as a
 * trial run leaves them. If any of that can't be looked up, the effect is
 * unknown: nothing is left out silently.
 */
export const describeTransaction = async (
  bytes: Uint8Array,
  context: Context,
): Promise<SolanaDescription> => {
  const message = VersionedMessage.deserialize(bytes);
  const me = context.account.toBase58();
  const payer = message.staticAccountKeys[0].toBase58();
  const rows: DetailRow[] = [];
  const notices: Notice[] = [];
  let changes: BalanceChange[] | undefined;
  let unknownBecause: string | undefined;

  const getFee = async (): Promise<bigint | undefined> => {
    try {
      const { value } = await context.connection.getFeeForMessage(
        message,
        COMMITMENT,
      );
      return value === null ? undefined : BigInt(value);
    } catch (e) {
      console.error(e);
      return undefined;
    }
  };
  const loadEffect = async () => {
    try {
      const effect = await simulate(message, context);
      const moved = [...effect.tokens].filter(([, change]) => change !== 0n);
      const mints = await lookUpMints(
        [
          ...new Set([
            ...moved.map(([mint]) => mint),
            ...effect.handovers.map(({ mint }) => mint),
          ]),
        ],
        context,
      );
      const size = (change: bigint) => (change < 0n ? -change : change);
      for (const handover of effect.handovers) {
        const { row, notice } = describeHandover(handover, mints);
        rows.push(row);
        notices.push(notice);
      }
      if (effect.newProgram) {
        rows.push({
          label: 'New owner of this account',
          value: effect.newProgram,
          isCode: true,
        });
        notices.push({
          level: 'danger',
          text: 'This hands your whole account to a program. You could lose everything in it, now or later. Only continue if you know exactly why.',
        });
      }
      changes = [
        ...(effect.lamports
          ? [
              {
                change: effect.lamports,
                decimals: 9,
                amount: format(size(effect.lamports), 9),
                name: 'Solana',
                symbol: 'SOL',
              },
            ]
          : []),
        ...moved.map(([mint, change]) => {
          const token = mints.get(mint)!;
          return {
            ...token,
            mint,
            change,
            amount: format(size(change), token.decimals),
          };
        }),
      ].sort((a, b) => Number(b.change < 0n) - Number(a.change < 0n));
    } catch (e) {
      console.error(e);
      unknownBecause = (e as Error)?.message || String(e);
    }
  };
  const [fee] = await Promise.all([getFee(), loadEffect()]);

  if (!notices.length && changesControl(new VersionedTransaction(message)))
    notices.push({
      level: 'danger',
      text: 'This transaction gives someone else control of tokens or of an account (approve, or a change of owner). They could take them later, even if nothing moves now. Only continue if you trust this site.',
    });
  if (payer !== me)
    rows.push({ label: 'Fee paid by', value: payer, isCode: true });
  return {
    message: bytes,
    changes,
    unknownBecause,
    fee,
    rows,
    notices,
    instructions: describeInstructions(message),
  };
};
