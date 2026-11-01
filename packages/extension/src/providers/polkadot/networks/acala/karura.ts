import { CoingeckoPlatform, NetworkNames } from '@enkryptcom/types';
import assets from './assets/karura-assets';
import {
  SubstrateNetwork,
  SubstrateNetworkOptions,
} from '../../types/substrate-network';
import { historyActivity } from '../../libs/activity-handlers';
import wrapActivityHandler from '@/libs/activity-state/wrap-activity-handler';
import ormlAssetHandler from './libs/assetinfo-orml';
import { toBN } from 'web3-utils';
import { toBase } from '@enkryptcom/utils';
import icon from '../icons/karura.webp';

const karuraOptions: SubstrateNetworkOptions = {
  name: NetworkNames.Karura,
  name_long: 'Karura',
  homePage: 'https://karura.network/',
  blockExplorerTX:
    'https://polkadot.js.org/apps/?rpc=wss://karura-rpc-3.aca-api.network/ws#/explorer',
  blockExplorerAddr:
    'https://polkadot.js.org/apps/?rpc=wss://karura-rpc-3.aca-api.network/ws#/explorer',
  isTestNetwork: false,
  currencyName: 'KAR',
  currencyNameLong: 'Karura',
  icon,
  decimals: 12,
  prefix: 8,
  node: 'wss://karura-rpc-3.aca-api.network/ws',
  coingeckoID: 'karura',
  coingeckoPlatform: CoingeckoPlatform.Karura,
  genesisHash:
    '0xbaf5aabe40646d11f0ee8abbdc64f4a4b7674925cba08e4a05ff9ebed6e2126b',
  activityHandler: wrapActivityHandler(historyActivity),
  assetHandler: ormlAssetHandler,
  existentialDeposit: toBN(toBase('0.1', 12)),
  knownTokens: assets,
};

const karura = new SubstrateNetwork(karuraOptions);

export default karura;
