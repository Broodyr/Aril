/**
 * Fork: Solana activity from the wallet's own RPC node. Upstream had no
 * history source, so Activity listed only sends made from this wallet: no
 * incoming transfers, nothing after a restore.
 *
 * A token transfer names the token accounts, not their owner, so the owner's
 * own signatures miss incoming tokens: each token account the owner holds is
 * asked too. One row per transaction, read from its balance changes: what
 * left this account if anything did, otherwise what arrived.
 */
import { BaseNetwork } from '@/types/base-network';
import {
  Activity,
  ActivityStatus,
  ActivityType,
  SOLRawInfo,
} from '@/types/activity';
import { NetworkNames, CoingeckoPlatform } from '@enkryptcom/types';
import { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';
import MarketData from '@/libs/market-data';
import { soon } from '@/libs/market-data/prices';
import type { Price } from '@/libs/market-data/types';
import { withRealCasing } from '@/libs/token-symbols-state';
import type SolAPI from './api';
import { getAddress } from '../types/sol-network';

/** Activity keeps 50 rows per account. */
const LIMIT = 50;
/** Requests per JSON-RPC batch. */
const BATCH = 20;
const SYSTEM_PROGRAM = '11111111111111111111111111111111';
const COMPUTE_BUDGET = 'ComputeBudget111111111111111111111111111111';

export type TokenLabel = {
  name: string;
  symbol: string;
  icon: string;
  price: Price;
};

type TokenBalance = {
  accountIndex: number;
  mint: string;
  owner?: string;
  uiTokenAmount: { amount: string; decimals: number };
};

type ParsedInstruction = {
  programId: string;
  program?: string;
  parsed?: { type: string; info: Record<string, any> };
};

/** The parts of a `getTransaction` (jsonParsed) answer this reads. */
export type ParsedTx = {
  slot: number;
  blockTime: number | null;
  transaction: {
    signatures: string[];
    message: {
      accountKeys: { pubkey: string }[];
      instructions: ParsedInstruction[];
    };
  };
  meta: {
    err: unknown;
    fee: number;
    preBalances: number[];
    postBalances: number[];
    preTokenBalances?: TokenBalance[] | null;
    postTokenBalances?: TokenBalance[] | null;
  } | null;
};

type Movement = {
  /** base units, positive */
  amount: bigint;
  outgoing: boolean;
  counterparty: string;
  /** '' for SOL */
  mint: string;
  decimals: number;
  self?: boolean;
};

const abs = (n: bigint) => (n < 0n ? -n : n);

/** Net change per owner of one mint's token balances. */
const tokenDeltasByOwner = (tx: ParsedTx, mint: string) => {
  const deltas: Record<string, bigint> = {};
  const add = (list: TokenBalance[] | null | undefined, sign: bigint) =>
    (list ?? [])
      .filter(b => b.mint === mint && b.owner)
      .forEach(b => {
        deltas[b.owner!] =
          (deltas[b.owner!] ?? 0n) + sign * BigInt(b.uiTokenAmount.amount);
      });
  add(tx.meta!.preTokenBalances, -1n);
  add(tx.meta!.postTokenBalances, 1n);
  return deltas;
};

/** The other side: the biggest change in the opposite direction. */
const counterpartyOf = (
  deltas: Record<string, bigint>,
  owner: string,
  outgoing: boolean,
): string | undefined => {
  let best: string | undefined;
  let bestAmount = 0n;
  Object.entries(deltas).forEach(([who, delta]) => {
    if (who === owner) return;
    if (outgoing ? delta <= 0n : delta >= 0n) return;
    if (abs(delta) > bestAmount) {
      best = who;
      bestAmount = abs(delta);
    }
  });
  return best;
};

const decimalsOf = (tx: ParsedTx, mint: string) =>
  (tx.meta!.postTokenBalances ?? [])
    .concat(tx.meta!.preTokenBalances ?? [])
    .find(b => b.mint === mint)?.uiTokenAmount.decimals;

/** The first program called, other than the compute-budget settings. */
const mainProgram = (tx: ParsedTx) =>
  tx.transaction.message.instructions.find(i => i.programId !== COMPUTE_BUDGET)
    ?.programId ?? SYSTEM_PROGRAM;

/**
 * What a transfer instruction asked for, for transactions that moved nothing
 * of the owner's: a failed send (its balances didn't change) or a send to
 * itself (they changed by nothing).
 */
const fromInstructions = (
  tx: ParsedTx,
  owner: string,
  ownerTokenAccounts: Set<string>,
): Movement | null => {
  for (const ix of tx.transaction.message.instructions) {
    const p = ix.parsed;
    if (!p) continue;
    if (
      ix.program === 'system' &&
      p.type === 'transfer' &&
      p.info.source === owner
    ) {
      return {
        amount: BigInt(p.info.lamports),
        outgoing: true,
        counterparty: p.info.destination,
        mint: '',
        decimals: 9,
        self: p.info.destination === owner,
      };
    }
    if (
      (ix.program === 'spl-token' || ix.program === 'spl-token-2022') &&
      p.type === 'transferChecked' &&
      (p.info.authority ?? p.info.multisigAuthority) === owner
    ) {
      const dest = tx.meta!.postTokenBalances?.find(
        b =>
          tx.transaction.message.accountKeys[b.accountIndex]?.pubkey ===
          p.info.destination,
      );
      const self =
        ownerTokenAccounts.has(p.info.destination) || dest?.owner === owner;
      return {
        amount: BigInt(p.info.tokenAmount.amount),
        outgoing: true,
        counterparty: dest?.owner ?? p.info.destination,
        mint: p.info.mint,
        decimals: p.info.tokenAmount.decimals,
        self,
      };
    }
  }
  return null;
};

/**
 * The owner's movement in one transaction, or null when nothing of theirs
 * moved and they didn't pay for it (a spam mention, a failed incoming send).
 */
export const movementOf = (
  tx: ParsedTx,
  owner: string,
  ownerTokenAccounts: Set<string> = new Set(),
): Movement | null => {
  const meta = tx.meta;
  if (!meta) return null;
  const keys = tx.transaction.message.accountKeys.map(k => k.pubkey);
  const feePayer = keys[0];
  const failed = !!meta.err;

  if (!failed) {
    // Tokens first: a token send that opens the recipient's account also
    // costs SOL rent, and the token is what was sent.
    const mints = new Set(
      (meta.preTokenBalances ?? [])
        .concat(meta.postTokenBalances ?? [])
        .filter(b => b.owner === owner)
        .map(b => b.mint),
    );
    const tokenMoves: Movement[] = [];
    mints.forEach(mint => {
      const deltas = tokenDeltasByOwner(tx, mint);
      const delta = deltas[owner] ?? 0n;
      if (delta === 0n) return;
      const outgoing = delta < 0n;
      tokenMoves.push({
        amount: abs(delta),
        outgoing,
        counterparty: counterpartyOf(deltas, owner, outgoing) ?? mint,
        mint,
        decimals: decimalsOf(tx, mint) ?? 0,
      });
    });
    const tokenMove =
      tokenMoves.find(m => m.outgoing) ?? tokenMoves.find(m => !m.outgoing);
    if (tokenMove) return tokenMove;

    const idx = keys.indexOf(owner);
    if (idx >= 0) {
      let delta = BigInt(meta.postBalances[idx] - meta.preBalances[idx]);
      if (feePayer === owner) delta += BigInt(meta.fee);
      if (delta !== 0n) {
        const outgoing = delta < 0n;
        const deltas: Record<string, bigint> = {};
        keys.forEach((k, i) => {
          let d = BigInt(meta.postBalances[i] - meta.preBalances[i]);
          if (i === 0) d += BigInt(meta.fee);
          deltas[k] = (deltas[k] ?? 0n) + d;
        });
        return {
          amount: abs(delta),
          outgoing,
          counterparty:
            counterpartyOf(deltas, owner, outgoing) ?? mainProgram(tx),
          mint: '',
          decimals: 9,
        };
      }
    }
  }

  // Nothing of the owner's moved. Only worth a row if they paid for it.
  if (feePayer !== owner) return null;
  return (
    fromInstructions(tx, owner, ownerTokenAccounts) ?? {
      amount: 0n,
      outgoing: true,
      counterparty: mainProgram(tx),
      mint: '',
      decimals: 9,
    }
  );
};

export const toActivity = (
  tx: ParsedTx,
  owner: string,
  network: {
    name: NetworkNames;
    icon: string;
    currencyName: string;
    currencyNameLong: string;
  },
  labels: Record<string, TokenLabel>,
  ownerTokenAccounts: Set<string> = new Set(),
): Activity | null => {
  const move = movementOf(tx, owner, ownerTokenAccounts);
  if (!move) return null;
  const hash = tx.transaction.signatures[0];
  const success = !tx.meta!.err;
  const label: TokenLabel = labels[move.mint] ?? {
    name: 'Unknown token',
    symbol: `${move.mint.slice(0, 4)}…${move.mint.slice(-4)}`,
    icon: network.icon,
    price: null,
  };
  const rawInfo: SOLRawInfo = {
    blockNumber: tx.slot,
    timestamp: tx.blockTime,
    transactionHash: hash,
    status: success,
  };
  return {
    from: move.outgoing ? owner : move.counterparty,
    to: move.outgoing ? move.counterparty : owner,
    isIncoming: !move.outgoing,
    isSelfTransfer: move.self || undefined,
    network: network.name,
    rawInfo,
    status: success ? ActivityStatus.success : ActivityStatus.failed,
    timestamp: tx.blockTime ? tx.blockTime * 1000 : Date.now(),
    value: move.amount.toString(),
    transactionHash: hash,
    type: ActivityType.transaction,
    token: {
      decimals: move.decimals,
      icon: label.icon,
      name: label.name,
      symbol: label.symbol,
      price: label.price,
    },
  };
};

type RpcCall = { method: string; params: unknown[] };

/** JSON-RPC batches through the page's fetch. Any error fails the lookup. */
export const rpcBatch = async (url: string, calls: RpcCall[]) => {
  const results: any[] = [];
  for (let i = 0; i < calls.length; i += BATCH) {
    const chunk = calls.slice(i, i + BATCH);
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        chunk.map((c, j) => ({ jsonrpc: '2.0', id: i + j, ...c })),
      ),
    });
    if (!res.ok) throw new Error(`The Solana node answered ${res.status}`);
    const json = await res.json();
    if (!Array.isArray(json))
      throw new Error(
        `The Solana node answered: ${json?.error?.message ?? 'no data'}`,
      );
    const byId: Record<number, any> = {};
    json.forEach((r: any) => (byId[r.id] = r));
    chunk.forEach((_, j) => {
      const r = byId[i + j];
      if (!r || r.error)
        throw new Error(
          `The Solana node answered: ${r?.error?.message ?? 'no data'}`,
        );
      results.push(r.result);
    });
  }
  return results;
};

