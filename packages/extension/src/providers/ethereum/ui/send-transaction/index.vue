<template>
  <div class="container">
    <!-- Loading State -->
    <div v-if="isLoadingAssets" class="send-transaction__loading">
      <div class="send-transaction__loading-content">
        <div class="send-transaction__loading-spinner"></div>
        <p class="send-transaction__loading-text">Loading...</p>
      </div>
    </div>

    <div v-else-if="loadError" class="send-transaction">
      <send-header @close="close" />
      <send-alert :error-msg="`Couldn't load your balances: ${loadError}`" />
      <div class="send-transaction__buttons">
        <div class="send-transaction__buttons-cancel">
          <base-button title="Cancel" :click="close" :no-background="true" />
        </div>
        <div class="send-transaction__buttons-send">
          <base-button title="Try again" :click="loadAssets" />
        </div>
      </div>
    </div>

    <div v-else-if="!!selected" class="send-transaction">
      <send-header @close="close" />

      <send-address-input
        ref="addressInputFrom"
        :from="true"
        :value="addressFrom"
        :network="network"
        :disable-direct-input="true"
        @click="toggleSelectContactFrom(true)"
        @update:input-address="inputAddressFrom"
        @toggle:show-contacts="toggleSelectContactFrom"
      />

      <send-from-contacts-list
        :show-accounts="isOpenSelectContactFrom"
        :account-info="accountInfo"
        :address="addressFrom"
        :network="network"
        @selected:account="selectAccountFrom"
        @close="toggleSelectContactFrom"
      />

      <send-address-input
        ref="addressInputTo"
        :value="addressTo"
        :network="network"
        @update:input-address="inputAddressTo"
        @toggle:show-contacts="toggleSelectContactTo"
      />

      <send-contacts-list
        :show-accounts="isOpenSelectContactTo"
        :account-info="accountInfo"
        :address="addressTo"
        :network="network"
        @selected:account="selectAccountTo"
        @update:paste-from-clipboard="
          () => {
            addressInputTo.pasteFromClipboard();
            toggleSelectContactTo(false);
          }
        "
        @close="toggleSelectContactTo"
      />

      <send-token-select
        :token="selectedAsset"
        @update:toggle-token-select="toggleSelectToken"
      />

      <assets-select-list
        v-model="isOpenSelectToken"
        :assets="accountAssets"
        :is-loading="isLoadingAssets"
        @update:select-asset="selectToken"
      />

      <send-input-amount
        :amount="amount"
        :show-max="showMax"
        :price="selectedAsset.price"
        :has-enough-balance="hasEnoughBalance"
        @update:input-amount="inputAmount"
        @update:input-set-max="setMaxValue"
      />

      <send-fee-select
        :in-swap="false"
        :selected="selectedFee"
        :fee="gasCostValues[selectedFee]"
        @open-popup="toggleSelectFee"
      />

      <transaction-fee-view
        v-model="isOpenSelectFee"
        :fees="gasCostValues"
        :selected="selectedFee"
        :is-header="true"
        @gas-type-changed="selectFee"
      />

      <send-alert v-show="errorMsg" :error-msg="errorMsg" />

      <div class="send-transaction__buttons">
        <div class="send-transaction__buttons-cancel">
          <base-button title="Cancel" :click="close" :no-background="true" />
        </div>
        <div class="send-transaction__buttons-send">
          <base-button
            :title="sendButtonTitle"
            :click="sendAction"
            :disabled="!isValidSend"
          />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, PropType, computed, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { debounce, once } from 'lodash';
