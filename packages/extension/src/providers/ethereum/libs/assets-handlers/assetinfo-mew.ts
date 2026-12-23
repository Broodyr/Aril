import { AssetsType } from '@/types/provider';
import {
  SupportedNetwork,
  SupportedNetworkNames,
  TokenBalance,
} from './types/tokenbalance-mew';
import { fromBase } from '@enkryptcom/utils';
import { toBN } from 'web3-utils';
import { formatFloatingPointValue } from '@/libs/utils/number-formatter';
import API from '@/providers/ethereum/libs/api';
import { BaseNetwork } from '@/types/base-network';
import { getKnownNetworkTokens } from './token-lists';
import { CoingeckoPlatform, NetworkNames } from '@enkryptcom/types';
import { NATIVE_TOKEN_ADDRESS } from '../common';
import getBlockscoutBalances from './blockscout';
import getTomoBalances from './tomochain';
import getSolBalances from './solanachain';
import { getTokenSymbols, withRealCasing } from '@/libs/token-symbols-state';
import { inTime } from '@/libs/utils/in-time';
import type SolAPI from '@/providers/solana/libs/api';
import { ERC20TokenInfo } from '../../types';

const API_ENPOINT = 'https://tokenbalance.mewapi.io/';
const API_ENPOINT2 = 'https://partners.mewapi.io/balances/';
const CELO_NATIVE_TOKEN_CONTRACT = '0x471ece3750da237f93b8e339c536989b8978a438';

const supportedNetworks: Record<SupportedNetworkNames, SupportedNetwork> = {
  [NetworkNames.Binance]: {
    tbName: 'bsc',
    cgPlatform: CoingeckoPlatform.Binance,
  },
  [NetworkNames.Ethereum]: {
    tbName: 'eth',
    cgPlatform: CoingeckoPlatform.Ethereum,
  },
  [NetworkNames.Matic]: {
    tbName: 'matic',
    cgPlatform: CoingeckoPlatform.Matic,
  },
  [NetworkNames.AstarEVM]: {
    tbName: 'astar',
    cgPlatform: CoingeckoPlatform.Astar,
  },
  [NetworkNames.Optimism]: {
    tbName: 'op',
    cgPlatform: CoingeckoPlatform.Optimism,
  },
  [NetworkNames.Rootstock]: {
    cgPlatform: CoingeckoPlatform.Rootstock,
    bsEndpoint: true,
  },
  [NetworkNames.Arbitrum]: {
    tbName: 'arb',
    cgPlatform: CoingeckoPlatform.Arbitrum,
  },
  [NetworkNames.ArbitrumNova]: {
    tbName: 'nova',
    cgPlatform: CoingeckoPlatform.ArbitrumNova,
  },
  [NetworkNames.Gnosis]: {
    tbName: 'xdai',
    cgPlatform: CoingeckoPlatform.Gnosis,
  },
  [NetworkNames.Avalanche]: {
    tbName: 'avax',
    cgPlatform: CoingeckoPlatform.Avalanche,
  },
  [NetworkNames.Aurora]: {
    tbName: 'aurora',
    cgPlatform: CoingeckoPlatform.Aurora,
  },
  [NetworkNames.ZkSync]: {
    tbName: 'era',
    cgPlatform: CoingeckoPlatform.Zksync,
  },
  [NetworkNames.Celo]: {
    tbName: 'celo',
    cgPlatform: CoingeckoPlatform.Celo,
  },
  [NetworkNames.TomoChain]: {
    tbName: '',
    cgPlatform: CoingeckoPlatform.TomoChain,
  },
  [NetworkNames.Shibarium]: {
    tbName: 'shib',
    cgPlatform: CoingeckoPlatform.Shibarium,
  },
  [NetworkNames.Base]: {
    tbName: 'base',
    cgPlatform: CoingeckoPlatform.Base,
  },
  [NetworkNames.SyscoinNEVM]: {
    cgPlatform: CoingeckoPlatform.Syscoin,
    bsEndpoint: true,
  },
  [NetworkNames.Rollux]: {
    cgPlatform: CoingeckoPlatform.Rollux,
    bsEndpoint: true,
  },
  [NetworkNames.Sonic]: {
    tbName: 'sonic',
    cgPlatform: CoingeckoPlatform.Sonic,
  },
  [NetworkNames.Telos]: {
    tbName: 'tlos',
    cgPlatform: CoingeckoPlatform.Telos,
  },
  [NetworkNames.Blast]: {
    tbName: 'blast',
    cgPlatform: CoingeckoPlatform.Blast,
  },
  [NetworkNames.Linea]: {
    tbName: 'linea',
    cgPlatform: CoingeckoPlatform.Linea,
  },
  [NetworkNames.MantaPacific]: {
    tbName: 'manta',
    cgPlatform: CoingeckoPlatform.MantaPacific,
  },
  [NetworkNames.Mode]: {
    tbName: 'mode',
    cgPlatform: CoingeckoPlatform.Mode,
  },
  [NetworkNames.OpBNB]: {
    tbName: 'opbnb',
    cgPlatform: CoingeckoPlatform.OpBNB,
  },
  [NetworkNames.Scroll]: {
    tbName: 'scrl',
    cgPlatform: CoingeckoPlatform.Scroll,
  },
  [NetworkNames.ImmutableZkevm]: {
    tbName: 'itze',
    cgPlatform: CoingeckoPlatform.ImmutableZkevm,
  },
  [NetworkNames.Solana]: {
    tbName: '',
    cgPlatform: CoingeckoPlatform.Solana,
  },
  [NetworkNames.Gravity]: {
    tbName: 'gravity',
    cgPlatform: CoingeckoPlatform.Gravity,
  },
  [NetworkNames.Abstract]: {
    tbName: 'abs',
    cgPlatform: CoingeckoPlatform.Abstract,
  },
  [NetworkNames.Story]: {
    tbName: 'story',
    cgPlatform: CoingeckoPlatform.Story,
  },
  [NetworkNames.Ink]: {
    tbName: 'ink',
    cgPlatform: CoingeckoPlatform.Ink,
  },
  [NetworkNames.Bera]: {
    tbName: 'bera',
    cgPlatform: CoingeckoPlatform.Berachain,
  },
  [NetworkNames.Unichain]: {
    tbName: 'uni',
    cgPlatform: CoingeckoPlatform.Unichain,
  },
  [NetworkNames.Conflux]: {
    tbName: 'cfx',
    cgPlatform: CoingeckoPlatform.Conflux,
  },
  [NetworkNames.CoreDAO]: {
    tbName: 'core',
    cgPlatform: CoingeckoPlatform.CoreDAO,
  },
};

