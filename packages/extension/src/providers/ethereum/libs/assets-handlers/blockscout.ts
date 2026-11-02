import { SupportedNetworkNames, TokenBalance } from './types/tokenbalance-mew';
import { NetworkEndpoints } from '@/providers/ethereum/libs/activity-handlers/providers/etherscan/configs';
import { NATIVE_TOKEN_ADDRESS } from '../common';
import { numberToHex } from 'web3-utils';

interface TokenBalanceType {
  token: string;
  quantity: string;
  error?: unknown;
}

interface TokenResponseItem {
  token: {
    address_hash: string;
    decimals: string;
    name: string;
    symbol: string;
  };
  value: string;
}

interface TokenResponse {
  items: TokenResponseItem[];
}

const getBlockscoutBalances = (
  chain: SupportedNetworkNames,
  address: string,
): Promise<TokenBalance[]> => {
  const encodedAddress = encodeURIComponent(address);
  const nativeTokenUrl = `${NetworkEndpoints[chain].replace('api?', '')}api/v2/addresses/${encodedAddress}`;
  const tokenBalancesUrl = `${NetworkEndpoints[chain].replace('api?', '')}api/v2/addresses/${encodedAddress}/tokens?type=ERC-20`;

  // Fork: a failed lookup rejects, so it shows as an error instead of a
  // balance of 0. An address the explorer has never seen is an answer, not a
  // failure: some instances return it with `coin_balance: null`, others as a
  // 404 "Not found"; both mean 0.
  const getJSON = (url: string, unseen: unknown) =>
    fetch(url).then(async res => {
      const json = await res.json().catch(() => null);
      if (res.ok) return json;
      if (res.status === 404 && json?.message === 'Not found') return unseen;
      return Promise.reject(`Blockscout: HTTP ${res.status}`);
    });

  return Promise.all([
    getJSON(nativeTokenUrl, { coin_balance: null }),
    getJSON(tokenBalancesUrl, { items: [] }),
  ]).then(([nativeResponse, tokenResponse]: [any, TokenResponse]) => {
    if (nativeResponse?.coin_balance === null)
      nativeResponse = { ...nativeResponse, coin_balance: '0' };
    if (!nativeResponse?.coin_balance || !tokenResponse?.items) {
      return Promise.reject('Error fetching balance data');
    }

    if (Number.isNaN(Number(nativeResponse.coin_balance))) {
      return Promise.reject('Invalid native token balance');
    }

    // Map native token balance
    const nativeBalance: TokenBalanceType = {
      token: NATIVE_TOKEN_ADDRESS,
      quantity: nativeResponse.coin_balance,
    };

    // Map token balances
    const tokenBalances: TokenBalanceType[] = Array.isArray(
      tokenResponse?.items,
    )
      ? tokenResponse.items
          .filter(
            item =>
              item?.token?.address_hash &&
              typeof item.token.address_hash === 'string' &&
              item.value !== undefined,
          )
          .map(item => ({
            token: item.token.address_hash.toLowerCase(),
            quantity: item.value,
          }))
      : [];

    // Merge native token and token balances
    const allBalances = [nativeBalance, ...tokenBalances];

    // Convert to TokenBalance format
    return allBalances.map(tb => ({
      contract: tb.token,
      balance: numberToHex(tb.quantity), // Convert to hex format
    }));
  });
};

export default getBlockscoutBalances;