import SendHeader from '@/providers/common/ui/send-transaction/send-header.vue';
import SendAddressInput from './components/send-address-input.vue';
import SendFromContactsList from '@/providers/common/ui/send-transaction/send-from-contacts-list.vue';
import SendContactsList from '@/providers/common/ui/send-transaction/send-contacts-list.vue';
import AssetsSelectList from '@action/views/assets-select-list/index.vue';
import SendTokenSelect from './components/send-token-select.vue';
import SendAlert from './components/send-alert.vue';
import SendInputAmount from '@/providers/common/ui/send-transaction/send-input-amount.vue';
import SendFeeSelect from '@/providers/common/ui/send-transaction/send-fee-select.vue';
import TransactionFeeView from '@action/views/transaction-fee/index.vue';
import BaseButton from '@action/components/base-button/index.vue';
import { AccountsHeaderData } from '@action/types/account';
import { numberToHex, toBN } from 'web3-utils';
import { GasPriceTypes, GasFeeType } from '@/providers/common/types';
import { EvmNetwork } from '../../types/evm-network';
import { Erc20Token } from '../../types/erc20-token';
import BigNumber from 'bignumber.js';
import { defaultGasCostVals } from '@/providers/common/libs/default-vals';
import Transaction from '@/providers/ethereum/libs/transaction';
import Web3Eth from 'web3-eth';
import {
  NATIVE_TOKEN_ADDRESS,
  MAX_UNAVAILABLE_NETWORKS,
} from '../../libs/common';
import { fromBase, toBase, isValidDecimals } from '@enkryptcom/utils';
import erc20 from '../../libs/abi/erc20';
import { SendTransactionDataType, VerifyTransactionParams } from '../types';
import {
  formatFloatingPointValue,
  isNumericPositive,
} from '@/libs/utils/number-formatter';
import { routes as RouterNames } from '@/ui/action/router';
import PublicKeyRing from '@/libs/keyring/public-keyring';
import { GenericNameResolver, CoinType } from '@/libs/name-resolver';
import { NetworkNames } from '@enkryptcom/types';
import { trackSendEvents } from '@/libs/metrics';
import { SendEventType } from '@/libs/metrics/types';
import RecentlySentAddressesState from '@/libs/recently-sent-addresses';
import { parseCurrency } from '@/ui/action/utils/filters';
import { fillPrices, worth } from '@/libs/market-data/prices';
import { toFeeInfo } from '@/providers/common/libs/fee-info';
import { isWalletRestricted } from '@/libs/utils/screening';

const props = defineProps({
  network: {
    type: Object as PropType<EvmNetwork>,
    default: () => ({}),
  },
  accountInfo: {
    type: Object as PropType<AccountsHeaderData>,
    default: () => ({}),
  },
});

const loadingAsset = new Erc20Token({
  icon: props.network.icon,
  symbol: 'Loading',
  balance: '0',
  name: 'loading',
  contract: '0x0',
  decimals: 18,
});

const route = useRoute();
const router = useRouter();

const nameResolver = new GenericNameResolver();
const addressInputTo = ref();
const selected: string = route.params.id as string;
const tokenParamData: { contract?: string } = JSON.parse(
  route.params.tokenData ? (route.params.tokenData as string) : '{}',
);
const accountAssets = ref<Erc20Token[]>([]);
const selectedAsset = ref<Erc20Token | Partial<Erc20Token>>(loadingAsset);
const amount = ref<string>('');
const isEstimateValid = ref(true);
const isRestricted = ref(false);
const hasValidDecimals = computed(() => {
  return isValidDecimals(sendAmount.value, selectedAsset.value.decimals!);
});
const hasPositiveSendAmount = computed(() => {
  return isNumericPositive(sendAmount.value);
});
const hasEnoughBalance = computed(() => {
  if (!hasValidDecimals.value) {
    return false;
  }
  if (!hasPositiveSendAmount.value) {
    return false;
  }
  // check if valid sendAmount.value
  if (!isNumericPositive(sendAmount.value)) {
    return false;
  }

  // check if user has enough balance for fees
  if (
    toBN(
      toBase(
        gasCostValues.value[selectedFee.value].nativeValue,
        props.network.decimals,
      ),
    ).gt(toBN(nativeBalance.value))
  ) {
    return false;
  }

  return toBN(selectedAsset.value.balance ?? '0').gte(
    toBN(toBase(sendAmount.value ?? '0', selectedAsset.value.decimals!)),
  );
});