const getTokens = (
  network: BaseNetwork,
  address: string,
): Promise<TokenBalance[]> => {
  const chain = network.name as SupportedNetworkNames;
  if (chain === NetworkNames.TomoChain) {
    return getTomoBalances(chain, address);
  } else if (chain === NetworkNames.Solana) {
    return getSolBalances(network, address);
  } else if (supportedNetworks[chain].bsEndpoint) {
    return getBlockscoutBalances(chain, address);
  }
  let url = '';
  if (chain === NetworkNames.Ethereum || chain === NetworkNames.Binance)
    url = `${API_ENPOINT}${supportedNetworks[chain].tbName}?address=${address}&platform=enkrypt&type=internal`;
  else
    url = `${API_ENPOINT2}${supportedNetworks[chain].tbName}/${address}?platform=enkrypt&type=internal`;
  return fetch(url)
    .then(res => res.json())
    .then((json: any) => {
      if (json.error)
        return Promise.reject(
          `TOKENBALANCE-MEW: ${JSON.stringify(json.error)}`,
        );
      else {
        const isNativeAvailable = json.result.length
          ? json.result.find((i: any) => i.contract === NATIVE_TOKEN_ADDRESS)
          : false;
        if (!json.result.length || !isNativeAvailable) {
          json.result.push({
            contract: NATIVE_TOKEN_ADDRESS,
            balance: '0x0',
          });
        }
        // Fork: on Celo this "token" is the native coin, so its balance counted
        // twice, and a Max on it reverted: the fee comes out of the same coins.
        return (json.result as TokenBalance[]).filter(
          token =>
            chain !== NetworkNames.Celo ||
            token.contract.toLowerCase() !== CELO_NATIVE_TOKEN_CONTRACT,
        );
      }
    });
};

/** How long the coin and its tokens wait for what the node says about tokens. */
const NODE_PATIENCE = 10_000;
const orNull = <T>(lookup: Promise<T>): Promise<T | null> =>
  inTime(lookup, NODE_PATIENCE, 'No answer about a token').catch(() => null);

/** The tokens the public list doesn't have, in their contracts' own words. Null
 * for one the node says nothing about: without its decimals, what is held of it
 * can't be shown. */
