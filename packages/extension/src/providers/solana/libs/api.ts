import { SOLRawInfo } from '@/types/activity';
import { ProviderAPIInterface } from '@/types/provider';
import { getAddress as getSolAddress } from '../types/sol-network';
import { Connection, PublicKey } from '@solana/web3.js';
import { hexToBuffer, numberToHex } from '@enkryptcom/utils';
import cacheFetch from '@/libs/cache-fetch';
import { SPLTokenInfo } from '../types/sol-token';

/** Solana API wrapper */
class API implements ProviderAPIInterface {
  node: string;
  web3: Connection;

  constructor(node: string) {
    this.node = node;
    this.web3 = new Connection(this.node);
  }

  public get api() {
    return this;
  }
  private getAddress(pubkey: string) {
    return getSolAddress(pubkey);
  }

  async init(): Promise<void> {}

  /**
   * Returns null if the transaction hasn't been received by the node
   * or has been dropped
   */
  async getTransactionStatus(hash: string): Promise<SOLRawInfo | null> {
    const tx = await this.web3.getTransaction(hash, {
      maxSupportedTransactionVersion: 0,
      commitment: 'confirmed',
    });

    if (!tx) {
      // Transaction hasn't been picked up by the node
      // (maybe it's too soon, or maybe node is behind, or maybe it's been dropped)
      return null;
    }

    const retVal: SOLRawInfo = {
      blockNumber: tx.slot,
      timestamp: tx.blockTime,
      transactionHash: hash,
      status: tx.meta?.err ? false : true,
    };

    return retVal;
  }

  async getBalance(pubkey: string): Promise<string> {
    const balance = await this.web3.getBalance(
      new PublicKey(this.getAddress(pubkey)),
    );
    return numberToHex(balance);
  }

  async broadcastTx(rawtx: string): Promise<boolean> {
    return this.web3
      .sendRawTransaction(hexToBuffer(rawtx))
      .then(() => true)
      .catch(() => false);
  }

  getTokenInfo = async (contractAddress: string): Promise<SPLTokenInfo> => {
    const tokenResponse: { result?: DasAsset } = await cacheFetch(
      {
        url: this.node,
        // Fork: the node answers 415 without it, so every lookup failed.
        headers: { 'Content-Type': 'application/json' },
        post: {
          jsonrpc: '2.0',
          id: 1,
          method: 'getAsset',
          params: {
            id: contractAddress,
          },
        },
      },
      6 * 60 * 60 * 1000,
    );
    // Fork: unknown decimals show raw base units, not an amount off by a factor
    // of a thousand (upstream guessed 9).
    let decimals = 0;
    if (tokenResponse.result) {
      return assetToInfo(tokenResponse.result);
    } else {
      await this.web3
        .getParsedAccountInfo(new PublicKey(contractAddress))
        .then(info => {
          decimals = (info.value?.data as any).parsed.info.decimals;
        })
        .catch(() => {
          decimals = 0;
        });
    }
    return {
      name: 'Unknown',
      symbol: 'UNKNWN',
      decimals,
      icon: undefined,
    };
  };

  /**
   * Fork: names of many tokens in one DAS getAssetBatch request, where
   * getTokenInfo asks once per token. A mint the node doesn't know maps to
   * null; one without metadata has an empty symbol. Throws when the node doesn't answer, so callers can fall back.
   */
  getTokenInfoBatch = async (
    mints: string[],
  ): Promise<Record<string, SPLTokenInfo | null>> => {
    const ids = Array.from(new Set(mints)).sort();
    const out: Record<string, SPLTokenInfo | null> = {};
    for (let i = 0; i < ids.length; i += DAS_BATCH) {
      const chunk = ids.slice(i, i + DAS_BATCH);
      const res: {
        result: (DasAsset | null)[];
      } = await cacheFetch(
        {
          url: this.node,
          // Fork: the node answers 415 without it, so every lookup failed.
          headers: { 'Content-Type': 'application/json' },
          post: {
            jsonrpc: '2.0',
            id: 1,
            method: 'getAssetBatch',
            params: { ids: chunk },
          },
          check: res => {
            if (!Array.isArray(res?.result))
              throw new Error(
                res?.error?.message ?? 'No token names from the node',
              );
          },
        },
        6 * 60 * 60 * 1000,
      );
      chunk.forEach((id, idx) => {
        const asset = res.result[idx];
        out[id] = asset ? assetToInfo(asset) : null;
      });
    }
    return out;
  };
}

// DAS allows up to 1000 ids per getAssetBatch.
const DAS_BATCH = 1000;

interface DasAsset {
  token_info?: {
    symbol?: string;
    decimals?: number;
  };
  content?: {
    files?: { uri?: string }[];
    metadata?: {
      name?: string;
      symbol?: string;
    };
  };
}

const assetToInfo = (asset: DasAsset): SPLTokenInfo => {
  const metadata = asset.content?.metadata ?? {};
  const file = asset.content?.files?.[0]?.uri;
  return {
    name: metadata.name ? metadata.name : (metadata.symbol ?? ''),
    symbol: metadata.symbol ?? '',
    decimals: asset.token_info?.decimals ?? 0,
    icon: file ? `https://img.mewapi.io/?image=${file}` : undefined,
  };
};
export default API;
