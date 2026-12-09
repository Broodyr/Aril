import { EthereumRawInfo } from '@/types/activity';
import { ProviderAPIInterface } from '@/types/provider';
import { isArray } from 'lodash';
import Web3Eth from 'web3-eth';
import { numberToHex, toBN } from 'web3-utils';
import { ERC20TokenInfo } from '../types';
import erc20 from './abi/erc20';

/** Ethereum API wrapper */
class API implements ProviderAPIInterface {
  node: string;
  web3: Web3Eth;

  constructor(node: string) {
    this.node = node;
    this.web3 = new Web3Eth(this.node);
  }

  public get api() {
    return this;
  }

  async init(): Promise<void> {}
  async getTransactionStatus(hash: string): Promise<EthereumRawInfo | null> {
    try {
      const receipt = await this.web3.getTransactionReceipt(hash);
      if (!receipt) return null;
      const [tx, block] = await Promise.all([
        this.web3.getTransaction(hash),
        this.web3.getBlock(receipt.blockNumber, false),
      ]);
      const info: EthereumRawInfo = {
        blockHash: receipt.blockHash,
        blockNumber: numberToHex(receipt.blockNumber),
        contractAddress: receipt.contractAddress || null,
        data: tx.input,
        effectiveGasPrice: tx.gasPrice,
        from: tx.from,
        to: tx.to,
        gas: numberToHex(tx.gas),
        gasUsed: numberToHex(receipt.gasUsed),
        nonce: numberToHex(tx.nonce),
        status: receipt.status,
        timestamp: toBN(block.timestamp).toNumber(),
        transactionHash: tx.hash,
        value: numberToHex(tx.value),
      };
      return info;
    } catch (e) {
      console.error(e);
      return null;
    }
  }
  /**
   * Fork: whether a mined transaction of this account already used `nonce`.
   * With no receipt for a send of that nonce, another transaction took it.
   */
  async isNonceUsed(from: string, nonce: string): Promise<boolean> {
    // web3 rejects Rootstock's checksummed addresses, as in finalizeTransaction
    const mined = await this.web3.getTransactionCount(
      from.toLowerCase(),
      'latest',
    );
    return BigInt(mined) > BigInt(nonce);
  }
  getBalance(address: string): Promise<string> {
    return this.web3.getBalance(address);
  }
  /** Fork (WP12): whether the account has sent on this chain (its public key
   * is then on the chain, for every EVM chain at once). */
  async hasSent(address: string): Promise<boolean> {
    const count = await this.web3.getTransactionCount(
      address.toLowerCase(),
      'latest',
    );
    return BigInt(count) > 0n;
  }
  getTokenInfo = async (contractAddress: string): Promise<ERC20TokenInfo> => {
    const contract = new this.web3.Contract(erc20 as any, contractAddress);
    try {
      const results = await Promise.all([
        contract.methods.name().call(),
        contract.methods.symbol().call(),
        contract.methods.decimals().call(),
      ]);
      const name = results[0];
      const symbol = results[1];
      const decimals = results[2];
      if (isArray(name) || isArray(symbol) || isArray(decimals)) throw '';
      return {
        name,
        symbol,
        decimals: parseInt(decimals),
      };
    } catch {
      return {
        name: 'Unknown',
        symbol: 'UNKNWN',
        decimals: 18,
        icon: undefined,
      };
    }
  };
}
export default API;