type SignatureInfo = { signature: string; slot: number };

/** Names, symbols and prices the way the asset list shows them. */
const getLabels = async (
  network: BaseNetwork,
  mints: string[],
): Promise<Record<string, TokenLabel>> => {
  const labels: Record<string, TokenLabel> = {};
  const market = new MarketData();
  const price = network.coingeckoID
    ? await soon(market.getTokenPrice(network.coingeckoID))
    : null;
  labels[''] = {
    name: network.currencyNameLong,
    symbol: network.currencyName,
    icon: network.icon,
    price,
  };
  if (!mints.length) return labels;
  const priced =
    (await soon(
      market.getMarketInfoByContracts(mints, CoingeckoPlatform.Solana),
    )) ?? {};
  const api = (await network.api()) as SolAPI;
  // One request for every mint's metadata. A failed lookup leaves the mints
  // unlabelled, never the history empty.
  const onChain = await api
    .getTokenInfoBatch(mints)
    .catch(() => ({}) as Record<string, null>);
  mints.forEach(mint => {
    const info = onChain[mint];
    // An unpriced token calling itself SOL would read as SOL received; it's
    // labelled by its address instead, like a token without metadata.
    const known =
      info?.symbol &&
      (priced[mint] ||
        info.symbol.toLowerCase() !== network.currencyName.toLowerCase())
        ? info
        : null;
    const cg = priced[mint];
    if (cg) {
      // As in the asset list: a priced token's name comes from CoinGecko by
      // contract, so a look-alike can't borrow it.
      labels[mint] = {
        name: cg.name,
        symbol: withRealCasing(cg.symbol, known?.symbol),
        icon: cg.image,
        price: cg.current_price,
      };
    } else if (known) {
      labels[mint] = {
        name: known.name,
        symbol: known.symbol,
        icon: known.icon ?? network.icon,
        price: null,
      };
    }
  });
  return labels;
};

