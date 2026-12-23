import { TokensState } from '@/libs/tokens-state';
import { CustomErc20Token, TokenType } from '@/libs/tokens-state/types';
import { formatFloatingPointValue } from '@/libs/utils/number-formatter';
import { fromBase } from '@enkryptcom/utils';
import { Activity } from '@/types/activity';
import { BaseNetwork } from '@/types/base-network';
import { BaseToken } from '@/types/base-token';
import { AssetsType, ProviderName } from '@/types/provider';
import { CoingeckoPlatform, NetworkNames, SignerType } from '@enkryptcom/types';
import { toChecksumAddress } from '@ethereumjs/util';
import { isAddress } from 'web3-utils';
import API from '../libs/api';
import createIcon from '../libs/blockies';
import { NATIVE_TOKEN_ADDRESS } from '../libs/common';
import { Erc20Token, Erc20TokenOptions } from './erc20-token';
import { BNType } from '@/providers/common/types';
import type { MarketRef } from '@/libs/market-data/types';
import { inTime } from '@/libs/utils/in-time';

/** How long an account's assets may take, and the balance of one added token. */
const ASSETS_PATIENCE = 30_000;
const TOKEN_PATIENCE = 10_000;

export interface EvmNetworkOptions {
  name: NetworkNames;
  name_long: string;
  homePage: string;
  blockExplorerTX: string;
  blockExplorerAddr: string;
  chainID: `0x${string}`;
  isTestNetwork: boolean;
  currencyName: string;
  currencyNameLong: string;
  node: string;
  icon: string;
  buyLink?: string | undefined;
  coingeckoID?: string;
  coingeckoPlatform?: CoingeckoPlatform;
  basePath?: string;
  assetsInfoHandler?: (
    network: BaseNetwork,
    address: string,
  ) => Promise<AssetsType[]>;
  activityHandler: (
    network: BaseNetwork,
    address: string,
  ) => Promise<Activity[]>;
  customTokens?: boolean;
  displayAddress?: (address: string, chainId?: BNType) => string;
  isAddress?: (address: string, chainId?: BNType) => boolean;
  uriScheme?: string;
}

export class EvmNetwork extends BaseNetwork {
  public chainID: `0x${string}`;

  private assetsInfoHandler?: (
    network: BaseNetwork,
    address: string,
  ) => Promise<AssetsType[]>;

  private activityHandler: (
    network: BaseNetwork,
    address: string,
  ) => Promise<Activity[]>;

  public assets: Erc20Token[] = [];

  public isAddress: (address: string, chainId?: BNType) => boolean;

  constructor(options: EvmNetworkOptions) {
    const api = async () => {
      const api = new API(options.node);
      await api.init();
      return api;
    };

    const baseOptions = {
      signer: [SignerType.secp256k1],
      provider: ProviderName.ethereum,
      displayAddress: options.displayAddress
        ? options.displayAddress
        : (address: string) => toChecksumAddress(address),
      identicon: createIcon,
      basePath: options.basePath ? options.basePath : "m/44'/60'/0'/0",
      decimals: 18,
      api,
      ...options,
    };

    baseOptions.customTokens = baseOptions.customTokens ?? true;
    super(baseOptions);
    this.options = options;

    this.chainID = options.chainID;
    this.assetsInfoHandler = options.assetsInfoHandler;
    this.activityHandler = options.activityHandler;
    this.isAddress = options.isAddress
      ? options.isAddress
      : (address: string) => isAddress(address);
  }

  public async getAllTokens(address: string): Promise<BaseToken[]> {
    const assets = await this.getAllTokenInfo(address);
    return assets.map(token => {
      const bTokenOptions: Erc20TokenOptions = {
        decimals: token.decimals,
        icon: token.icon,
        name: token.name,
        symbol: token.symbol,
        balance: token.balance,
        market: token.market,
        contract: token.contract!,
      };
      return new Erc20Token(bTokenOptions);
    });
  }

  public getAllTokenInfo(address: string): Promise<AssetsType[]> {
    return inTime(
      this.loadAssets(address),
      ASSETS_PATIENCE,
      `No answer from ${this.name_long}`,
    );
  }

  private async loadAssets(address: string): Promise<AssetsType[]> {
    const api = await this.api();
    const tokensState = new TokensState();
    const marketOf = (contract: string): MarketRef | undefined =>
      this.coingeckoPlatform && { platform: this.coingeckoPlatform, contract };

    let assets: AssetsType[] = [];

    if (this.assetsInfoHandler) {
      assets = await this.assetsInfoHandler(this, address);
    } else {
      const balance = await (api as API).getBalance(address);
      const nativeAsset: AssetsType = {
        name: this.currencyNameLong,
        symbol: this.currencyName,
        icon: this.icon,
        balance,
        balancef: formatFloatingPointValue(fromBase(balance, this.decimals))
          .value,
        decimals: this.decimals,
        contract: NATIVE_TOKEN_ADDRESS,
        market: this.coingeckoID ? { id: this.coingeckoID } : undefined,
      };

      await Promise.all(
        this.assets.map(token =>
          token.getLatestUserBalance(api as API, address).then(balance => {
            token.balance = balance;
          }),
        ),
      );

      const assetInfos = this.assets
        .map(token => {
          const assetsType: AssetsType = {
            name: token.name,
            symbol: token.symbol,
            icon: token.icon,
            balance: token.balance!,
            balancef: formatFloatingPointValue(
              fromBase(token.balance!, token.decimals),
            ).value,
            decimals: token.decimals,
            contract: token.contract,
            market: marketOf(token.contract),
          };
          return assetsType;
        })
        .filter(asset => asset.balancef !== '0');

      assets = [nativeAsset, ...assetInfos];
    }
    const customTokens = await tokensState
      .getTokensByNetwork(this.name)
      .then(tokens => {
        const erc20Tokens = tokens.filter(token => {
          if (token.type !== TokenType.ERC20) {
            return false;
          }

          for (const a of assets) {
            if (
              a.contract &&
              (token as CustomErc20Token).address &&
              a.contract.toLowerCase() ===
                (token as CustomErc20Token).address.toLowerCase()
            ) {
              return false;
            }
          }

          return true;
        }) as CustomErc20Token[];

        return erc20Tokens.map(({ name, symbol, address, icon, decimals }) => {
          return new Erc20Token({
            name,
            symbol,
            contract: address,
            icon,
            decimals,
          });
        });
      });

    // One that can't be read is still listed, with "~", and hides nothing else.
    const balances = await Promise.all(
      customTokens.map(token =>
        inTime(
          token.getLatestUserBalance(api as API, address),
          TOKEN_PATIENCE,
          `No balance for ${token.symbol}`,
        ).catch(e => {
          console.error(e);
          return undefined;
        }),
      ),
    );

    const customAssets: AssetsType[] = customTokens.map((token, i) => ({
      name: token.name,
      symbol: token.symbol,
      balance: balances[i] ?? '0',
      balancef:
        balances[i] === undefined
          ? '~'
          : formatFloatingPointValue(fromBase(balances[i], token.decimals))
              .value,
      contract: token.contract,
      decimals: token.decimals,
      icon: token.icon,
      market: balances[i] === undefined ? undefined : marketOf(token.contract),
      hasMarketIcon: true,
    }));

    return [...assets, ...customAssets];
  }
  public getAllActivity(address: string): Promise<Activity[]> {
    return this.activityHandler(this, address);
  }
}