const sendAmount = computed(() => {
  if (isMaxSelected.value) {
    return parseFloat(assetMaxValue.value) < 0 ? '0' : assetMaxValue.value;
  } else if (amount.value && amount.value !== '') return amount.value;
  return '0';
});

const isMaxSelected = ref<boolean>(false);
const selectedFee = ref<GasPriceTypes>(
  props.network.name === NetworkNames.Ethereum || NetworkNames.Binance
    ? GasPriceTypes.REGULAR
    : GasPriceTypes.ECONOMY,
);
/** in the network's coin; null until the first estimate */
const gasCosts = ref<Record<GasPriceTypes, string> | null>(null);
const gasCostValues = computed<GasFeeType>(() => {
  const costs = gasCosts.value;
  if (!costs) return defaultGasCostVals;
  const read = (type: GasPriceTypes) =>
    toFeeInfo(
      costs[type],
      props.network.currencyName,
      accountAssets.value[0]?.price,
    );
  return {
    [GasPriceTypes.ECONOMY]: read(GasPriceTypes.ECONOMY),
    [GasPriceTypes.REGULAR]: read(GasPriceTypes.REGULAR),
    [GasPriceTypes.FAST]: read(GasPriceTypes.FAST),
    [GasPriceTypes.FASTEST]: read(GasPriceTypes.FASTEST),
  };
});
const addressFrom = ref<string>(
  props.accountInfo.selectedAccount?.address ?? '',
);
const addressTo = ref<string>('');
const isLoadingAssets = ref(true);
/** why the balances couldn't be loaded */
const loadError = ref('');

const showMax = computed(() => {
  if (selectedAsset.value.contract !== NATIVE_TOKEN_ADDRESS) return true;
  if (MAX_UNAVAILABLE_NETWORKS.includes(props.network.name)) return false;
  return true;
});

const nativeBalance = computed(() => {
  const accountIndex = props.accountInfo.activeAccounts.findIndex(
    acc => acc.address === addressFrom.value,
  );

  if (accountIndex !== -1) {
    const balance = props.accountInfo.activeBalances[accountIndex];

    if (balance !== '~') {
      return toBase(balance, props.network.decimals);
    }
  }

  return '0';
});

onMounted(async () => {
  trackSendEvents(SendEventType.SendOpen, { network: props.network.name });
  loadAssets();
});

const TxInfo = computed<SendTransactionDataType>(() => {
  const web3 = new Web3Eth();
  const value =
    selectedAsset.value.contract === NATIVE_TOKEN_ADDRESS
      ? numberToHex(toBase(sendAmount.value, props.network.decimals))
      : '0x0';
  const toAddress =
    selectedAsset.value.contract === NATIVE_TOKEN_ADDRESS
      ? addressTo.value
      : selectedAsset.value.contract;
  const erc20Contract = new web3.Contract(erc20 as any);
  const data =
    selectedAsset.value.contract === NATIVE_TOKEN_ADDRESS
      ? '0x'
      : erc20Contract.methods
          .transfer(
            addressTo.value.toLowerCase(),
            toBase(sendAmount.value, selectedAsset.value.decimals!),
          )
          .encodeABI();
  return {
    chainId: props.network.chainID,
    from: addressFrom.value as `0x{string}`,
    value: value as `0x${string}`,
    to: toAddress!.toLowerCase() as `0x${string}`,
    data: data as `0x${string}`,
  };
});
const Tx = computed(() => {
  const web3 = new Web3Eth(props.network.node);
  const tx = new Transaction(TxInfo.value, web3);
  return tx;
});

/**
 * Native balance after the transaction in the base unit of the
 * native currency (eg in WETH, Lamports, Satoshis, ...)
 */
