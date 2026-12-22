import { bigIntToBytes, bytesToHex, generateAddress } from '@ethereumjs/util';
import MarketData from '@/libs/market-data';
import { soon } from '@/libs/market-data/prices';
import type { Price } from '@/libs/market-data/types';
import { EthereumRawInfo } from '@/types/activity';
import { EvmNetwork } from '../../types/evm-network';
import { decodeCall } from './calls';
import { lookUpToken } from './token-info';
import { DecodedTx } from './types';

const getNativePrice = async (network: EvmNetwork): Promise<Price> => {
  if (!network.coingeckoID) return null;
  const [market] = await new MarketData().getMarketData([network.coingeckoID]);
  return market?.current_price ?? null;
};
const getTokenPrice = async (
  network: EvmNetwork,
  contract: string,
): Promise<Price> => {
  const markets = await new MarketData().getMarketInfoByContracts(
    [contract],
    network.coingeckoPlatform,
  );
  return markets[contract]?.current_price ?? null;
};

/** The USD price of a token, or of the network's coin. Never fails. */
export const getPrice = (
  network: EvmNetwork,
  contract?: string,
): Promise<Price> =>
  (contract
    ? getTokenPrice(network, contract.toLowerCase())
    : getNativePrice(network)
  ).catch(() => null);

const createdContract = ({ from, nonce }: EthereumRawInfo): string => {
  try {
    return bytesToHex(
      generateAddress(
        Buffer.from(from.slice(2), 'hex'),
        bigIntToBytes(BigInt(nonce)),
      ),
    );
  } catch {
    return from;
  }
};

/**
 * What a past transaction moved, for Activity. Reads calls the way the popup
 * does. Never fails, so one odd transaction can't hide the others.
 */
export const decodeTx = async (
  tx: EthereumRawInfo,
  network: EvmNetwork,
): Promise<DecodedTx> => {
  const value = tx.value && tx.value !== '0x' ? tx.value : '0x0';
  const call = decodeCall(tx.data ?? '');
  const isTokenCall =
    call.kind === 'transfer' ||
    call.kind === 'transferFrom' ||
    call.kind === 'approve';
  if (!tx.to || !isTokenCall || BigInt(value) !== 0n)
    return {
      tokenTo: tx.to ?? (tx.contractAddress || createdContract(tx)),
      tokenName: network.currencyName,
      tokenSymbol: network.currencyName,
      tokenImage: network.icon,
      tokenDecimals: network.decimals,
      tokenValue: value,
      currentPriceUSD: await soon(getPrice(network)),
    };

  const token = await lookUpToken(network, tx.to);
  return {
    tokenTo: call.kind === 'approve' ? tx.to : call.to,
    tokenName: token.name,
    tokenSymbol: token.symbol || 'UNKNWN',
    tokenImage: token.icon ?? network.icon,
    tokenDecimals: token.decimals ?? 0,
    tokenValue:
      call.kind === 'approve' ? '0x0' : `0x${call.amount.toString(16)}`,
    // as before, only a listed token is worth a price lookup
    currentPriceUSD: token.isListed
      ? await soon(getPrice(network, tx.to))
      : null,
  };
};
