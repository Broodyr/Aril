import { ProviderAPIInterface } from '@/types/provider';
import { ApiPromise, WsProvider } from '@polkadot/api';
import { PolkadotAPIOptions } from '../types';
import { AccountInfoWithRefCount } from '@polkadot/types/interfaces';
import { getExtrinsicStatus } from './activity-handlers/providers/nova';
import { SubscanExtrinsicInfo } from '@/types/activity';

const CONNECT_TIMEOUT = 20_000;

/** Polkadot Substrate API wrapper */
class API implements ProviderAPIInterface {
  node: string;
  decimals: number;
  name: string;
  prefix: number;
  api!: ApiPromise;
  provider!: WsProvider;
  constructor(node: string, options: PolkadotAPIOptions) {
    this.node = node;
    this.decimals = options.decimals;
    this.name = options.name;
    this.prefix = options.prefix ?? 42;
  }
  // Fork: by default a node that's down never settles this (the provider just
  // retries), so balances, sends and activity showed a spinner forever.
  init(): Promise<void> {
    const provider = new WsProvider(this.node);
    let timer: ReturnType<typeof setTimeout>;
    return Promise.race([
      ApiPromise.create({ provider, throwOnConnect: true }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`No answer from ${this.node}`)),
          CONNECT_TIMEOUT,
        );
      }),
    ])
      .then(api => {
        this.api = api;
        this.provider = provider;
      })
      .catch(e => {
        // Stop the retries too; the next attempt opens a new connection.
        provider.disconnect().catch(() => null);
        throw new Error(
          e?.message ? e.message : `Couldn't connect to ${this.node}`,
        );
      })
      .finally(() => clearTimeout(timer));
  }
  /**
   * Fork: hands a signed transaction to the node, each time it is called. With
   * `api.rpc`, a second try would only wait for the answer to the first.
   */
  async submit(raw: string): Promise<void> {
    await this.provider.send('author_submitExtrinsic', [raw]);
  }
  async getTransactionStatus(
    hash: string,
    from?: string,
  ): Promise<SubscanExtrinsicInfo | null> {
    return getExtrinsicStatus(this.name, this.prefix, hash, from).catch(
      () => null,
    );
  }
  async getBalance(address: string): Promise<string> {
    const { data: balance } =
      await this.api.query.system.account<AccountInfoWithRefCount>(address);
    return balance.free.toString();
  }
}
export default API;