export default async (
  network: BaseNetwork,
  address: string,
): Promise<Activity[]> => {
  const owner = getAddress(address);
  const url = network.node;
  const [ownerSigs, legacyAccounts, accounts2022] = await rpcBatch(url, [
    {
      method: 'getSignaturesForAddress',
      params: [owner, { limit: LIMIT, commitment: 'confirmed' }],
    },
    {
      method: 'getTokenAccountsByOwner',
      params: [
        owner,
        { programId: TOKEN_PROGRAM_ID.toBase58() },
        { encoding: 'jsonParsed', commitment: 'confirmed' },
      ],
    },
    {
      method: 'getTokenAccountsByOwner',
      params: [
        owner,
        { programId: TOKEN_2022_PROGRAM_ID.toBase58() },
        { encoding: 'jsonParsed', commitment: 'confirmed' },
      ],
    },
  ]);
  const tokenAccounts: string[] = [
    ...legacyAccounts.value,
    ...accounts2022.value,
  ].map((a: any) => a.pubkey);
  const tokenSigs: SignatureInfo[][] = await rpcBatch(
    url,
    tokenAccounts.map(account => ({
      method: 'getSignaturesForAddress',
      params: [account, { limit: LIMIT, commitment: 'confirmed' }],
    })),
  );
  const seen = new Set<string>();
  const sigs = (ownerSigs as SignatureInfo[])
    .concat(...tokenSigs)
    .filter(s => {
      if (seen.has(s.signature)) return false;
      seen.add(s.signature);
      return true;
    })
    .sort((a, b) => b.slot - a.slot)
    .slice(0, LIMIT);
  const txs: (ParsedTx | null)[] = await rpcBatch(
    url,
    sigs.map(s => ({
      method: 'getTransaction',
      params: [
        s.signature,
        {
          encoding: 'jsonParsed',
          maxSupportedTransactionVersion: 0,
          commitment: 'confirmed',
        },
      ],
    })),
  );
  const found = txs.filter((t): t is ParsedTx => !!t && !!t.meta);
  const accountSet = new Set(tokenAccounts);
  const moves = found.map(tx => movementOf(tx, owner, accountSet));
  const mints = [
    ...new Set(moves.map(m => m?.mint).filter((m): m is string => !!m)),
  ];
  const labels = await getLabels(network, mints);
  return found
    .map(tx =>
      toActivity(
        tx,
        owner,
        network as BaseNetwork & { name: NetworkNames },
        labels,
        accountSet,
      ),
    )
    .filter((a): a is Activity => !!a);
};
