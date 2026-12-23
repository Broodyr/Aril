import { BaseNetwork, BaseNetworkOptions } from '@/types/base-network';
import BitcoinAPI from '@/providers/bitcoin/libs/api';
import { AssetsType } from '@/types/provider';
import { BaseToken, BaseTokenOptions } from '@/types/base-token';
import { ProviderName } from '@/types/provider';
import {
  type EnkryptAccount,
  NetworkNames,
  SignerType,
} from '@enkryptcom/types';
import createIcon from '../libs/blockies';
import { getLikelyReceiveAddress } from '../libs/hd-account';
import { Activity } from '@/types/activity';
import { BitcoinNetworkInfo } from '.';
import { payments } from '@/providers/bitcoin/libs/bitcoinjs';
import { hexToBuffer, fromBase } from '@enkryptcom/utils';
import { formatFloatingPointValue } from '@/libs/utils/number-formatter';
import { BTCToken } from './btc-token';
import { GasPriceTypes } from '@/providers/common/types';
import type HaskoinAPI from '@/providers/bitcoin/libs/api';
import type SSAPI from '@/providers/bitcoin/libs/api-ss';

export enum PaymentType {
  P2PKH = 'p2pkh',
  P2WPKH = 'p2wpkh',
}
export interface BitcoinNetworkOptions {
  name: NetworkNames;
  name_long: string;
  homePage: string;
  blockExplorerTX: string;
  blockExplorerAddr: string;
  isTestNetwork: boolean;
  currencyName: string;
  currencyNameLong: string;
  icon: string;
  decimals: number;
  node: string;
  coingeckoID?: string;
  basePath: string;
  networkInfo: BitcoinNetworkInfo;
  dust: number;
  feeHandler: () => Promise<Record<GasPriceTypes, number>>;
  activityHandler: (
    network: BaseNetwork,
    address: string,
  ) => Promise<Activity[]>;
  apiType: typeof HaskoinAPI | typeof SSAPI;
  uriScheme: string;
}

export const getAddress = (pubkey: string, network: BitcoinNetworkInfo) => {
  if (pubkey.length < 64) return pubkey;
  const { address } = payments[network.paymentType]({
    network,
    pubkey: hexToBuffer(pubkey),
  });
  return address as string;
};
export class BitcoinNetwork extends BaseNetwork {
  public assets: BaseToken[] = [];
  public networkInfo: BitcoinNetworkInfo;
  public dust: number;
  private activityHandler: (
    network: BaseNetwork,
    address: string,
  ) => Promise<Activity[]>;
  feeHandler: () => Promise<Record<GasPriceTypes, number>>;
  constructor(options: BitcoinNetworkOptions) {
    const api = async () => {
      const api = new options.apiType(options.node, options.networkInfo);
      await api.init();
      return api as BitcoinAPI;
    };

    const baseOptions: BaseNetworkOptions = {
      identicon: createIcon,
      signer: [SignerType.secp256k1btc],
      provider: ProviderName.bitcoin,
      displayAddress: (pubkey: string) =>
        getAddress(pubkey, options.networkInfo),
      api,
      ...options,
    };
    super(baseOptions);
    this.activityHandler = options.activityHandler;
    this.networkInfo = options.networkInfo;
    this.feeHandler = options.feeHandler;
    this.dust = options.dust;
  }

  public async getAllTokens(pubkey: string): Promise<BaseToken[]> {
    const assets = await this.getAllTokenInfo(pubkey);
    return assets.map(token => {
      const bTokenOptions: BaseTokenOptions = {
        decimals: token.decimals,
        icon: token.icon,
        name: token.name,
        symbol: token.symbol,
        balance: token.balance,
        market: token.market,
      };
      return new BTCToken(bTokenOptions);
    });
  }

  public async getAllTokenInfo(pubkey: string): Promise<AssetsType[]> {
    const balance = await (await this.api()).getBalance(pubkey);
    const userBalance = fromBase(balance, this.decimals);
    const nativeAsset: AssetsType = {
      balance: balance,
      balancef: formatFloatingPointValue(userBalance).value,
      icon: this.icon,
      name: this.name_long,
      symbol: this.currencyName,
      contract: '',
      decimals: this.decimals,
      market: this.coingeckoID ? { id: this.coingeckoID } : undefined,
    };
    return [nativeAsset];
  }
  /** First unused receive address of a BIP-84 account, else the account's
   * own address. */
  public async getReceiveAddress(pubkey: string): Promise<string> {
    return ((await this.api()) as BitcoinAPI).getReceiveAddress(pubkey);
  }
  /** The same as far as this device knows, for when no server answers. It may
   * have been used since the last scan. */
  public async getLikelyReceiveAddress(
    account: EnkryptAccount,
  ): Promise<string> {
    if (!account.extendedPublicKey) return this.displayAddress(account.address);
    return getLikelyReceiveAddress(account, this.networkInfo);
  }
  public getAllActivity(address: string): Promise<Activity[]> {
    return this.activityHandler(this, address);
  }
}
