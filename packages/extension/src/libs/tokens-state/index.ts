import { NetworkNameStorage } from '@/libs/network-names';
import { InternalStorageNamespace } from '@/types/provider';
import {
  IState,
  StorageKeys,
  CustomToken,
  CustomErc20Token,
  TokenType,
} from './types';
import { NetworkNames } from '@enkryptcom/types';

const isErc20 = (token: CustomToken, address: string): boolean =>
  token.type === TokenType.ERC20 &&
  (token as CustomErc20Token).address.toLowerCase() === address.toLowerCase();

export class TokensState {
  private storage: NetworkNameStorage;

  constructor() {
    this.storage = new NetworkNameStorage(InternalStorageNamespace.tokensState);
  }

  /**
   * Add a new custom ERC20 token for a given network.
   * Returns `true` if the token was added and false otherwise.
   * @param {NetworkNames} chainName - The name of the network the token is being added to.
   * @param {CustomErc20Token} token - The token information being added.
   */
  async addErc20Token(
    chainName: NetworkNames,
    token: CustomErc20Token,
  ): Promise<boolean> {
    let added = false;
    await this.storage.update<IState>(StorageKeys.customTokens, state => {
      const tokens = state?.[chainName] ?? [];
      if (tokens.some(t => isErc20(t, token.address))) return undefined;
      added = true;
      return { ...state, [chainName]: [...tokens, token] };
    });
    return added;
  }

  /**
   * Remove a custom ERC20 token from a given network.
   * Returns `true` if the token was removed and false otherwise.
   * @param {NetworkNames} chainName - The name of the network the token is being removed from.
   * @param {string} address - The address of the token being removed.
   */
  async removeErc20Token(
    chainName: NetworkNames,
    address: string,
  ): Promise<boolean> {
    let removed = false;
    await this.storage.update<IState>(StorageKeys.customTokens, state => {
      const tokens = state?.[chainName] ?? [];
      const left = tokens.filter(t => !isErc20(t, address));
      if (left.length === tokens.length) return undefined;
      removed = true;
      const next = { ...state, [chainName]: left };
      if (!left.length) delete next[chainName];
      return next;
    });
    return removed;
  }

  async getTokensByNetwork(chainName: NetworkNames): Promise<CustomToken[]> {
    const state: IState | null = await this.storage.get(
      StorageKeys.customTokens,
    );

    if (state) {
      return state[chainName] ?? [];
    }

    return [];
  }
}