const lookUpUnlisted = async (
  network: BaseNetwork,
  contracts: string[],
): Promise<(ERC20TokenInfo | null)[]> => {
  if (!contracts.length || !network.api) return [];
  const api = await network.api();
  if (network.name !== NetworkNames.Solana)
    return Promise.all(
      contracts.map(t => orNull((api as API).getTokenInfo(t))),
    );
  // Fork: Solana asks for all of them in one request; a mint with no metadata
  // is still listed, by its address, rather than dropped.
  const found = await orNull((api as SolAPI).getTokenInfoBatch(contracts));
  if (!found) return [];
  return contracts.map(m => {
    const info = found[m];
    if (!info) return null;
    // A token calling itself SOL (spam) is shown by its address.
    const borrowsNative =
      info.symbol.toLowerCase() === network.currencyName.toLowerCase();
    if (info.symbol && !borrowsNative) return info;
    return {
      ...info,
      name: 'Unknown token',
      symbol: `${m.slice(0, 4)}…${m.slice(-4)}`,
    };
  });
};

/** The listed tokens' symbols as their contracts write them. The list has them
 * all in one case. */
const lookUpSymbols = async (
  network: BaseNetwork,
  contracts: string[],
): Promise<Record<string, string>> => {
  if (!network.api) return {};
  // Fork: Solana takes them from the mints' metadata, all in one request, and
  // its mints are case-sensitive. A failed lookup never fails the balances.
  try {
    const api = await network.api();
    if (network.name !== NetworkNames.Solana)
      return await getTokenSymbols(network.name, contracts, contract =>
        (api as API)
          .getTokenInfo(contract)
          .then(t => (t.symbol === 'UNKNWN' ? undefined : t.symbol)),
      );
    return await getTokenSymbols(
      network.name,
      contracts,
      async () => undefined,
      {
        caseSensitive: true,
        lookupMany: mints =>
          (api as SolAPI)
            .getTokenInfoBatch(mints)
            .then(found =>
              Object.fromEntries(
                mints.map(m => [m, found[m]?.symbol || undefined]),
              ),
            ),
      },
    );
  } catch {
    return {};
  }
};

/**
 * An account's coin and tokens. Prices aren't asked for here: a token is
 * listed by what the public token list or its contract says about it, and
 * `market` says where its price can be found.
 */
export default (
  network: BaseNetwork,
  address: string,
): Promise<AssetsType[]> => {
  if (!Object.keys(supportedNetworks).includes(network.name))
    throw new Error('TOKENBALANCE-MEW: network not supported');
  const { cgPlatform } =
    supportedNetworks[network.name as SupportedNetworkNames];
  const listKey = (contract: string) =>
    network.name === NetworkNames.Solana ? contract : contract.toLowerCase();
  return getTokens(network, address).then(async balances => {
    const native = balances.find(b => b.contract === NATIVE_TOKEN_ADDRESS);
    if (!native) throw new Error("The answer doesn't have the coin's balance");
    const tokens = [
      ...new Map(
        balances.filter(b => b !== native).map(b => [b.contract, b]),
      ).values(),
    ];
    const amounts = (balance: string, decimals: number) => ({
      balance: toBN(balance).toString(),
      balancef: formatFloatingPointValue(fromBase(balance, decimals)).value,
      decimals,
    });

    const known = await getKnownNetworkTokens(network.name);
    const listed = tokens.filter(t => known[listKey(t.contract)]);
    const unlisted = tokens.filter(t => !known[listKey(t.contract)]);
    const [symbols, unlistedInfo] = await Promise.all([
      orNull(
        lookUpSymbols(
          network,
          listed.map(t => t.contract),
        ),
      ),
      lookUpUnlisted(
        network,
        unlisted.map(t => t.contract),
      ),
    ]);

    const assets: AssetsType[] = [
      {
        ...amounts(native.balance, network.decimals),
        icon: network.icon,
        name: network.currencyNameLong,
        symbol: network.currencyName,
        contract: NATIVE_TOKEN_ADDRESS,
        market: network.coingeckoID ? { id: network.coingeckoID } : undefined,
        hasMarketIcon: true,
      },
    ];
    const toToken = (
      { contract, balance }: TokenBalance,
      info: { name: string; symbol: string; decimals: number; icon?: string },
    ): AssetsType => ({
      ...amounts(balance, info.decimals),
      icon: info.icon || network.icon,
      name: info.name,
      symbol: info.symbol,
      contract,
      market: cgPlatform && { platform: cgPlatform, contract },
      hasMarketIcon: true,
    });
    listed.forEach(token => {
      const key = listKey(token.contract);
      const { name, symbol, decimals, logoURI } = known[key];
      assets.push(
        toToken(token, {
          name,
          symbol: withRealCasing(symbol, symbols?.[key]), // Fork: real casing
          decimals,
          icon: logoURI,
        }),
      );
    });
    unlisted.forEach((token, idx) => {
      const info = unlistedInfo[idx];
      if (info && info.symbol !== 'UNKNWN') assets.push(toToken(token, info));
    });
    return assets;
  });
};
