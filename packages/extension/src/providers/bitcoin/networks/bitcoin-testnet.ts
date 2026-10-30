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
import HaskoinAPI from '../libs/api';

const bitcoinOptions: BitcoinNetworkOptions = {
  name: NetworkNames.BitcoinTest,
  name_long: 'Bitcoin Testnet',
  homePage: 'https://bitcoin.org/en/',
  blockExplorerTX: 'https://www.blockchain.com/btc-testnet/tx/[[txHash]]',
  blockExplorerAddr:
    'https://www.blockchain.com/btc-testnet/address/[[address]]',
  isTestNetwork: true,
  currencyName: 'tBTC',
  currencyNameLong: 'Test Bitcoin',
  icon,
  decimals: 8,
  dust: 0.00000546,
  node: 'https://partners.mewapi.io/nodes/hk/btct/',
  activityHandler: wrapActivityHandler(haskoinHandler),
  // Fork: standard BIP-84 path for native SegWit (upstream used m/49').
  basePath: "m/84'/1'/0'/0",
  coingeckoID: 'bitcoin',
  apiType: HaskoinAPI,
  feeHandler: mempoolFeeHandler('https://mempool.space/testnet/api'),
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
