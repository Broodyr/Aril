import { expandMetadata, Metadata, TypeRegistry } from '@polkadot/types';
import { blake2AsHex } from '@polkadot/util-crypto';
import { compactStripLength, hexToU8a, u8aToHex } from '@polkadot/util';
import metadataHex from '@polkadot/types-support/metadata/v15/asset-hub-polkadot-hex';
import version from '@polkadot/types-support/metadata/v15/asset-hub-polkadot-ver';

// The JSON-RPC side of Polkadot's Asset Hub, with its real metadata: enough of
// a node for the wallet's own API client to read balances, price a transaction
// and send one. It keeps what it is sent.

const GENESIS =
  '0x68d56f15f85d3136970ec16946040bc1752654e906147f7e43e9d539d7c3de2f';
const BLOCK = `0x${'11'.repeat(32)}`;

export interface SubstrateAccount {
  free: bigint;
  frozen?: bigint;
  nonce?: number;
  consumers?: number;
  /** by asset id */
  assets?: Record<string, bigint>;
}
export interface FakeAsset {
  name: string;
  symbol: string;
  decimals: number;
  minBalance: bigint;
}
export class RpcFailure extends Error {
  constructor(
    public code: number,
    message: string,
  ) {
    super(`${code}: ${message}`);
  }
}

export const startSubstrateNode = () => {
  const registry = new TypeRegistry();
  const raw = metadataHex as unknown as string;
  // the file wraps it once more than `state_getMetadata` answers
  const bytes = `0x${raw.slice(raw.indexOf('6d657461'))}` as `0x${string}`;
  const metadata = new Metadata(registry, bytes);
  registry.setMetadata(metadata);
  const { query } = expandMetadata(registry, metadata);
  const node = {
    accounts: {} as Record<string, SubstrateAccount>,
    assets: {
      '1337': {
        name: 'USD Coin',
        symbol: 'USDC',
        decimals: 6,
        minBalance: 10_000n,
      },
    } as Record<string, FakeAsset>,
    fee: 160_000_000n,
    block: 1000,
    /** every signed transaction it was given */
    sent: [] as string[],
    /** what it answers to one; the default accepts it */
    submit: (extrinsic: string): string | Promise<string> => hashOf(extrinsic),
    registry,
    query,
  };

  const key = (entry: any, ...args: unknown[]) =>
    registry.createType('StorageKey', [entry, args] as any).toHex();
  /** the storage it has, by key */
  const storage = () => {
    const all: Record<string, string> = {};
    const put = (type: string, value: unknown, entry: any, ...args: any[]) =>
      (all[key(entry, ...args)] = registry
        .createType(type as any, value)
        .toHex());
    for (const [address, account] of Object.entries(node.accounts)) {
      put(
        'FrameSystemAccountInfo',
        {
          nonce: account.nonce ?? 0,
          consumers: account.consumers ?? 0,
          providers: 1,
          sufficients: 0,
          data: {
            free: account.free,
            reserved: 0,
            frozen: account.frozen ?? 0,
          },
        },
        query.system.account,
        address,
      );
      for (const [id, balance] of Object.entries(account.assets ?? {}))
        put(
          'PalletAssetsAssetAccount',
          { balance, status: 'Liquid', reason: 'Consumer', extra: null },
          query.assets.account,
          id,
          address,
        );
    }
    for (const [id, asset] of Object.entries(node.assets)) {
      put(
        'PalletAssetsAssetMetadata',
        {
          deposit: 0,
          name: asset.name,
          symbol: asset.symbol,
          decimals: asset.decimals,
          isFrozen: false,
        },
        query.assets.metadata,
        id,
      );
      put(
        'PalletAssetsAssetDetails',
        { minBalance: asset.minBalance, isSufficient: true, status: 'Live' },
        query.assets.asset,
        id,
      );
    }
    return all;
  };
  const changes = (keys: string[]) => {
    const all = storage();
    return { block: BLOCK, changes: keys.map(k => [k, all[k] ?? null]) };
  };
  const dispatchInfo = () =>
    registry
      .createType('RuntimeDispatchInfo', {
        weight: { refTime: 1, proofSize: 1 },
        class: 'Normal',
        partialFee: node.fee,
      })
      .toHex();
  const header = () => ({
    parentHash: BLOCK,
    number: `0x${node.block.toString(16)}`,
    stateRoot: BLOCK,
    extrinsicsRoot: BLOCK,
    digest: { logs: [] },
  });

  const answer = async (method: string, params: any[]): Promise<unknown> => {
    switch (method) {
      case 'state_getMetadata':
        return bytes;
      case 'state_getRuntimeVersion':
      case 'chain_getRuntimeVersion':
        return version;
      case 'chain_getBlockHash':
        return params[0] === undefined || Number(params[0]) !== 0
          ? BLOCK
          : GENESIS;
      case 'chain_getFinalizedHead':
        return BLOCK;
      case 'chain_getHeader':
        return header();
      case 'system_chain':
        return 'Polkadot Asset Hub';
      case 'system_name':
        return 'Pretend node';
      case 'system_version':
        return '1';
      case 'system_chainType':
        return 'Live';
      case 'system_properties':
        return { ss58Format: 0, tokenDecimals: 10, tokenSymbol: 'DOT' };
      case 'rpc_methods':
        return {
          methods: [
            'author_submitExtrinsic',
            'chain_getBlockHash',
            'chain_getFinalizedHead',
            'chain_getHeader',
            'chain_getRuntimeVersion',
            'payment_queryInfo',
            'state_call',
            'state_getKeysPaged',
            'state_getMetadata',
            'state_getRuntimeVersion',
            'state_getStorage',
            'state_queryStorageAt',
            'system_accountNextIndex',
            'system_chain',
            'system_properties',
          ],
        };
      case 'state_getStorage':
        return storage()[params[0]] ?? null;
      case 'state_queryStorageAt':
        return [changes(params[0])];
      // these two are subscriptions: what they say first
      case 'state_subscribeStorage':
        return changes(params[0]);
      case 'state_subscribeRuntimeVersion':
        return version;
      case 'state_getKeysPaged':
        return Object.keys(storage())
          .filter(k => k.startsWith(params[0]) && !(k <= (params[2] ?? '')))
          .sort()
          .slice(0, params[1]);
      case 'state_call':
        if (params[0] === 'TransactionPaymentApi_query_info')
          return dispatchInfo();
        if (params[0] === 'AccountNonceApi_account_nonce')
          return registry.createType('u32', nonceOf(params[1])).toHex(true);
        throw new RpcFailure(-32601, `no ${params[0]} here`);
      case 'system_accountNextIndex':
        return nonceOf(
          u8aToHex(registry.createType('AccountId', params[0]).toU8a()),
        );
      case 'author_submitExtrinsic':
        node.sent.push(params[0]);
        return node.submit(params[0]);
      default:
        throw new RpcFailure(-32601, `the pretend node has no ${method}`);
    }
  };
  const nonceOf = (accountId: string) =>
    Object.entries(node.accounts).find(
      ([address]) =>
        registry.createType('AccountId', address).toHex() === accountId,
    )?.[1].nonce ?? 0;

  return Object.assign(node, { answer });
};
export type SubstrateNode = ReturnType<typeof startSubstrateNode>;

