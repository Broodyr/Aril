import type { InjectedProvider as EthereumProvider } from '../providers/ethereum/types';
import type { InjectedProvider as PolkadotProvider } from '@/providers/polkadot/types';
import type { InjectedProvider as BitcoinProvider } from '@/providers/bitcoin/types';
import type { InjectedProvider as SolanaProvider } from '@/providers/solana/types';
import EventEmitter from 'eventemitter3';
import {
  MiddlewareFunction,
  NetworkNames,
  OnMessageResponse,
  RPCRequestType,
  SignerType,
} from '@enkryptcom/types';
import { RouteRecordRaw } from 'vue-router';
import PublicKeyRing from '@/libs/keyring/public-keyring';
import { RoutesType } from './ui';
import { BaseNetwork } from './base-network';
import { BaseToken } from './base-token';
import type { MarketRef, Price } from '@/libs/market-data/types';
import {
  BTCRawInfo,
  EthereumRawInfo,
  SubscanExtrinsicInfo,
  SOLRawInfo,
} from './activity';

export enum ProviderName {
  enkrypt = 'enkrypt',
  ethereum = 'ethereum',
  bitcoin = 'bitcoin',
  polkadot = 'polkadot',
  solana = 'solana',
}
// Resetting the wallet clears every namespace listed here, so the names of
// deleted features stay: an older version may have stored something in them.
export enum InternalStorageNamespace {
  keyring = 'KeyRing',
  persistentEvents = 'PersistentEvents',
  domainState = 'DomainState',
  evmAccountsState = 'EVMAccountsState',
  substrateAccountsState = 'SubstrateAccountsState',
  bitcoinAccountsState = 'BitcoinAccountsState',
  kadenaAccountsState = 'KadenaAccountsState',
  solanaAccountsState = 'SolanaAccountsState',
  activityState = 'ActivityState',
  marketData = 'MarketData',
  cacheFetch = 'CacheFetch',
  nftState = 'NFTState',
  networksState = 'NetworksState',
  settingsState = 'SettingsState',
  tokensState = 'TokensState',
  customNetworksState = 'CustomNetworksState',
  rateState = 'RateState',
  recentlySentAddresses = 'RecentlySentAddresses',
  updatesState = 'UpdatesState',
  backupState = 'BackupState',
  menuState = 'MenuState',
  bannersState = 'BannersState',
  bitcoinHDState = 'BitcoinHDState',
  bitcoinCoinHolds = 'BitcoinCoinHolds',
  bitcoinAssetCoins = 'BitcoinAssetCoins',
  bitcoinSpentCoins = 'BitcoinSpentCoins',
  exposedKeys = 'ExposedKeys',
  dappAccounts = 'DappAccounts',
  tokenSymbolsState = 'TokenSymbolsState',
}
export enum EnkryptProviderEventMethods {
  persistentEvents = 'PersistentEvents',
  chainChanged = 'enkrypt_chainChanged',
}
export type StorageNamespace = ProviderName | InternalStorageNamespace;
export enum ProviderType {
  evm,
  substrate,
  bitcoin,
  solana,
}

export type SendMessageHandler = (
  provider: ProviderName,
  message: string,
) => Promise<any>;

export interface ProviderOptions {
  name: ProviderName;
  type: ProviderType;
  sendMessageHandler: SendMessageHandler;
}

export interface EIP6963ProviderInfo {
  uuid: string;
  name: string;
  icon: `data:image/svg+xml;base64,${string}`;
  rdns: string;
}

export enum EIP6963Events {
  request = 'eip6963:requestProvider',
  announce = 'eip6963:announceProvider',
}

export abstract class ProviderInterface extends EventEmitter {
  name: ProviderName;
  type: ProviderType;
  version = '';
  sendMessageHandler: SendMessageHandler;
  constructor(options: ProviderOptions) {
    super();
    this.name = options.name;
    this.type = options.type;
    this.sendMessageHandler = options.sendMessageHandler;
  }
  abstract handleMessage(msg: string): void;
}

export abstract class BackgroundProviderInterface extends EventEmitter {
  middlewares: MiddlewareFunction[] = [];
  abstract namespace: string;
  abstract KeyRing: PublicKeyRing;
  abstract UIRoutes: RoutesType;
  abstract toWindow: (message: string) => void;
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  constructor(_toWindow: (message: string) => void, options: unknown) {
    super();
  }
  abstract setRequestProvider(network: BaseNetwork): void;
  abstract request(request: ProviderRPCRequest): Promise<OnMessageResponse>;
  abstract getUIPath(page: string): string;
  abstract isPersistentEvent(request: ProviderRPCRequest): Promise<boolean>;
  abstract sendNotification(notif: string): Promise<void>;
}

/**
 * Wraps basic network functionality to provide common features like balances and transaction statuses.
 *
 * Each network type will typically have its own implementing class. For example, for EVM networks the implementing
 * class need just wrap JSON RPC calls.
 */
export abstract class ProviderAPIInterface {
  abstract node: string;
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  constructor(node: string, options?: unknown) {}
  abstract init(): Promise<void>;
  abstract getBalance(address: string): Promise<string>;
  abstract getTransactionStatus(
    hash: string,
    from?: string,
  ): Promise<
    EthereumRawInfo | SubscanExtrinsicInfo | BTCRawInfo | SOLRawInfo | null
  >;
}

export type handleIncomingMessage = (
  provider: Provider,
  message: string,
) => void;

export type handleOutgoingMessage = (
  provider: Provider,
  message: string,
) => Promise<any>;
export { EthereumProvider, PolkadotProvider, BitcoinProvider, SolanaProvider };
export type Provider =
  EthereumProvider | PolkadotProvider | BitcoinProvider | SolanaProvider;

export interface ProviderRequestOptions {
  url: string;
  /** scheme, host and port: what approvals and saved networks are kept by.
   * Empty for a page that can't be connected. */
  origin: string;
  /** the origin as it is shown to the user */
  site: string;
  faviconURL: string;
  title: string;
  tabId: number;
}
export interface ProviderRPCRequest extends RPCRequestType {
  options?: ProviderRequestOptions;
  /** aborted once the page that asked is gone */
  signal?: AbortSignal;
}

export interface UIExportOptions {
  providerName: ProviderName;
  routes: RouteRecordRaw[];
}

export interface NodeType {
  name: NetworkNames;
  name_long: string;
  homePage: string;
  blockExplorerTX: string;
  blockExplorerAddr: string;
  isTestNetwork: boolean;
  currencyName: string;
  icon: any;
  signer: SignerType[];
  node: string;
  displayAddress: (address: string) => string;
  api?: () => Promise<ProviderAPIInterface>;
  provider: ProviderName;
  coingeckoID?: string;
  identicon: (address: string, options?: any) => string;
  assetsHandler?: (network: NodeType, address: string) => Promise<AssetsType[]>;
  basePath: string;
}

export interface AssetsType {
  name: string;
  symbol: string;
  icon: string;
  balance: string;
  balancef: string;
  contract?: string;
  decimals: number;
  baseToken?: BaseToken;
  /** where its price can be looked up; left out when there is none */
  market?: MarketRef;
  /** the market has the better picture of it */
  hasMarketIcon?: boolean;
  // Filled in by priceAssets, once the balances are there. Until then these are
  // left out; a price that couldn't be found is null.
  price?: Price;
  balanceUSD?: Price;
  sparkline?: string;
  priceChangePercentage?: number;
}
