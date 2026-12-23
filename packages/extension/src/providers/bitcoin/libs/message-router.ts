import {
  ProviderMessage,
  MessageMethod,
  EmitEvent,
} from '@/providers/ethereum/types';
import {
  BitcoinProvider,
  EnkryptProviderEventMethods,
  handleIncomingMessage as handleIncomingMessageType,
} from '@/types/provider';
import { NetworkNames } from '@enkryptcom/types';
import { toSiteNetworkName } from '../types';
const handleIncomingMessage: handleIncomingMessageType = (
  provider,
  message,
): void => {
  try {
    const _provider = provider as BitcoinProvider;
    const jsonMsg = JSON.parse(message) as ProviderMessage;
    if (jsonMsg.method === MessageMethod.changeConnected) {
      const isConnected = jsonMsg.params[0] as boolean;
      _provider.connected = isConnected;
      if (isConnected) {
        _provider.emit(EmitEvent.connect);
      } else {
        _provider.emit(EmitEvent.disconnect);
      }
    } else if (jsonMsg.method === MessageMethod.changeAddress) {
      // Fork: none when the user disconnected this site, as UniSat does
      _provider.emit(EmitEvent.accountsChanged, [...jsonMsg.params]);
    } else if (
      (jsonMsg.method as EnkryptProviderEventMethods) ===
      EnkryptProviderEventMethods.chainChanged
    ) {
      // Fork: the wallet has switched already. The page used to ask for the
      // switch itself, which only a connected site may.
      const network = toSiteNetworkName(jsonMsg.params[0] as NetworkNames);
      if (network) _provider.emit(EmitEvent.networkChanged, [network]);
    }
  } catch (e) {
    console.error(e);
  }
};

export { handleIncomingMessage };
