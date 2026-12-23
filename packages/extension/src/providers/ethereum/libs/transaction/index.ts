import Web3Eth, { FeeHistoryResult } from 'web3-eth';
import {
  EthereumTransaction,
  FinalizedFeeMarketEthereumTransaction,
  FinalizedLegacyEthereumTransaction,
  FormattedFeeHistory,
  TransactionOptions,
} from './types';
import { BNType, GasPriceTypes } from '@/providers/common/types';
import { numberToHex, toBN } from 'web3-utils';
import {
  GAS_PERCENTILES,
  formatFeeHistory,
  getBaseFeeBasedOnType,
  getGasBasedOnType,
  safeGasForStaking,
  collectiveGasConfig,
  getPriorityFeeBasedOnType,
  getNoRewardTip,
  needsNoRewardTip,
} from './gas-utils';
import rsk from '../../networks/rsk';
import rskTestnet from '../../networks/rsk-testnet';
import scroll from '../../networks/scroll';
import { Hardfork, Common } from '@ethereumjs/common';
import { FeeMarketEIP1559Transaction, LegacyTransaction } from '@ethereumjs/tx';
import {
  OPTIMISM_PRICE_ORACLE,
  OPTIMISM_PRICE_ORACLE_ABI,
  SCROLL_PRICE_ORACLE,
  SCROLL_SIGNATURE_FILLER,
} from './op-data';
import { bufferToHex } from '@enkryptcom/utils';
import type { FeeFields } from './replace';
import { maxGasCost, PreparedTransaction } from './prepared';

/** Fork: what a transaction needs from the network before it can be signed. */
interface MarketBase {
  /** the next one the network expects */
  nonce: number;
  gasLimit: `0x${string}`;
}
type Market = MarketBase &
  (
    | { gasPrice: string }
    | {
        gasPrice?: undefined;
        baseFeePerGas: string;
        formattedFeeHistory: FormattedFeeHistory;
      }
  );

interface FinalizedTransaction {
  transaction:
    FinalizedFeeMarketEthereumTransaction | FinalizedLegacyEthereumTransaction;
  gasPrice?: string;
  baseFeePerGas?: string;
  maxPriorityFeePerGas?: string;
  maxFeePerGas?: string;
  gasLimit: string;
  formattedFeeHistory?: FormattedFeeHistory;
  finalizedTransaction: LegacyTransaction | FeeMarketEIP1559Transaction;
}

/** Represents an EVM transaction */
class Transaction {
  tx: EthereumTransaction;
  web3: Web3Eth;
  constructor(tx: EthereumTransaction, web3: Web3Eth) {
    this.tx = tx;
    if (this.tx.gas) this.tx.gasLimit = this.tx.gas;
    this.web3 = web3;
  }
  async estimateGas(): Promise<number> {
    return this.web3.estimateGas({
      to: this.tx.to || undefined,
      from: this.tx.from,
      data: this.tx.data || '0x',
      value: this.tx.value || '0x0',
    });
  }
  async getOPfees(
    fTx: LegacyTransaction | FeeMarketEIP1559Transaction,
  ): Promise<BNType> {
    // Fork: Scroll charges an L1 fee too, about 100x the L2 fee of a plain
    // send, from its own oracle; upstream showed none, and Max then failed.
    // That oracle counts the bytes of the signed tx, so add a signature's
    // (the OP oracle adds its own allowance).
    const isScroll = this.tx.chainId === scroll.chainID;
    const oracle = isScroll ? SCROLL_PRICE_ORACLE : OPTIMISM_PRICE_ORACLE;
    const OPContract = new this.web3.Contract(
      OPTIMISM_PRICE_ORACLE_ABI as any,
      oracle,
    );
    // Fork: only a chain without the oracle has no L1 fee. On an OP-stack
    // chain (Base) a failed call used to count as 0, which showed too low a
    // fee and made Max fail; now it fails the estimate.
    const code = await this.web3.getCode(oracle);
    if (!code || code === '0x') return toBN(0);
    const serializedTx = bufferToHex(fTx.serialize());
    return OPContract.methods
      .getL1Fee(
        isScroll ? serializedTx + SCROLL_SIGNATURE_FILLER : serializedTx,
      )
      .call()
      .then((val: string) => toBN(val));
  }
  private getFeeMarketGasInfo = (
    baseFeePerGas: string,
    formattedFeeHistory: FormattedFeeHistory,
    priceType: GasPriceTypes,
  ) => {
    const adjustedBaseFeePerGas = getBaseFeeBasedOnType(
      baseFeePerGas,
      priceType,
    );
    const maxPriorityFeePerGas = getPriorityFeeBasedOnType(
      formattedFeeHistory,
      priceType,
    );
    const maxFeePerGas = adjustedBaseFeePerGas.add(maxPriorityFeePerGas);
    return {
      adjustedBaseFeePerGas,
      maxPriorityFeePerGas,
      maxFeePerGas,
    };
  };