const nativeBalanceAfterTransactionInBaseUnits = computed(() => {
  if (
    nativeBalance.value &&
    selectedAsset.value &&
    selectedAsset.value.contract &&
    amount.value !== '' &&
    isValidDecimals(sendAmount.value, selectedAsset.value.decimals!)
  ) {
    let endingAmount = toBN(nativeBalance.value);

    if (selectedAsset.value.contract === NATIVE_TOKEN_ADDRESS) {
      const locAmount = isNumericPositive(amount.value) ? amount.value : '0';
      const rawAmount = toBN(
        toBase(locAmount ?? '0', selectedAsset.value.decimals!),
      );
      endingAmount = endingAmount.sub(rawAmount);
    }

    endingAmount = endingAmount.sub(
      toBN(
        toBase(
          gasCostValues.value[selectedFee.value].nativeValue,
          props.network.decimals,
        ),
      ),
    );

    return endingAmount;
  }

  return toBN(0);
});

/**
 * Native balance after the transaction in the human unit of the
 * native currency (eg in ETH, SOL, BTC, ...)
 */
const nativeBalanceAfterTransactionInHumanUnits = computed(() => {
  return fromBase(
    nativeBalanceAfterTransactionInBaseUnits.value.abs().toString(),
    props.network.decimals,
  );
});

/** what is short, in dollars if the coin has a price */
const shortInUsd = computed(() => {
  const value = worth(
    nativeBalanceAfterTransactionInHumanUnits.value,
    accountAssets.value[0]?.price,
  );
  return value ? ` (${parseCurrency(value)})` : '';
});

const errorMsg = computed(() => {
  if (isRestricted.value) {
    return `Restricted Address`;
  }

  if (!hasValidDecimals.value) {
    return `Too many decimals.`;
  }

  if (!hasPositiveSendAmount.value) {
    return `Invalid amount.`;
  }

  if (
    !hasEnoughBalance.value &&
    nativeBalanceAfterTransactionInBaseUnits.value.isNeg()
  ) {
    return `Not enough funds. You are
      ~${formatFloatingPointValue(nativeBalanceAfterTransactionInHumanUnits.value).value}
      ${props.network.currencyName}${shortInUsd.value} short.`;
  }

  if (!props.network.isAddress(addressTo.value) && addressTo.value !== '') {
    return `Invalid to address.`;
  }

  if (!isValidDecimals(sendAmount.value, selectedAsset.value.decimals!)) {
    return `Invalid decimals for ${selectedAsset.value.symbol}.`;
  }

  if (new BigNumber(sendAmount.value).gt(assetMaxValue.value)) {
    return `Not enough balance.`;
  }

  // Fork: a failed estimate used to just grey out Send.
  if (!isEstimateValid.value) {
    return `Couldn't estimate the network fee: the network may be unreachable, or this transaction would fail.`;
  }

  return '';
});

const setTransactionFees = (tx: Transaction) => {
  return tx
    .getGasCosts()
    .then(async gasvals => {
      const getConvertedVal = (type: GasPriceTypes) =>
        fromBase(gasvals[type], props.network.decimals);
      gasCosts.value = {
        [GasPriceTypes.ECONOMY]: getConvertedVal(GasPriceTypes.ECONOMY),
        [GasPriceTypes.REGULAR]: getConvertedVal(GasPriceTypes.REGULAR),
        [GasPriceTypes.FAST]: getConvertedVal(GasPriceTypes.FAST),
        [GasPriceTypes.FASTEST]: getConvertedVal(GasPriceTypes.FASTEST),
      };
      isEstimateValid.value = true;
    })
    .catch(e => {
      console.error('Error while fetching gas costs', e);
      isEstimateValid.value = false;
    });
};

