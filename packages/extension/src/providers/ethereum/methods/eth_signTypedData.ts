import type EthereumProvider from '..';
import { DappMethod, invalidParams } from '@/libs/dapp-gate';
import { asList, asObject, asText } from '@/libs/dapp-gate/params';
import { isActiveChainId } from '../libs/transaction/chain-id';

const VERSIONS: Record<string, string> = {
  eth_signTypedData: 'V1',
  eth_signTypedData_v1: 'V1',
  eth_signTypedData_v3: 'V3',
  eth_signTypedData_v4: 'V4',
};
interface TypedData {
  domain?: { chainId?: string | number };
}

const method: DappMethod<
  EthereumProvider,
  { version: string; typedData: TypedData | unknown[]; address: string }
> = {
  names: Object.keys(VERSIONS),
  needs: 'account',
  parse: (params, name) => {
    const version = VERSIONS[name];
    const [first, second] = asList(params, 2);
    if (version === 'V1')
      return {
        version,
        typedData: asList(first, 1),
        address: asText(second, 'address'),
      };
    // sites send the data as JSON or as the object itself
    return {
      version,
      typedData: asObject<TypedData>(
        typeof second === 'string' ? JSON.parse(second) : second,
        'typed data',
      ),
      address: asText(first, 'address'),
    };
  },
  account: ({ address }) => address,
  run: ({ provider, method, params, account, network, popup }) => {
    const { typedData, version } = params;
    const chainId = Array.isArray(typedData)
      ? undefined
      : typedData.domain?.chainId;
    if (chainId && !isActiveChainId(chainId, network.chainID))
      throw invalidParams(
        method,
        `Provided chainId ${chainId} must match the active chainId ${Number(network.chainID)}`,
      );
    return popup(provider.UIRoutes.ethSignTypedData, [
      typedData,
      account,
      version,
      network.name,
    ]);
  },
};
export default method;