  /**
   * Gathers the last bits of data required to serialize a transaction eg gas price, nonce, etc
   */
  async finalizeTransaction(
    options: TransactionOptions,
  ): Promise<FinalizedTransaction> {
    return this.buildTransaction(await this.lookUpMarket(), options);
  }

  /** What the network says now; everything else is in the request. */
  private async lookUpMarket(): Promise<Market> {
    const latestBlock = await this.web3.getBlock('latest', false);
    const { isFeeMarketNetwork, feeHistory } = await this.web3
      .getFeeHistory(6, 'latest', GAS_PERCENTILES)
      .then(history => ({
        isFeeMarketNetwork:
          !!latestBlock.baseFeePerGas && history.baseFeePerGas.length !== 0,
        feeHistory: history,
      }))
      .catch(() => ({
        isFeeMarketNetwork: false,
        feeHistory: {} as FeeHistoryResult,
      }));
    // Gets the number of transactions that they will have sent by the next pending block
    const nonce = await this.web3.getTransactionCount(
      this.tx.from.toLowerCase(),
      'pending',
    ); // web3 rejects rootstock checksum addr so use lowercase addr
    if (!isFeeMarketNetwork) {
      // Legacy transaction
      const gasPrice = await this.web3.getGasPrice();
      let gasLimit =
        this.tx.gasLimit ||
        (numberToHex(await this.estimateGas()) as `0x${string}`);
      if (
        [rsk.chainID, rskTestnet.chainID].includes(this.tx.chainId) &&
        this.tx.data &&
        this.tx.data.startsWith(collectiveGasConfig[this.tx.chainId].methodId)
      ) {
        gasLimit = numberToHex(
          await safeGasForStaking(this.tx.chainId, Number(gasLimit)),
        ) as `0x${string}`;
      }
      return { nonce, gasLimit, gasPrice };
    }
    // Fork: the last entry is the next block's base fee, which is already
    // fixed; the latest block's (upstream used -2) left Economy no headroom.
    const baseFeePerGas =
      feeHistory.baseFeePerGas[feeHistory.baseFeePerGas.length - 1];
    const formattedFeeHistory = formatFeeHistory(feeHistory);
    if (needsNoRewardTip(formattedFeeHistory)) {
      formattedFeeHistory.noRewardTip = await this.web3
        .getGasPrice()
        .then(gasPrice => getNoRewardTip(gasPrice, baseFeePerGas!))
        .catch(() => undefined);
    }
    const gasLimit =
      this.tx.gasLimit ||
      (numberToHex(await this.estimateGas()) as `0x${string}`);
    return { nonce, gasLimit, baseFeePerGas, formattedFeeHistory };
  }

  private buildTransaction(
    market: Market,
    options: TransactionOptions,
  ): FinalizedTransaction {
    const { nonce, gasLimit } = market;
    const value =
      options.value !== undefined
        ? (numberToHex(options.value.toString()) as `0x${string}`)
        : this.tx.value || '0x0';
    if (market.gasPrice !== undefined) {
      const { gasPrice } = market;
      const legacyTx: FinalizedLegacyEthereumTransaction = {
        to: this.tx.to || undefined,
        chainId: this.tx.chainId,
        data: this.tx.data || '0x',
        from: this.tx.from,
        gasLimit,
        gasPrice: numberToHex(
          getGasBasedOnType(gasPrice, options.gasPriceType),
        ) as `0x${string}`,
        nonce: this.tx.nonce || (numberToHex(nonce) as `0x${string}`),
        value,
      };
      const common = Common.custom({
        chainId: BigInt(this.tx.chainId),
      });
      const finalizedTransaction = LegacyTransaction.fromTxData(
        legacyTx as FinalizedLegacyEthereumTransaction,
        {
          common,
        },
      );
      return {
        transaction: legacyTx,
        gasPrice: gasPrice,
        gasLimit: legacyTx.gasLimit,
        finalizedTransaction,
      };
    } else {
      // Fee market transaction (post EIP1559)
      const { baseFeePerGas, formattedFeeHistory } = market;
      const feeMarket = this.getFeeMarketGasInfo(
        baseFeePerGas!,
        formattedFeeHistory,
        options.gasPriceType,
      );
      if (this.tx.accessList) {
        this.tx.accessList.forEach(al => {
          if (!al.storageKeys) al.storageKeys = [];
        });
      }
      const { maxFeePerGas, maxPriorityFeePerGas } = feeMarket;
      const feeMarketTx: FinalizedFeeMarketEthereumTransaction = {
        to: this.tx.to || undefined,
        chainId: this.tx.chainId,
        data: this.tx.data || '0x',
        from: this.tx.from,
        gasLimit,
        nonce: this.tx.nonce || (numberToHex(nonce) as `0x${string}`),
        value,
        maxFeePerGas: numberToHex(maxFeePerGas) as `0x${string}`,
        maxPriorityFeePerGas: numberToHex(
          maxPriorityFeePerGas.gt(maxFeePerGas)
            ? maxFeePerGas
            : maxPriorityFeePerGas,
        ) as `0x${string}`,
        type: '0x02',
        accessList: this.tx.accessList || [],
      };
      const common = Common.custom({
        chainId: BigInt(this.tx.chainId),
        defaultHardfork: Hardfork.London,
      });
      const finalizedTransaction = FeeMarketEIP1559Transaction.fromTxData(
        feeMarketTx as FinalizedFeeMarketEthereumTransaction,
        {
          common,
        },
      );
      return {
        transaction: feeMarketTx,
        gasLimit: feeMarketTx.gasLimit,
        baseFeePerGas: numberToHex(baseFeePerGas!),
        maxFeePerGas: numberToHex(feeMarket.maxFeePerGas),
        maxPriorityFeePerGas: numberToHex(feeMarket.maxPriorityFeePerGas),
        formattedFeeHistory,
        finalizedTransaction,
      };
    }
  }

