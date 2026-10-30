import MarketData from '@/libs/market-data';
import { HaskoinTxType } from '@/providers/bitcoin/types';
import {
  Activity,
  ActivityStatus,
  ActivityType,
  BTCRawInfo,
} from '@/types/activity';
import { BaseNetwork } from '@/types/base-network';
import type BitcoinAPI from '@/providers/bitcoin/libs/api';
import { getHDAccount } from '@/providers/bitcoin/libs/hd-account';

// Fork: an output with no address (an OP_RETURN data output, e.g. a dust
// burn) or a coinbase input; the activity list can't render a null address.
const NO_ADDRESS = '(no address)';

// Fork: a BIP-84 account's history is that of all its used addresses, and a
// payment between them (change) is not incoming.
const getTransactions = async (
  network: BaseNetwork,
  pubkey: string,
): Promise<{ txs: HaskoinTxType[]; own: Set<string> }> => {
  const api = (await network.api()) as BitcoinAPI;
  const hdAccount = await getHDAccount(pubkey, api.networkInfo);
  if (hdAccount) {
    const scan = await api.getHDScan(hdAccount);
    const used = scan.addresses.filter(a => a.txCount > 0);
    return {
      txs: await api.getTransactions(used.map(a => a.address)),
      own: new Set(scan.addresses.map(a => a.address)),
    };
  }
  const address = network.displayAddress(pubkey);
  const txs = await fetch(
    `${network.node}address/${address}/transactions/full`,
  ).then(res => res.json());
  return { txs: (txs as any).error ? [] : txs, own: new Set([address]) };
};

export default async (
  network: BaseNetwork,
  pubkey: string,
): Promise<Activity[]> => {
  return getTransactions(network, pubkey)
    .then(async ({ txs, own }) => {
      let tokenPrice = '0';
      if (network.coingeckoID) {
        const marketData = new MarketData();
        await marketData
          .getTokenPrice(network.coingeckoID)
          .then(mdata => (tokenPrice = mdata || '0'));
      }

      return txs.map(tx => {
        const isIncoming = !tx.inputs.find(i => own.has(i.address));

        let toAddress = '';
        let value = 0;

        if (isIncoming) {
          const ownOuts = tx.outputs.filter(out => own.has(out.address));
          if (ownOuts.length) {
            toAddress = ownOuts[0].address;
            value = ownOuts.reduce((sum, out) => sum + out.value, 0);
          }
        } else {
          const external = tx.outputs.filter(out => !own.has(out.address));
          const relevantOut = external.find(out => out.address) ?? external[0];
          if (relevantOut) {
            toAddress = relevantOut.address ?? NO_ADDRESS;
            value = relevantOut.value;
          } else {
            toAddress = tx.outputs[0].address;
            value = Number(tx.outputs[0].value);
          }
        }

        const rawInfo: BTCRawInfo = {
          blockNumber: tx.block.height!,
          fee: tx.fee,
          inputs: tx.inputs.map(input => ({
            address: input.address,
            value: input.value,
          })),
          outputs: tx.outputs.map(output => ({
            address: output.address,
            value: output.value,
            pkscript: output.pkscript,
          })),
          transactionHash: tx.txid,
          timestamp: tx.time * 1000,
        };
        const act: Activity = {
          from: tx.inputs[0].address ?? NO_ADDRESS,
          isIncoming,
          network: network.name,
          status: !tx.block.mempool
            ? ActivityStatus.success
            : ActivityStatus.pending,
          timestamp: tx.time * 1000,
          to: toAddress,
          token: {
            decimals: network.decimals,
            icon: network.icon,
            name: network.name_long,
            symbol: network.currencyName,
            coingeckoID: network.coingeckoID,
            price: tokenPrice,
          },
          transactionHash: tx.txid,
          type: ActivityType.transaction,
          value: value.toString(),
          rawInfo: rawInfo,
        };
        return act;
      });
    })
    .catch(() => {
      return [];
    });
};
