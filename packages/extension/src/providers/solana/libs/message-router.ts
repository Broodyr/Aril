import {
  ProviderMessage,
  MessageMethod,
  EmitEvent,
} from '@/providers/ethereum/types';
import {
  SolanaProvider,
  handleIncomingMessage as handleIncomingMessageType,
} from '@/types/provider';
const handleIncomingMessage: handleIncomingMessageType = (
  provider,
  message,
): void => {
  try {
    const _provider = provider as SolanaProvider;
    const jsonMsg = JSON.parse(message) as ProviderMessage;
    if (jsonMsg.method === MessageMethod.changeConnected) {
      const isConnected = jsonMsg.params[0] as boolean;
      _provider.connected = isConnected;
      if (isConnected) {
        _provider.emit(EmitEvent.connect);
      } else {
        _provider.emit(EmitEvent.disconnect);
      }
    } else if (
      jsonMsg.method === MessageMethod.changeAddress &&
      !jsonMsg.params.length
    ) {
      // Fork: the user disconnected this site. Its wallet object then tells it
      // so with a `change` to no accounts (Wallet Standard). Asking for the
      // account, as below, would open a popup.
      _provider.accounts = [];
      _provider.connected = false;
      _provider.emit(EmitEvent.accountsChanged);
    } else if (jsonMsg.method === MessageMethod.changeAddress) {
      _provider
        .request({
          method: 'sol_connect',
          params: [],
        })
        .then((res: { address: string; pubkey: string }[]) => {
          _provider.accounts = res;
          _provider.connected = res.length > 0;
          _provider.emit(EmitEvent.accountsChanged);
        })
        .catch(console.error);
    }
  } catch (e) {
    console.error(e);
  }
};

export { handleIncomingMessage };
