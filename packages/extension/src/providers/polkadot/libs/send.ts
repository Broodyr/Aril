import type { ApiPromise } from '@polkadot/api';
import type { Call } from '@polkadot/types/interfaces';
import type {
  SendQuestion,
  SendView,
} from '@/providers/common/libs/send/send-state';
import { fromBase } from '@enkryptcom/utils';
import { toBN } from 'web3-utils';
import { SubstrateNativeToken } from '../types/substrate-native-token';
import type { SubstrateNetwork } from '../types/substrate-network';
import type { SubstrateToken } from '../types/substrate-token';
import { foreignFormat } from './address';
import { connected } from './connected';
import {
  canPayFee,
  getChainExistentialDeposit,
  getSendAllAmount,
  getSpendable,
  parseAccountInfo,
  SubstrateAccountInfo,
} from './transferable';

// Fork: what a send on a Substrate chain comes to. The call that is built while
// the form is filled in, and priced by the chain, is the one that is confirmed
// and signed. Max of the network's coin is a call of its own ("transfer
// everything") without an amount in it: what it moves depends only on the
// account that signs it, so it never outlives a change of the account.

export interface SubstrateTerms {
  /** the encoded call */
  call: `0x${string}`;
  /** what it moves, in base units; worked out for the coin's Max */
  amount: bigint;
  fee: bigint;
  /** the sender's account: locks, minimum and fees depend on it */
  account: SubstrateAccountInfo;
  /** the least an account can hold */
  existentialDeposit: bigint;
  /** what the recipient has of the coin; undefined without a recipient */
  recipientHas?: bigint;
}

/** By its class: any asset can copy the coin's name and symbol. */
export const isCoin = (token: unknown): boolean =>
  token instanceof SubstrateNativeToken;

/** What a send of a token can move: an ORML token's locks count in its balance. */
const spendableOf = (token: SubstrateToken): bigint =>
  BigInt(token.spendable ?? token.balance ?? 0);

const big = (value: { toString(): string }) => BigInt(value.toString());

/** An account's tokens that aren't empty, the coin first. */
export const loadTokens = async (
  network: SubstrateNetwork,
  address: string,
): Promise<SubstrateToken[]> => {
  const api = await connected(network);
  const tokens = (await network.getAllTokens(address)) as SubstrateToken[];
  await Promise.all(
    tokens
      .filter(token => !token.balance)
      .map(token => token.getLatestUserBalance(api, address)),
  );
  const held = tokens.filter(token => BigInt(token.balance ?? 0) > 0n);
  // the coin pays the fee of every send, so it is there even if it is empty
  return held.includes(tokens[0]) ? held : [tokens[0], ...held];
};

export const prepareSend = async (
  network: SubstrateNetwork,
  { from, to, token, amount }: SendQuestion<SubstrateToken>,
): Promise<SubstrateTerms> => {
  const api = await connected(network);
  const existentialDeposit = getChainExistentialDeposit(
    api,
    network.existentialDeposit!,
  );
  const isMax = amount === 'max';
  const entered = isMax ? spendableOf(token) : (amount ?? 0n);
  const [account, recipient, extrinsic] = await Promise.all([
    api.query.system.account(from).then(parseAccountInfo),
    to ? (api.query.system.account(to) as Promise<any>) : undefined,
    token.send(
      api,
      to ?? from,
      entered.toString(),
      isMax ? { type: 'all' } : undefined,
    ),
  ]);
  const { partialFee } = await extrinsic.paymentInfo(from);
  const fee = partialFee.toBigInt();
  return {
    call: extrinsic.method.toHex(),
    amount:
      isMax && isCoin(token)
        ? big(
            getSendAllAmount(account, existentialDeposit, toBN(fee.toString())),
          )
        : entered,
    fee,
    account,
    existentialDeposit: big(existentialDeposit),
    recipientHas: recipient && big(recipient.data.free),
  };
};

export type SubstrateProblem =
  | { kind: 'text'; text: string }
  /** the rest of the balance would be lost */
  | { kind: 'leavesTooLittle'; minimum: string }
  /** the recipient has less than an account must hold */
  | { kind: 'recipientTooLow'; minimum: string }
  | { kind: 'noFee'; minimum: string };

export interface SubstratePlan {
  amount?: bigint;
  fee?: bigint;
  problems: SubstrateProblem[];
  /** what the user has to agree to first */
  warning: string;
  hasEnough: boolean;
  canSend: boolean;
}