const setBaseCosts = () => {
  const web3 = new Web3Eth(props.network.node);
  const tx = new Transaction(
    {
      chainId: props.network.chainID,
      from: props.accountInfo.selectedAccount!.address as `0x{string}`,
      value: '0x0',
      to: NATIVE_TOKEN_ADDRESS,
    },
    web3,
  );
  updateTransactionFees(tx);
};
let assetsLoad = 0;
/** Whether the balances are there. Doesn't wait for their prices. */
const fetchAssets = async (): Promise<boolean> => {
  const load = ++assetsLoad;
  accountAssets.value = [];
  selectedAsset.value = loadingAsset;
  isLoadingAssets.value = true;
  loadError.value = '';
  try {
    const allAssets = (await props.network.getAllTokens(
      addressFrom.value,
    )) as Erc20Token[];
    if (load !== assetsLoad) return false;
    const { contract } = tokenParamData;
    const toSend = contract
      ? allAssets.find(asset => asset.contract === contract)
      : allAssets[0];
    if (!toSend) throw new Error('This token is missing from the answer');
    accountAssets.value = allAssets;
    selectedAsset.value = toSend;
    fillPrices(accountAssets.value);
    return true;
  } catch (e: any) {
    if (load !== assetsLoad) return false;
    console.error(e);
    loadError.value = e?.message ?? String(e);
    return false;
  } finally {
    if (load === assetsLoad) isLoadingAssets.value = false;
  }
};

// Fork (WP12): the exposed-account card opens Send with its target and Max
// (see network-assets-evm-exposed-banner.vue)
const applyMove = once(() => {
  const moveTo = route.query.moveTo as string | undefined;
  if (moveTo && props.network.isAddress(moveTo)) addressTo.value = moveTo;
  if (route.query.max === '1') setMaxValue();
});
const loadAssets = async () => {
  if (!(await fetchAssets())) return;
  if (!gasCosts.value) setBaseCosts();
  applyMove();
};

const sendButtonTitle = computed(() => {
  let title = 'Send';
  if (Number(sendAmount.value) > 0)
    title =
      'Send ' +
      formatFloatingPointValue(sendAmount.value).value +
      ' ' +
      selectedAsset.value?.symbol; // Fork: real casing (stETH)

  return title;
});

const isValidSend = computed<boolean>(() => {
  if (isRestricted.value) return false;
  if (!isInputsValid.value) return false;
  if (nativeBalanceAfterTransactionInBaseUnits.value.isNeg()) return false;
  if (!isEstimateValid.value) return false;
  return true;
});

const isInputsValid = computed<boolean>(() => {
  if (!props.network.isAddress(addressTo.value)) return false;
  if (!isValidDecimals(sendAmount.value, selectedAsset.value.decimals!)) {
    return false;
  }

  const sendAmountBigNumber = new BigNumber(sendAmount.value);
  if (sendAmountBigNumber.isNaN()) return false;
  if (sendAmountBigNumber.gt(assetMaxValue.value)) return false;
  if (gasCostValues.value.REGULAR.nativeValue === '0') return false;
  if (!isNumericPositive(sendAmount.value)) return false;
  return true;
});

const updateTransactionFees = (tx: Transaction) => {
  if (isMaxSelected.value) {
    amount.value = '';
  }
  setTransactionFees(tx).then(() => {
    if (isMaxSelected.value) {
      amount.value =
        parseFloat(assetMaxValue.value) < 0 ? '0' : assetMaxValue.value;
    }
  });
};

const isOpenSelectContactFrom = ref<boolean>(false);
const isOpenSelectContactTo = ref<boolean>(false);
const isOpenSelectToken = ref<boolean>(false);

const isOpenSelectFee = ref<boolean>(false);

watch([isInputsValid, addressTo, selectedAsset], () => {
  if (isInputsValid.value) {
    updateTransactionFees(Tx.value);
  }
});

const close = () => {
  trackSendEvents(SendEventType.SendDecline, {
    network: props.network.name,
  });
  router.go(-1);
};

