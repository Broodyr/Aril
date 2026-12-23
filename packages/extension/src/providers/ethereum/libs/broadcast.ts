import Web3Eth from 'web3-eth';
import { NetworkNames } from '@enkryptcom/types';
import {
  accepted,
  Outcome,
  refused,
  unknown,
} from '@/providers/common/libs/send/broadcast';
import { FIRST_PATIENCE } from '@/providers/common/libs/send/waits';
import { inTime } from '@/libs/utils/in-time';
import type { EvmNetwork } from '../types/evm-network';

// Fork: what an EVM node's answer to a signed transaction means. Each kind of
// node words it in its own way, and only the wordings known here count as a
// refusal: anything else leaves it unknown.

interface Answer {
  result?: unknown;
  error?: { code?: number; message?: string };
}

const KNOWN =
  /already ?known|\bknown transaction|already imported|already exists|already in the (mem|tx)?pool|same hash was already|duplicate transaction/i;
/** another transaction, or this very one, has used its number */
const USED_NONCE =
  /nonce (is )?too low|old ?nonce|nonce has already been used|nonce.*(already used|lower than)/i;
/** true on every node, but it may be this transaction that spent the money */
const TOO_POOR =
  /insufficient ?(funds|balance)|upfront cost exceeds|doesn't have enough funds|does not have enough funds/i;
/** true on every node, so this one can't go through anywhere */
const INVALID =
  /intrinsic gas|exceeds block gas limit|gas limit is too high|oversized data|invalid (sender|signature|chain ?id|transaction)|tip above fee cap|priority fee per gas higher|type not supported|unsupported transaction type|\brlp\b|decode/i;
/** this node doesn't want it; another might */
const UNWANTED =
  /underpriced|(fee|price) (is )?too low|less than block base fee|less than (the )?(min|base)|pool is full|exceeds the configured cap|nonce too high|future transaction|limit (reached|exceeded) for (the )?(sender|account)|nonce ?gap|gas ?limit ?exceeded|execution reverted/i;
const REFUSAL_CODES = [3, -32600, -32601, -32602, -32700, -32003];

export type EvmVerdict =
  | { kind: 'accepted' }
  | {
      kind: 'invalid' | 'tooPoor' | 'unwanted' | 'usedNonce' | 'unknown';
      reason: string;
      /** the node's own */
      error?: unknown;
    };

export const readAnswer = ({ result, error }: Answer = {}): EvmVerdict => {
  if (typeof result === 'string' && /^0x[0-9a-f]{64}$/i.test(result))
    return { kind: 'accepted' };
  const reason = error?.message ?? '';
  if (!reason)
    return { kind: 'unknown', reason: "The node's answer doesn't say." };
  if (KNOWN.test(reason)) return { kind: 'accepted' };
  if (USED_NONCE.test(reason)) return { kind: 'usedNonce', reason, error };
  if (TOO_POOR.test(reason)) return { kind: 'tooPoor', reason, error };
  if (INVALID.test(reason)) return { kind: 'invalid', reason, error };
  if (UNWANTED.test(reason) || REFUSAL_CODES.includes(error?.code ?? 0))
    return { kind: 'unwanted', reason, error };
  return { kind: 'unknown', reason };
};

const askNode = (
  node: string,
  method: string,
  params: unknown[],
): Promise<Answer> =>
  new Promise((resolve, reject) => {
    (new Web3Eth(node).currentProvider as any).send(
      { jsonrpc: '2.0', id: Date.now(), method, params },
      (error: Error | null, answer: Answer) =>
        error ? reject(error) : resolve(answer),
    );
  });

/** MEW's broadcaster, which hands Ethereum transactions to several nodes. */
const askBroadcaster = (raw: string): Promise<Answer> =>
  fetch('https://broadcast.mewapi.io/eth?product=enkrypt', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      method: 'eth_sendRawTransaction',
      params: [raw],
      id: Date.now(),
    }),
  }).then(res => res.json());

const judge = (answer: Promise<Answer>): Promise<EvmVerdict> =>
  answer.then(readAnswer, (e: any) => ({
    kind: 'unknown',
    reason: e?.message ?? String(e),
  }));

export const broadcastEvm = async (
  network: Pick<EvmNetwork, 'name' | 'node'>,
  raw: string,
  hash: string,
  mayBeOut: boolean,
): Promise<Outcome> => {
  if (network.name === NetworkNames.Ethereum) {
    const first = await judge(
      inTime(askBroadcaster(raw), FIRST_PATIENCE, 'No answer'),
    );
    if (first.kind === 'accepted') return accepted;
    // it may have passed the transaction on without saying so
    if (first.kind === 'unknown') mayBeOut = true;
  }
  const verdict = await judge(
    askNode(network.node, 'eth_sendRawTransaction', [raw]),
  );
  if (verdict.kind === 'accepted') return accepted;
  const no = () => refused(verdict.reason, verdict.error);
  if (verdict.kind === 'invalid') return no();
  if (verdict.kind === 'unknown') return unknown(verdict.reason);
  if (verdict.kind === 'usedNonce' || verdict.kind === 'tooPoor') {
    const found = await askNode(network.node, 'eth_getTransactionByHash', [
      hash,
    ]).catch(() => undefined);
    if (found?.result) return accepted;
    if (verdict.kind === 'tooPoor')
      return found?.result === null || !mayBeOut
        ? no()
        : unknown(verdict.reason);
    if (mayBeOut || !found)
      return unknown(
        "This account's transaction with the same number has gone through. It is probably this one: Activity will show it.",
      );
  }
  return mayBeOut ? unknown(verdict.reason) : no();
};
