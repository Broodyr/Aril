import icon from './icons/tbtc.webp';
import { NetworkNames } from '@enkryptcom/types';
import {
  BitcoinNetwork,
  BitcoinNetworkOptions,
  PaymentType,
} from '../types/bitcoin-network';
import { haskoinHandler } from '../libs/activity-handlers';
import wrapActivityHandler from '@/libs/activity-state/wrap-activity-handler';
import { mempoolFeeHandler } from '../libs/btc-fee-handler';
import EsploraAPI from '../libs/api-esplora';

const bitcoinOptions: BitcoinNetworkOptions = {
  name: NetworkNames.BitcoinTest,
  name_long: 'Bitcoin Testnet4',
  homePage: 'https://bitcoin.org/en/',
  blockExplorerTX: 'https://mempool.space/testnet4/tx/[[txHash]]',
  blockExplorerAddr: 'https://mempool.space/testnet4/address/[[address]]',
  isTestNetwork: true,
  currencyName: 'tBTC',
  currencyNameLong: 'Test Bitcoin',
  icon,
  decimals: 8,
  dust: 0.00000546,
  // Fork: MEW's Haskoin testnet node answers "Service Unavailable".
  node: 'https://mempool.space/testnet4/api/',
  activityHandler: wrapActivityHandler(haskoinHandler),
  // Fork: each account is a standard BIP-84 account, m/84'/1'/<n>'.
  basePath: "m/84'/1'",
  coingeckoID: 'bitcoin',
  apiType: EsploraAPI,
  feeHandler: mempoolFeeHandler('https://mempool.space/testnet4/api'),
  networkInfo: {
    name: NetworkNames.BitcoinTest,
    messagePrefix: '\x18Bitcoin Signed Message:\n',
    bech32: 'tb',
    bip32: {
      public: 0x043587cf,
      private: 0x04358394,
    },
    pubKeyHash: 0x6f,
    scriptHash: 0xc4,
    wif: 0xef,
    dustThreshold: null,
    paymentType: PaymentType.P2WPKH,
    maxFeeRate: 5000 * 2,
  },
};

const bitcoin = new BitcoinNetwork(bitcoinOptions);

export default bitcoin;
