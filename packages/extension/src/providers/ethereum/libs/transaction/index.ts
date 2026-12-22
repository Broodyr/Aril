import Web3Eth, { FeeHistoryResult } from 'web3-eth';
import {
  EthereumTransaction,
  FinalizedFeeMarketEthereumTransaction,
  FinalizedLegacyEthereumTransaction,
  FormattedFeeHistory,
  GasCosts,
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
  /**
   * Fork: the gas price part of a total that includes the L1 fee. Where L1 is
   * most of the fee (Scroll, opBNB), a small rise since the total was shown
   * used to leave little or even less than nothing for gas; never go below
   * the going price.
   */
  private l2PriceFromTotal(
    total: BNType,
    opFee: BNType,
    gasLimit: string,
    goingPrice: BNType,
  ): BNType {
    const price = total.sub(opFee).div(toBN(gasLimit));
    return price.lt(goingPrice) ? goingPrice : price;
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

  private async buildTransaction(
    market: Market,
    options: TransactionOptions,
  ): Promise<FinalizedTransaction> {
    const { nonce, gasLimit } = market;
    if (market.gasPrice !== undefined) {
      const { gasPrice } = market;
      const legacyTx: FinalizedLegacyEthereumTransaction = {
        to: this.tx.to || undefined,
        chainId: this.tx.chainId,
        data: this.tx.data || '0x',
        from: this.tx.from,
        gasLimit,
        gasPrice: !options.totalGasPrice
          ? (numberToHex(
              getGasBasedOnType(gasPrice, options.gasPriceType),
            ) as `0x${string}`)
          : (numberToHex(
              options.totalGasPrice.div(toBN(gasLimit)),
            ) as `0x${string}`),
        nonce: this.tx.nonce || (numberToHex(nonce) as `0x${string}`),
        value: this.tx.value || '0x0',
      };
      const common = Common.custom({
        chainId: BigInt(this.tx.chainId),
      });
      let finalizedTransaction = LegacyTransaction.fromTxData(
        legacyTx as FinalizedLegacyEthereumTransaction,
        {
          common,
        },
      );
      if (options.totalGasPrice) {
        // Fork: opBNB's base fee is 0, so it comes through here, with an L1 fee.
        const opFee = await this.getOPfees(finalizedTransaction);
        if (opFee.gtn(0)) {
          legacyTx.gasPrice = numberToHex(
            this.l2PriceFromTotal(
              options.totalGasPrice,
              opFee,
              gasLimit,
              getGasBasedOnType(gasPrice, options.gasPriceType),
            ),
          ) as `0x${string}`;
          finalizedTransaction = LegacyTransaction.fromTxData(
            legacyTx as FinalizedLegacyEthereumTransaction,
            {
              common,
            },
          );
        }
      }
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
      let maxFeePerGas = !options.totalGasPrice
        ? feeMarket.maxFeePerGas
        : options.totalGasPrice.div(toBN(gasLimit));
      const maxPriorityFeePerGas = feeMarket.maxPriorityFeePerGas;
      const feeMarketTx: FinalizedFeeMarketEthereumTransaction = {
        to: this.tx.to || undefined,
        chainId: this.tx.chainId,
        data: this.tx.data || '0x',
        from: this.tx.from,
        gasLimit,
        nonce: this.tx.nonce || (numberToHex(nonce) as `0x${string}`),
        value: this.tx.value || '0x0',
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
      let finalizedTransaction = FeeMarketEIP1559Transaction.fromTxData(
        feeMarketTx as FinalizedFeeMarketEthereumTransaction,
        {
          common,
        },
      );
      if (options.totalGasPrice) {
        const opFee = await this.getOPfees(finalizedTransaction);
        if (opFee.gtn(0)) {
          maxFeePerGas = this.l2PriceFromTotal(
            options.totalGasPrice,
            opFee,
            gasLimit,
            feeMarket.maxFeePerGas,
          );
          feeMarketTx.maxFeePerGas = numberToHex(maxFeePerGas) as `0x${string}`;
          feeMarketTx.maxPriorityFeePerGas = numberToHex(
            maxPriorityFeePerGas.gt(maxFeePerGas)
              ? maxFeePerGas
              : maxPriorityFeePerGas,
          ) as `0x${string}`;
          finalizedTransaction = FeeMarketEIP1559Transaction.fromTxData(
            feeMarketTx as FinalizedFeeMarketEthereumTransaction,
            {
              common,
            },
          );
        }
      }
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
   * Create a sendable transaction
   *
   * Gathers last live bits of data required to send the transaction then
   * creates a sendable transaction from it
   */
  async getFinalizedTransaction(
    options: TransactionOptions,
  ): Promise<LegacyTransaction | FeeMarketEIP1559Transaction> {
    const { finalizedTransaction } = await this.finalizeTransaction(options);
    return finalizedTransaction;
  }

  /**
   * Fork: the transaction of every fee tier, all from one look at the network,
   * so what a popup shows for a tier is the transaction it signs.
   */
  async prepareTiers(): Promise<PreparedTransaction> {
    const market = await this.lookUpMarket();
    const types = [
      GasPriceTypes.ECONOMY,
      GasPriceTypes.REGULAR,
      GasPriceTypes.FAST,
      GasPriceTypes.FASTEST,
    ] as const;
    const transactions = await Promise.all(
      types.map(gasPriceType =>
        this.buildTransaction(market, { gasPriceType }).then(
          ({ finalizedTransaction }) => finalizedTransaction,
        ),
      ),
    );
    const l1Fee = BigInt((await this.getOPfees(transactions[0])).toString());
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

  async getMessageToSign(options: TransactionOptions): Promise<Uint8Array> {
    const tx = await this.getFinalizedTransaction(options);
    return tx.getHashedMessageToSign();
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

  async getGasCosts(): Promise<GasCosts> {
    const {
      gasLimit,
      gasPrice,
      baseFeePerGas,
      formattedFeeHistory,
      finalizedTransaction,
    } = await this.finalizeTransaction({
      gasPriceType: GasPriceTypes.ECONOMY,
    });
    if (gasPrice) {
      // Fork: a legacy chain can have an L1 fee too (opBNB).
      const opFee = await this.getOPfees(finalizedTransaction);
      return {
        [GasPriceTypes.ECONOMY]: numberToHex(
          getGasBasedOnType(gasPrice, GasPriceTypes.ECONOMY)
            .mul(toBN(gasLimit))
            .add(opFee),
        ),
        [GasPriceTypes.REGULAR]: numberToHex(
          getGasBasedOnType(gasPrice, GasPriceTypes.REGULAR)
            .mul(toBN(gasLimit))
            .add(opFee),
        ),
        [GasPriceTypes.FAST]: numberToHex(
          getGasBasedOnType(gasPrice, GasPriceTypes.FAST)
            .mul(toBN(gasLimit))
            .add(opFee),
        ),
        [GasPriceTypes.FASTEST]: numberToHex(
          getGasBasedOnType(gasPrice, GasPriceTypes.FASTEST)
            .mul(toBN(gasLimit))
            .add(opFee),
        ),
      };
    } else {
      const opFee = await this.getOPfees(finalizedTransaction);
      return {
        [GasPriceTypes.ECONOMY]: numberToHex(
          this.getFeeMarketGasInfo(
            baseFeePerGas!,
            formattedFeeHistory!,
            GasPriceTypes.ECONOMY,
          )
            .maxFeePerGas.mul(toBN(gasLimit))
            .add(opFee),
        ),
        [GasPriceTypes.REGULAR]: numberToHex(
          this.getFeeMarketGasInfo(
            baseFeePerGas!,
            formattedFeeHistory!,
            GasPriceTypes.REGULAR,
          )
            .maxFeePerGas.mul(toBN(gasLimit))
            .add(opFee),
        ),
        [GasPriceTypes.FAST]: numberToHex(
          this.getFeeMarketGasInfo(
            baseFeePerGas!,
            formattedFeeHistory!,
            GasPriceTypes.FAST,
          )
            .maxFeePerGas.mul(toBN(gasLimit))
            .add(opFee),
        ),
        [GasPriceTypes.FASTEST]: numberToHex(
          this.getFeeMarketGasInfo(
            baseFeePerGas!,
            formattedFeeHistory!,
            GasPriceTypes.FASTEST,
          )
            .maxFeePerGas.mul(toBN(gasLimit))
            .add(opFee),
        ),
      };
    }
  }
}

export default Transaction;
