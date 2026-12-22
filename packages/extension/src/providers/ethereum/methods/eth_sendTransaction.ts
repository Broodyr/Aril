import type EthereumProvider from '..';
import { DappMethod, invalidParams } from '@/libs/dapp-gate';
import { asList, asObject } from '@/libs/dapp-gate/params';
import { isActiveChainId, toHexChainId } from '../libs/transaction/chain-id';
import { readTransaction } from '../libs/transaction/call-data';
import { EthereumTransaction } from '../libs/transaction/types';

const method: DappMethod<EthereumProvider, EthereumTransaction> = {
  names: ['eth_sendTransaction'],
  needs: 'account',
  parse: params =>
    readTransaction(asObject(asList(params, 1)[0], 'transaction')),
  account: tx => tx.from,
  run: ({ provider, method, params: tx, account, network, popup }) => {
    // Fork: the site's chain ID used to be signed as given, while the popup
    // showed the active network; refuse one that isn't the active network's.
    if (
      tx.chainId !== undefined &&
      tx.chainId !== null &&
      !isActiveChainId(tx.chainId, network.chainID)
    )
      throw invalidParams(
        method,
        `chainId ${tx.chainId} doesn't match the active network's ${network.chainID}`,
      );
    return popup(provider.UIRoutes.ethSendTransaction, [
      { ...tx, chainId: toHexChainId(network.chainID) },
      account,
      network.name,
    ]);
  },
};
export default method;
