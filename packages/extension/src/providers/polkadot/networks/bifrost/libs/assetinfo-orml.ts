import API from '@/providers/polkadot/libs/api';
import { SubstrateNetwork } from '@/providers/polkadot/types/substrate-network';
import { hexToBn, hexToString } from '@polkadot/util';
import { BifrostOrmlAsset } from '../types/bifrost-orml-asset';
import { OrmlTokensAccountData } from '../../acala/types/acala-orml-asset';
import { toBN } from 'web3-utils';
import { KnownTokenDisplay } from '@/providers/polkadot/types';
import { SubstrateNativeToken } from '@/providers/polkadot/types/substrate-native-token';
import { getOrmlSpendable } from '@/providers/polkadot/libs/transferable';

type CurrencyMetadata = {
  name: `0x${string}`;
  symbol: `0x${string}`;
  decimals: number;
  minimalBalance: number | `0x${string}`;
};

export default async (
  network: SubstrateNetwork,
  address: string | null,
  knownTokens?: KnownTokenDisplay[],
) => {
  const api = (await network.api()) as API;

  const apiPromise = api.api;

  // Fork: upstream read assetMetadatas, which is empty on Bifrost and holds 9
  // old entries on Bifrost Kusama. Every token (vDOT, vKSM...) is in
  // currencyMetadatas, keyed by its CurrencyId; toJSON gives that id in a form
  // the chain accepts back (toHuman's "3,363" isn't).
  const metadata =
    await apiPromise.query.assetRegistry.currencyMetadatas.entries();

  const tokens = metadata
    .map(([key, value]) => {
      const currencyId = key.args[0].toJSON() as Record<string, any>;
      const assetType = Object.keys(currencyId)[0];
      const meta = value.toJSON() as CurrencyMetadata;
      const known = knownTokens?.find(
        token =>
          token.name === hexToString(meta.name) &&
          token.symbol === hexToString(meta.symbol),
      );
      return new BifrostOrmlAsset({
        name: hexToString(meta.name),
        symbol: hexToString(meta.symbol),
        existentialDeposit:
          typeof meta.minimalBalance === 'string'
            ? hexToBn(meta.minimalBalance)
            : toBN(meta.minimalBalance),
        assetType,
        lookupValue: currencyId[assetType],
        icon: known?.icon ?? network.icon,
        coingeckoID: known?.coingeckoID,
        decimals: meta.decimals,
      });
    })
    // BNC itself lives in pallet_balances, listed below.
    .filter(token => token.assetType !== 'native');

  const nativeAsset = new SubstrateNativeToken({
    name: network.currencyNameLong,
    symbol: network.currencyName,
    decimals: network.decimals,
    existentialDeposit: network.existentialDeposit,
    icon: network.icon,
    coingeckoID: network.coingeckoID,
  });

  if (address) {
    await nativeAsset.getLatestUserBalance(apiPromise, address);
    const tokenBalances = await apiPromise.query.tokens.accounts.multi(
      tokens.map(token => [address, token.currencyId]),
    );

    tokenBalances.forEach((tokenData, index) => {
      const data = tokenData as unknown as OrmlTokensAccountData;

      tokens[index].balance = data.free.toString();
      tokens[index].spendable = getOrmlSpendable(data);
    });
  }

  return [nativeAsset, ...tokens];
};