export const planSend = (
  view: SendView<SubstrateToken, SubstrateTerms>,
  network: Pick<
    SubstrateNetwork,
    | 'decimals'
    | 'currencyName'
    | 'existentialDeposit'
    | 'prefix'
    | 'name_long'
    | 'displayAddress'
  >,
): SubstratePlan => {
  const { token, terms, isMax, entered, recipient, isComplete } = view;
  const amount = isMax ? terms?.amount : entered.base;
  const fee = terms?.fee;
  const problems: SubstrateProblem[] = [];
  const say = (text: string) => text && problems.push({ kind: 'text', text });
  const warning = recipient.address
    ? foreignFormat(recipient.address, network)
    : '';
  if (!token)
    return { amount, fee, problems, warning, hasEnough: false, canSend: false };
  const native = isCoin(token);
  const coinDeposit =
    terms?.existentialDeposit ?? big(network.existentialDeposit ?? 0);
  const minimumOfCoin = `${fromBase(coinDeposit.toString(), network.decimals)} ${network.currencyName}`;
  const deposit = native ? coinDeposit : big(token.existentialDeposit ?? 0);
  const balance = native
    ? terms
      ? big(getSpendable(terms.account))
      : BigInt(token.balance ?? 0)
    : spendableOf(token);

  if (!isMax) say(entered.error ?? '');
  if (amount !== undefined) {
    if (amount === 0n) say(isMax ? 'Not enough balance.' : 'Invalid amount.');
    else if (amount > balance) say('Not enough balance.');
    // Below the minimum an account's rest is lost. Max is meant to empty it.
    else if (
      !isMax &&
      (balance - amount <= deposit ||
        // the fee is paid in the coin, so it only counts against the coin
        (native && balance - amount - (fee ?? 0n) < deposit))
    )
      problems.push({
        kind: 'leavesTooLittle',
        minimum: native
          ? minimumOfCoin
          : `${fromBase(deposit.toString(), token.decimals)} ${token.symbol}`,
      });
  }
  if (terms) {
    const { recipientHas, account } = terms;
    if (
      recipientHas !== undefined &&
      recipientHas < coinDeposit &&
      !(native && (amount ?? 0n) >= coinDeposit)
    )
      problems.push({ kind: 'recipientTooLow', minimum: minimumOfCoin });
    // Every send's fee is paid in the coin, keeping locks and the minimum.
    if (
      !canPayFee(
        account,
        toBN(coinDeposit.toString()),
        toBN(terms.fee.toString()),
      ) &&
      !problems.some(({ kind }) => kind === 'leavesTooLittle')
    )
      problems.push({ kind: 'noFee', minimum: minimumOfCoin });
  }
  say(recipient.problem);
  if (isComplete && view.termsError)
    say(`Couldn't get the network fee or your balance: ${view.termsError}`);
  return {
    amount,
    fee,
    problems,
    warning,
    hasEnough: !!amount && amount <= balance,
    canSend: isComplete && !!terms && !!amount && !problems.length,
  };
};

export interface ReadCall {
  /** the recipient's account ID */
  to: string;
  /** undefined: everything the account can move */
  amount?: bigint;
  /** the network's own coin, or else which token */
  token?: string;
}

/** What an encoded call sends, read with the chain's own rules. */
export const readCall = (api: ApiPromise, encoded: string): ReadCall => {
  const call = api.registry.createType('Call', encoded) as Call;
  if (call.toHex() !== encoded.toLowerCase())
    throw new Error("This call can't be read exactly");
  const args: Record<string, any> = Object.fromEntries(
    call.meta.fields.map((field, i) => [
      field.name.unwrapOr(i).toString(),
      call.args[i],
    ]),
  );
  const target = args.dest ?? args.target;
  const id = target?.type === 'Id' ? target.inner : target;
  const to = id?.toHex?.();
  if (!/^0x[0-9a-f]{64}$/.test(to ?? ''))
    throw new Error("This call doesn't name a recipient");
  const token = args.id ?? args.currencyId ?? args.currency_id;
  switch (`${call.section}.${call.method}`) {
    case 'balances.transferKeepAlive':
      return { to, amount: args.value.toBigInt() };
    case 'balances.transferAll':
      return { to };
    case 'assets.transfer':
    case 'assets.transferKeepAlive':
    case 'currencies.transfer':
    case 'tokens.transfer':
      return {
        to,
        amount: args.amount.toBigInt(),
        token: JSON.stringify(token.toJSON()),
      };
    default:
      throw new Error("This call isn't a send");
  }
};

/** What sending everything from an account comes to now, after the fee. */
export const readSendAll = async (
  api: ApiPromise,
  network: Pick<SubstrateNetwork, 'existentialDeposit'>,
  from: string,
  fee: bigint,
): Promise<bigint> =>
  big(
    getSendAllAmount(
      parseAccountInfo(await api.query.system.account(from)),
      getChainExistentialDeposit(api, network.existentialDeposit!),
      toBN(fee.toString()),
    ),
  );
