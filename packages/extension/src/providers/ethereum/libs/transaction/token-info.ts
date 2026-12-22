import { fromBase } from '@enkryptcom/utils';
import { BigNumber } from 'bignumber.js';
import { showHidden } from '@/libs/signing/text';
import type { EvmNetwork } from '../../types/evm-network';
import type EvmApi from '../api';
import { getKnownNetworkTokens } from '../assets-handlers/token-lists';

export interface TokenInfo {
  contract: string;
  name: string;
  symbol: string;
  /** undefined: unknown, so amounts can only be given in raw units */
  decimals?: number;
  icon?: string;
  /** on the public token list, not only in the contract's own words */
  isListed: boolean;
}

export type TokenLookup = (contract: string) => Promise<TokenInfo>;

const LOOKUP_TIMEOUT = 10_000;
const inTime = <T>(promise: Promise<T>): Promise<T | undefined> => {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    promise.catch(() => undefined),
    new Promise<undefined>(resolve => {
      timer = setTimeout(() => resolve(undefined), LOOKUP_TIMEOUT);
    }),
  ]).finally(() => clearTimeout(timer));
};
const areDecimals = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 255;

/** Never fails: a token that can't be looked up is an unknown one. */
export const lookUpToken = async (
  network: EvmNetwork,
  contract: string,
): Promise<TokenInfo> => {
  const listed = (await inTime(getKnownNetworkTokens(network.name)))?.[
    contract.toLowerCase()
  ];
  if (listed && areDecimals(listed.decimals))
    return {
      contract,
      name: showHidden(listed.name),
      symbol: showHidden(listed.symbol),
      decimals: listed.decimals,
      icon: listed.logoURI,
      isListed: true,
    };
  const own = await inTime(
    (async () => ((await network.api()) as EvmApi).getTokenInfo(contract))(),
  );
  // what getTokenInfo says when the contract has no answer
  if (!own || own.symbol === 'UNKNWN' || !areDecimals(own.decimals))
    return {
      contract,
      name: 'Unknown token',
      symbol: '',
      isListed: false,
    };
  return {
    contract,
    name: showHidden(own.name),
    symbol: showHidden(own.symbol),
    decimals: own.decimals,
    isListed: false,
  };
};

/** The exact amount, never rounded. */
export const formatUnits = (amount: bigint, decimals: number): string =>
  new BigNumber(fromBase(amount.toString(), decimals)).toFormat();

export interface TokenAmount {
  value: string;
  /** the symbol, or what the number counts */
  unit: string;
}
export const describeAmount = (
  amount: bigint,
  { decimals, symbol }: Pick<TokenInfo, 'decimals' | 'symbol'>,
): TokenAmount =>
  decimals === undefined
    ? {
        value: formatUnits(amount, 0),
        unit: 'raw units of an unknown token (or the number of an NFT)',
      }
    : { value: formatUnits(amount, decimals), unit: symbol };