const assetMaxValue = computed(() => {
  if (selectedAsset.value.contract === NATIVE_TOKEN_ADDRESS) {
    return fromBase(
      toBN(selectedAsset.value.balance || '0')
        .sub(
          toBN(
            toBase(
              gasCostValues.value[selectedFee.value].nativeValue,
              selectedAsset.value.decimals!,
            ),
          ),
        )
        .toString(),
      selectedAsset.value.decimals!,
    );
  } else
    return fromBase(
      selectedAsset.value.balance!,
      selectedAsset.value.decimals!,
    );
});
const setMaxValue = () => {
  isMaxSelected.value = true;
  if (isInputsValid.value) {
    updateTransactionFees(Tx.value);
  }
};
const inputAddressFrom = (text: string) => {
  addressFrom.value = text;
};

const inputAddressTo = async (text: string) => {
  const debounceResolve = debounce(() => {
    nameResolver
      .resolveName(text, [props.network.name as CoinType, 'ETH'])
      .then(resolved => {
        if (resolved) {
          addressTo.value = resolved;
        }
      });
  }, 500);
  debounceResolve();
  addressTo.value = text;
};

const toggleSelectContactFrom = (open: boolean) => {
  isOpenSelectContactFrom.value = open;
};

const toggleSelectContactTo = (open: boolean) => {
  isOpenSelectContactTo.value = open;
};

const toggleSelectToken = () => {
  isOpenSelectToken.value = !isOpenSelectToken.value;
};

const selectAccountFrom = (account: string) => {
  addressFrom.value = account;
  isOpenSelectContactFrom.value = false;
  loadAssets();
  isWalletRestricted(account).then(res => (isRestricted.value = res));
};

const selectAccountTo = (account: string) => {
  addressTo.value = account;
  isOpenSelectContactTo.value = false;
};

const selectToken = (token: Erc20Token) => {
  inputAmount('0');
  selectedAsset.value = token;
  isOpenSelectToken.value = false;
};

const inputAmount = (inputAmount: string) => {
  if (inputAmount === '') {
    inputAmount = '0';
  }
  const inputAmountBn = new BigNumber(inputAmount);
  isMaxSelected.value = false;
  amount.value = inputAmountBn.lt(0) ? '0' : inputAmount;
  if (isInputsValid.value) {
    updateTransactionFees(Tx.value);
  }
};

const toggleSelectFee = () => {
  isOpenSelectFee.value = !isOpenSelectFee.value;
};

const selectFee = (type: GasPriceTypes) => {
  selectedFee.value = type;
  isOpenSelectFee.value = false;
  if (isMaxSelected.value && isInputsValid.value)
    updateTransactionFees(Tx.value);
};

const recentlySentAddresses = new RecentlySentAddressesState();

const sendAction = async () => {
  await recentlySentAddresses.addRecentlySentAddress(
    props.network,
    addressTo.value,
  );

  const keyring = new PublicKeyRing();
  const fromAccountInfo = await keyring.getAccount(
    addressFrom.value.toLowerCase(),
  );
  const txVerifyInfo: VerifyTransactionParams = {
    TransactionData: TxInfo.value,
    toToken: {
      amount: toBase(sendAmount.value, selectedAsset.value.decimals!),
      decimals: selectedAsset.value.decimals!,
      icon: selectedAsset.value.icon as string,
      symbol: selectedAsset.value.symbol || 'unknown',
      valueUSD: worth(sendAmount.value, selectedAsset.value.price) ?? null,
      name: selectedAsset.value.name || '',
      price: selectedAsset.value.price ?? null,
    },
    fromAddress: fromAccountInfo.address,
    fromAddressName: fromAccountInfo.name,
    gasFee: gasCostValues.value[selectedFee.value],
    gasPriceType: selectedFee.value,
    toAddress: addressTo.value,
  };

  const routedRoute = router.resolve({
    name: RouterNames.verify.name,
    query: {
      id: selected,
      txData: Buffer.from(JSON.stringify(txVerifyInfo), 'utf8').toString(
        'base64',
      ),
    },
  });

  router.push(routedRoute);
};
</script>

