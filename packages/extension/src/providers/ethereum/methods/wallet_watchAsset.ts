import type EthereumProvider from '..';
import { DappMethod, GateContext } from '@/libs/dapp-gate';
import { asObject } from '@/libs/dapp-gate/params';
import DomainState from '@/libs/domain-state';
import MarketData from '@/libs/market-data';
import { soon } from '@/libs/market-data/prices';
import { CustomErc20Token, TokenType } from '@/libs/tokens-state/types';
import { isValidAddress } from '@ethereumjs/util';
import API from '../libs/api';
import { Erc20Token } from '../types/erc20-token';

interface WatchAssetParams {
  type?: string;
  options?: {
    address?: `0x${string}`;
    symbol?: string;
    decimals?: number;
    image?: string;
  };
}

enum AddAssetType {
  ERC20 = 'ERC20',
}

const watchAsset = async (
  {
    provider,
    network,
    site,
    popup,
  }: GateContext<EthereumProvider, `0x${string}`>,
  contractAddress: `0x${string}`,
): Promise<boolean> => {
  const selectedAddress = await new DomainState().getSelectedAddress(
    site.origin,
  );

  const api = await network.api();

  const tokenInfo = await (api as API).getTokenInfo(contractAddress);
  // Fork: a failed lookup reports 18 decimals; saving that would show the
  // token's balance and amounts wrongly from then on.
  if (tokenInfo.symbol === 'UNKNWN')
    throw new Error("wallet_watchAsset: couldn't read the token's details");

  let balance = '';

  // only for its picture
  const market = (
    await soon(
      new MarketData().getMarketInfoByContracts(
        [contractAddress],
        network.coingeckoPlatform,
      ),
    )
  )?.[contractAddress];

  let icon = network.icon;
  let coingeckoID: string | undefined;

  if (market) {
    icon = market.image || icon;
    coingeckoID = market.id;
  }

  const customToken: CustomErc20Token = {
    type: TokenType.ERC20,
    name: tokenInfo.name,
    symbol: tokenInfo.symbol,
    decimals: tokenInfo.decimals,
    icon,
    coingeckoID,
    address: contractAddress,
  };

  if (tokenInfo.name !== 'Unknown' && selectedAddress) {
    const erc20Token = new Erc20Token({
      name: tokenInfo.name,
      symbol: tokenInfo.symbol,
      decimals: tokenInfo.decimals,
      icon,
      coingeckoID,
      contract: contractAddress,
    });

    try {
      const latestBalance = await erc20Token.getLatestUserBalance(
        api as API,
        selectedAddress,
      );

      balance = latestBalance;
    } catch {
      // Balance defaults to ""
    }
  }

  return popup(provider.UIRoutes.walletWatchAsset, [
    customToken,
    balance,
    selectedAddress,
    network.name,
  ]);
};

const method: DappMethod<EthereumProvider, `0x${string}`> = {
  names: ['wallet_watchAsset'],
  // only adds a token to the wallet's list, and asks first
  needs: 'nothing',
  parse: value => {
    const { type, options } = asObject<WatchAssetParams>(value, 'params');
    const address = options?.address;
    if (type !== AddAssetType.ERC20)
      throw new Error(`token type ${type} is not supported`);
    if (!address || !isValidAddress(address))
      throw new Error('contract address');
    return address;
  },
  run: context => watchAsset(context, context.params),
};
export default method;