export const hashOf = (extrinsic: string) => blake2AsHex(hexToU8a(extrinsic));

/** A sent transaction, read by the chain's own rules. */
export const readExtrinsic = (node: SubstrateNode, extrinsic: string) => {
  const tx = node.registry.createType('Extrinsic', hexToU8a(extrinsic), {
    isSigned: true,
  }) as any;
  const [, body] = compactStripLength(hexToU8a(extrinsic));
  return {
    signer: tx.signer.toString() as string,
    call: `${tx.method.section}.${tx.method.method}`,
    args: tx.method.toHuman().args as Record<string, any>,
    method: tx.method.toHex() as string,
    nonce: tx.nonce.toNumber() as number,
    size: body.length,
  };
};

/** For `WsProvider`: the node, without a connection. */
export const substrateProvider = (
  answer: (method: string, params: any[]) => Promise<unknown>,
) =>
  class {
    hasSubscriptions = true;
    isClonable = false;
    isConnected = true;
    ttl = null;
    #next = 0;
    clone() {
      return this;
    }
    connect = async () => {};
    disconnect = async () => {};
    on(type: string, sub: () => void) {
      if (type === 'connected') setTimeout(sub);
      return () => {};
    }
    send = (method: string, params: any[]) => answer(method, params);
    subscribe = async (
      _type: string,
      method: string,
      params: any[],
      tell: (error: Error | null, result: any) => void,
    ) => {
      const first = await answer(method, params);
      setTimeout(() => tell(null, first));
      return ++this.#next;
    };
    unsubscribe = async () => true;
  };
