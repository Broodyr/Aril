import type { EvmNetwork } from '../types/evm-network';
import type { TokenInfo } from '../libs/transaction/token-info';

export const ACCOUNT = '0x7cb57b5a97eabe94205c07890be4c1ad31e486a8';
export const TOKEN = '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2';
export const SPENDER = '0x11111111111111111111111111111111deadbeef';
export const MAX = 2n ** 256n - 1n;

/** ABI words: addresses and numbers. */
export const words = (...values: (string | bigint)[]) =>
  values
    .map(v => (typeof v === 'string' ? v.slice(2) : v.toString(16)))
    .map(v => v.padStart(64, '0'))
    .join('');

export const network = {
  name: 'ETH',
  name_long: 'Ethereum',
  chainID: '0x1',
  currencyName: 'ETH',
  decimals: 18,
  icon: 'eth.png',
  node: 'http://127.0.0.1:1',
  identicon: () => '',
  displayAddress: (address: string) => address,
} as unknown as EvmNetwork;

export const token = (info: Partial<TokenInfo> = {}): TokenInfo => ({
  contract: TOKEN,
  name: 'Wrapped Ether',
  symbol: 'WETH',
  decimals: 18,
  isListed: true,
  ...info,
});