<style lang="less" scoped>
@import '@action/styles/theme.less';
@import '@action/styles/custom-scroll.less';

.container {
  width: 100%;
  height: 600px;
  background-color: @primaryBg;
  box-shadow: 0px 0px 3px rgba(0, 0, 0, 0.16);
  margin: 0;
  box-sizing: border-box;
  position: relative;
  overflow: hidden;

  &::before {
    content: '';
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    height: 200px;
    pointer-events: none;
    z-index: 0;
  }
}

.send-transaction {
  width: 100%;
  height: 100%;
  box-sizing: border-box;
  position: relative;
  display: flex;
  flex-direction: column;
  padding-bottom: 88px;
  overflow-y: auto;
  overflow-x: hidden;
  z-index: 1;
  animation: fadeInUp 300ms ease-out;

  @keyframes fadeInUp {
    from {
      opacity: 0;
      transform: translateY(8px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }

  &::-webkit-scrollbar {
    width: 4px;
  }

  &::-webkit-scrollbar-track {
    background: transparent;
  }

  &::-webkit-scrollbar-thumb {
    background: @black01;
    border-radius: 4px;
  }

  &__buttons {
    position: absolute;
    left: 0;
    bottom: 0;
    padding: 16px 24px 24px 24px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-direction: row;
    width: 100%;
    box-sizing: border-box;

    gap: 12px;
    z-index: 10;

    &-cancel {
      flex: 1;
      min-width: 0;

      :deep(.base-button) {
        border: 1.5px solid @black01;
        border-radius: 12px;
        font-weight: 600;
        transition: all 200ms ease-in-out;

        &:hover {
          border-color: @black02;
          background: @black002;
        }
      }
    }

    &-send {
      flex: 1.3;
      min-width: 0;

      :deep(.base-button) {
        border-radius: 12px;
        font-weight: 600;
        box-shadow: 0 4px 12px rgba(98, 126, 234, 0.3);
        transition: all 200ms ease-in-out;

        &:hover:not(:disabled) {
          transform: translateY(-1px);
          box-shadow: 0 6px 16px rgba(98, 126, 234, 0.4);
        }

        &:active:not(:disabled) {
          transform: translateY(0);
        }

        &:disabled {
          background: @darkBg;
          box-shadow: none;
        }
      }
    }
  }

  &__loading {
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-direction: column;

    &-content {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 16px;
    }

    &-spinner {
      width: 48px;
      height: 48px;
      border: 3px solid rgba(98, 126, 234, 0.15);
      border-top-color: #627eea;
      border-radius: 50%;
      animation: spin 1s linear infinite;
    }

    &-text {
      font-size: 15px;
      font-weight: 500;
      color: @secondaryLabel;
      margin: 0;
      letter-spacing: 0.1px;
    }

    @keyframes spin {
      to {
        transform: rotate(360deg);
      }
    }
  }

  // Staggered animation for child elements
  & > *:nth-child(1) {
    animation-delay: 0ms;
  }
  & > *:nth-child(2) {
    animation-delay: 30ms;
  }
  & > *:nth-child(3) {
    animation-delay: 60ms;
  }
  & > *:nth-child(4) {
    animation-delay: 90ms;
  }
  & > *:nth-child(5) {
    animation-delay: 120ms;
  }
  & > *:nth-child(6) {
    animation-delay: 150ms;
  }
  & > *:nth-child(7) {
    animation-delay: 180ms;
  }
  & > *:nth-child(8) {
    animation-delay: 210ms;
  }

  & > * {
    animation: elementFadeIn 250ms ease-out backwards;
  }

  @keyframes elementFadeIn {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }
}
</style>