  /**
   * Fork: the transaction of every fee tier, all from one look at the network,
   * so what a popup shows for a tier is the transaction it signs. With
   * `sendAll`, the balance, each tier sends what its own fee leaves of it.
   */
  async prepareTiers(sendAll?: bigint): Promise<PreparedTransaction> {
    if (sendAll !== undefined) return this.prepareSendAll(sendAll);
    const market = await this.lookUpMarket();
    return this.prepareFor(market);
  }

  private async prepareSendAll(balance: bigint): Promise<PreparedTransaction> {
    const { tx } = this;
    const { fee } = (await this.prepareTiers()).tiers[GasPriceTypes.FASTEST];
    // Gas is estimated for about what will be sent: some nodes refuse an
    // amount that leaves nothing for the fee.
    const value = balance > fee ? balance - fee : 0n;
    this.tx = { ...tx, value: numberToHex(value.toString()) as `0x${string}` };
    const market = await this.lookUpMarket();
    const { l1Fee, tiers } = await this.prepareFor(market);
    const left = (type: GasPriceTypes) => {
      const amount = balance - tiers[type as keyof typeof tiers].fee;
      return amount > 0n ? amount : 0n;
    };
    const prepared = await this.prepareFor(market, { l1Fee, valueOf: left });
    this.tx = tx;
    return prepared;
  }

  private async prepareFor(
    market: Market,
    sendAll?: { l1Fee: bigint; valueOf: (type: GasPriceTypes) => bigint },
  ): Promise<PreparedTransaction> {
    const types = [
      GasPriceTypes.ECONOMY,
      GasPriceTypes.REGULAR,
      GasPriceTypes.FAST,
      GasPriceTypes.FASTEST,
    ] as const;
    const transactions = types.map(
      gasPriceType =>
        this.buildTransaction(market, {
          gasPriceType,
          value: sendAll?.valueOf(gasPriceType),
        }).finalizedTransaction,
    );
    const l1Fee =
      sendAll?.l1Fee ??
      BigInt((await this.getOPfees(transactions[0])).toString());
    return {
      tiers: Object.fromEntries(
        types.map((type, i) => [
          type,
          {
            transaction: transactions[i],
            fee: maxGasCost(transactions[i]) + l1Fee,
          },
        ]),
      ) as PreparedTransaction['tiers'],
      l1Fee,
      nextNonce: BigInt(market.nonce),
      goingPrice: BigInt(market.gasPrice ?? market.baseFeePerGas),
      preparedAt: Date.now(),
    };
  }

  /**
   * Fork: each tier's price per gas, for Speed up and Cancel. Set `gasLimit`
   * and `nonce` on the transaction first, or this estimates and looks them up.
   */
  async getTierFees(): Promise<Record<GasPriceTypes, FeeFields>> {
    const { gasPrice, baseFeePerGas, formattedFeeHistory } =
      await this.finalizeTransaction({ gasPriceType: GasPriceTypes.ECONOMY });
    const big = (bn: BNType) => BigInt(bn.toString());
    const tierFees = (type: GasPriceTypes): FeeFields => {
      if (gasPrice) return { gasPrice: big(getGasBasedOnType(gasPrice, type)) };
      const { maxFeePerGas, maxPriorityFeePerGas } = this.getFeeMarketGasInfo(
        baseFeePerGas!,
        formattedFeeHistory!,
        type,
      );
      return {
        maxFeePerGas: big(maxFeePerGas),
        maxPriorityFeePerGas: big(
          maxPriorityFeePerGas.gt(maxFeePerGas)
            ? maxFeePerGas
            : maxPriorityFeePerGas,
        ),
      };
    };
    return {
      [GasPriceTypes.ECONOMY]: tierFees(GasPriceTypes.ECONOMY),
      [GasPriceTypes.REGULAR]: tierFees(GasPriceTypes.REGULAR),
      [GasPriceTypes.FAST]: tierFees(GasPriceTypes.FAST),
      [GasPriceTypes.FASTEST]: tierFees(GasPriceTypes.FASTEST),
    };
  }
}

export default Transaction;
