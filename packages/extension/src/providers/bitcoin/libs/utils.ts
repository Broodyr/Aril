import { BitcoinNetworkInfo, HaskoinUnspentType } from '../types';
import { address as BTCAddress } from 'bitcoinjs-lib';
import { BTCTxInfo } from '../ui/types';

const isAddress = (address: string, network: BitcoinNetworkInfo): boolean => {
  try {
    BTCAddress.toOutputScript(address, network);
    return true;
  } catch {
    return false;
  }
};

const getTxInfo = (utxos: HaskoinUnspentType[]): BTCTxInfo => {
  const txInfo: BTCTxInfo = {
    inputs: [],
    outputs: [],
  };
  utxos.forEach(u => {
    txInfo.inputs.push({
      hash: u.txid,
      index: u.index,
      raw: u.raw,
      witnessUtxo: {
        script: u.pkscript,
        value: u.value,
      },
      hdPath: u.hdPath,
      publicKey: u.publicKey,
    });
  });

  return txInfo;
};

export { isAddress, getTxInfo };
