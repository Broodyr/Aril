import Web3 from 'web3-eth';
import type EthereumProvider from '..';
import { invalidParams, SiteMethod } from '@/libs/dapp-gate';
import { asList, asObject, asText } from '@/libs/dapp-gate/params';
import { getCustomError } from '@/libs/error';
import { findNetworkByChainId, switchSiteNetwork } from '../libs/site-network';
import { isActiveChainId, toHexChainId } from '../libs/transaction/chain-id';
import { ErrorCodes } from '../types';
import { CustomEvmNetworkOptions } from '../types/custom-evm-network';

interface AddEthereumChainPayload {
  chainId: string;
  chainName: string;
  nativeCurrency: {
    name: string;
    symbol: string;
    decimals: number;
  };
  rpcUrls: string[];
  blockExplorerUrls?: string[];
}

const RPC_TIMEOUT = 15_000;

const networkChainId = async (rpc: string): Promise<`0x${string}` | null> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const chainId = await Promise.race([
      new Web3(rpc).getChainId(),
      new Promise<undefined>(resolve => {
        timer = setTimeout(() => resolve(undefined), RPC_TIMEOUT);
      }),
    ]);
    return chainId ? toHexChainId(chainId) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
};

/** What the popup shows and saves for a network the wallet doesn't have. */
const toNetworkOptions = async (
  method: string,
  params: Partial<AddEthereumChainPayload>,
): Promise<CustomEvmNetworkOptions> => {
  let currency: AddEthereumChainPayload['nativeCurrency'];
  let node: string;
  let nameLong: string;
  let explorer: string | undefined;
  try {
    currency = asObject(params.nativeCurrency, 'nativeCurrency');
    asText(currency.symbol, 'nativeCurrency.symbol');
    node = asText(asList(params.rpcUrls)[0], 'rpcUrls');
    nameLong = asText(params.chainName, 'chainName');
    const [url] = asList(params.blockExplorerUrls);
    explorer = url ? asText(url, 'blockExplorerUrls') : undefined;
  } catch (e) {
    throw invalidParams(method, e);
  }
  const chainID = await networkChainId(node);
  if (chainID === null)
    throw getCustomError(
      'Cannot add custom network, RPC not responding',
      ErrorCodes.internal,
    );
  // The popup, the wallet and every signature go by the server's chain ID, so
  // it has to be the one that was asked for.
  if (!isActiveChainId(params.chainId, chainID))
    throw invalidParams(
      method,
      `the server at rpcUrls has chain ID ${BigInt(chainID)}, not ${params.chainId}`,
    );
  const options: CustomEvmNetworkOptions = {
    name: currency.symbol,
    node,
    name_long: nameLong,
    chainID,
    currencyName: currency.symbol,
    currencyNameLong: currency.name || currency.symbol,
  };
  if (explorer) {
    const base = explorer.endsWith('/') ? explorer : `${explorer}/`;
    options.blockExplorerTX = `${base}tx/[[txHash]]`;
    options.blockExplorerAddr = `${base}address/[[address]]`;
  }
  return options;
};

const method: SiteMethod<EthereumProvider, Partial<AddEthereumChainPayload>> = {
  names: ['wallet_addEthereumChain'],
  // A network the wallet has is switched to without a popup.
  needs: async ({ chainId }) =>
    (await findNetworkByChainId(chainId)) ? 'site' : 'nothing',
  parse: params => {
    const chain = asObject<Partial<AddEthereumChainPayload>>(
      asList(params, 1)[0],
      'chain',
    );
    if (!chain.chainId) throw new Error('chainId');
    return chain;
  },
  run: async ({ provider, method, params, site, popup }) => {
    let network = await findNetworkByChainId(params.chainId);
    if (!network) {
      const options = await toNetworkOptions(method, params);
      await popup(
        provider.UIRoutes.walletAddEthereumChain,
        [JSON.stringify(options)],
        { unlock: false },
      );
      network = await findNetworkByChainId(options.chainID);
      if (!network) throw new Error(`${method}: the network wasn't added`);
    }
    await switchSiteNetwork(provider, network, site.origin);
    return null;
  },
};
export default method;
