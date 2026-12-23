import { BaseNetwork, BaseNetworkOptions } from '@/types/base-network';
import SolAPI from '@/providers/solana/libs/api';
import { AssetsType } from '@/types/provider';
import { BaseToken } from '@/types/base-token';
import { ProviderName } from '@/types/provider';
import { CoingeckoPlatform, NetworkNames, SignerType } from '@enkryptcom/types';
import createIcon from '../libs/blockies';
import { Activity } from '@/types/activity';
import { formatFloatingPointValue } from '@/libs/utils/number-formatter';
import { SOLToken, SolTokenOptions } from './sol-token';
import { fromBase, hexToBuffer } from '@enkryptcom/utils';
import bs58 from 'bs58';
import { isAddress as isSolanaAddress } from '../libs/utils';

export interface SolanaNetworkOptions {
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
  coingeckoPlatform: CoingeckoPlatform;
  basePath: string;
  uriScheme?: string;
  activityHandler: (
    network: BaseNetwork,
    address: string,
  ) => Promise<Activity[]>;
  assetsInfoHandler?: (
    network: BaseNetwork,
    address: string,
  ) => Promise<AssetsType[]>;
}

export const getAddress = (pubkey: string) => {
  if (pubkey.length <= 44) return pubkey;
  return bs58.encode(hexToBuffer(pubkey));
};

export class SolanaNetwork extends BaseNetwork {
  public assets: BaseToken[] = [];
  private activityHandler: (
    network: BaseNetwork,
    address: string,
  ) => Promise<Activity[]>;
  assetsInfoHandler?: (
    network: BaseNetwork,
    address: string,
  ) => Promise<AssetsType[]>;
  constructor(options: SolanaNetworkOptions) {
    const api = async () => {
      const api = new SolAPI(options.node);
      await api.init();
      return api as SolAPI;
    };

    const baseOptions: BaseNetworkOptions = {
      identicon: createIcon,
      signer: [SignerType.ed25519sol],
      provider: ProviderName.solana,
      displayAddress: getAddress,
      api,
      ...options,
    };
    super(baseOptions);
    this.activityHandler = options.activityHandler;
    this.assetsInfoHandler = options.assetsInfoHandler;
  }

  public async getAllTokens(pubkey: string): Promise<BaseToken[]> {
    const assets = await this.getAllTokenInfo(pubkey);
    return assets.map(token => {
      const bTokenOptions: SolTokenOptions = {
        decimals: token.decimals,
        icon: token.icon,
        name: token.name,
        symbol: token.symbol,
        balance: token.balance,
        market: token.market,
        contract: token.contract!,
      };
      return new SOLToken(bTokenOptions);
    });
  }

  public async getAllTokenInfo(pubkey: string): Promise<AssetsType[]> {
    if (this.assetsInfoHandler) {
      return this.assetsInfoHandler(this, getAddress(pubkey));
    } else {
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
  }
  public getAllActivity(address: string): Promise<Activity[]> {
    return this.activityHandler(this, address);
  }

  public isAddress = isSolanaAddress;
}
