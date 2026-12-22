<template>
  <div class="container">
    <!-- Loading State -->
    <div v-if="isLoadingAssets" class="send-transaction__loading">
      <div class="send-transaction__loading-content">
        <div class="send-transaction__loading-spinner"></div>
        <p class="send-transaction__loading-text">Loading...</p>
      </div>
    </div>

    <div v-if="!!selected && !isLoadingAssets" class="send-transaction">
      <send-header
        :is-send-token="isSendToken"
        :is-nft-available="false"
        @close="close"
        @toggle-type="toggleSelector"
      />

      <send-address-input
        ref="addressInputFrom"
        :from="true"
        :value="addressFrom"
        :network="network as BitcoinNetwork"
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
        v-show="!isSplitMove"
        ref="addressInputTo"
        :value="addressTo"
        :network="network as BitcoinNetwork"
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
        v-if="isSendToken"
        :token="selectedAsset"
        @update:toggle-token-select="toggleSelectToken"
      />

      <assets-select-list
        v-model="isOpenSelectToken"
        :is-send="true"
        :assets="accountAssets"
        :is-loading="isLoadingAssets"
        @update:select-asset="selectToken"
      />

      <send-nft-select
        v-if="!isSendToken"
        :item="selectedNft"
        :is-sending-disabled="false"
        @toggle-select="toggleSelectNft"
      />

      <nft-select-list
        v-if="!isSendToken"
        v-model="isOpenSelectNft"
        :address="addressFrom"
        :network="network"
        :selected-nft="paramNFTData"
        @select-nft="selectNFT"
      />

      <send-input-amount
        v-if="isSendToken && !isSplitMove"
        :amount="amount"
        :show-max="showMax"
        :fiat-value="selectedAsset.price"
        :has-enough-balance="!isInsufficient"
        @update:input-amount="inputAmount"
        @update:input-set-max="setMaxValue"
      />
      <p v-if="moveNote" class="send-transaction__warning">
        {{ moveNote }}
      </p>
      <p v-if="coinsNote && !isAlertShown" class="send-transaction__note">
        {{ coinsNote }}
      </p>
      <p v-if="dustInSend" class="send-transaction__warning">
        This send spends
        {{ dustInSend === 1 ? 'a small coin' : `${dustInSend} small coins` }}
        on an address you had already used. It may be dust sent to track you:
        spending it with other coins can publicly link your addresses. You can
        hold it back under Coins.
      </p>
      <send-fee-select
        :in-swap="false"
        :selected="selectedFee"
        :fee="displayedFee"
        :eta="feeEta"
        @open-popup="toggleSelectFee"
      />

      <transaction-fee-view
        v-model="isOpenSelectFee"
        :fees="gasCostValues"
        :selected="selectedFee"
        :eta="feeEta"
        :custom-fee="parsedCustomRate !== null ? displayedFee : undefined"
        :is-header="true"
        @gas-type-changed="selectFee"
      >
        <send-fee-rate
          v-model="customFeeRate"
          :active="parsedCustomRate !== null"
          :preset-rate="feeRates ? feeRates[selectedFee] : null"
          @apply="isOpenSelectFee = false"
        />
      </transaction-fee-view>

      <send-alert
        v-show="isAlertShown"
        :native-symbol="network.name"
        :price="selectedAsset.price || '0'"
        :is-balance-zero="UTXOBalance.isZero()"
        :native-value="fromBase(shortfall.toString(), network.decimals)"
        :decimals="network.decimals"
        :below-dust="
          Number(sendAmount) < (props.network as BitcoinNetwork).dust
        "
        :dust="(props.network as BitcoinNetwork).dust.toString()"
        :not-enough="isInsufficient"
        :error="loadError || heldBackNote"
      />

      <send-coins
        v-if="isBitcoin && changeTarget"
        :coins="accountCoins"
        :decimals="network.decimals"
        :symbol="network.currencyName"
        :freeable="freeable"
        :unfreeable="unfreeable"
        @update:held="setHeld"
        @free="freeCoin"
      />

      <div class="send-transaction__buttons">
        <div class="send-transaction__buttons-cancel">
          <base-button title="Cancel" :click="close" :no-background="true" />
        </div>
        <div class="send-transaction__buttons-send">
          <base-button
            :title="sendButtonTitle"
            :click="sendAction"
            :disabled="!isInputsValid"
          />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, PropType, computed, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import SendHeader from '@/providers/common/ui/send-transaction/send-header.vue';
import SendAddressInput from './components/send-address-input.vue';
import SendFromContactsList from '@/providers/common/ui/send-transaction/send-from-contacts-list.vue';
import SendContactsList from '@/providers/common/ui/send-transaction/send-contacts-list.vue';
import AssetsSelectList from '@action/views/assets-select-list/index.vue';
import SendTokenSelect from './components/send-token-select.vue';
import SendAlert from '@/providers/bitcoin/ui/send-transaction/components/send-alert.vue';
import SendInputAmount from '@/providers/common/ui/send-transaction/send-input-amount.vue';
import SendFeeSelect from '@/providers/common/ui/send-transaction/send-fee-select.vue';
import TransactionFeeView from '@action/views/transaction-fee/index.vue';
import BaseButton from '@action/components/base-button/index.vue';
import SendNftSelect from '@/providers/common/ui/send-transaction/send-nft-select.vue';
import NftSelectList from '@/providers/common/ui/send-transaction/nft-select-list/index.vue';
import { AccountsHeaderData } from '@action/types/account';
import { toBN } from 'web3-utils';
import {
  GasPriceTypes,
  GasFeeType,
  GasFeeInfo,
} from '@/providers/common/types';
import { BitcoinNetwork } from '@/providers/bitcoin/types/bitcoin-network';
import { BTCToken } from '../../types/btc-token';
import BigNumber from 'bignumber.js';
import { defaultGasCostVals } from '@/providers/common/libs/default-vals';
import { fromBase, toBase, isValidDecimals } from '@enkryptcom/utils';
import {
  formatFloatingPointValue,
  isNumericPositive,
} from '@/libs/utils/number-formatter';
import { routes as RouterNames } from '@/ui/action/router';
import getUiPath from '@/libs/utils/get-ui-path';
import Browser from 'webextension-polyfill';
import { ProviderName } from '@/types/provider';
import PublicKeyRing from '@/libs/keyring/public-keyring';

import { isAddress } from '../../libs/utils';
import BitcoinAPI from '@/providers/bitcoin/libs/api';
import {
  isAssetCoin,
  isSpendable,
  planBTCSend,
  selectCoins,
  summarizeHeldBack,
  BTCSendPlan,
  CoinSelection,
} from '../../libs/tx-plan';
import { BTCFeeETAs } from '../../libs/btc-fee-handler';
import { setCoinHeld } from '../../libs/coin-holds';
import { buildAssetSplit, SplitError, SplitPlan } from '../../libs/asset-split';
import SendFeeRate from './components/send-fee-rate.vue';
import SendCoins from './components/send-coins.vue';
import { BTCAddressPath, NetworkNames } from '@enkryptcom/types';
import { WalletCoin } from '../../types';
import { VerifyTransactionParams } from '../types';
import { getTxInfo as getBTCTxInfo } from '@/providers/bitcoin/libs/utils';
import { NFTItem, NFTItemWithCollectionName, NFTType } from '@/types/nft';
import { trackSendEvents } from '@/libs/metrics';
import { SendEventType } from '@/libs/metrics/types';
import RecentlySentAddressesState from '@/libs/recently-sent-addresses';

const props = defineProps({
  network: {
    type: Object as PropType<BitcoinNetwork>,
    default: () => ({}),
  },
  accountInfo: {
    type: Object as PropType<AccountsHeaderData>,
    default: () => ({}),
  },
});
const loadingAsset = new BTCToken({
  icon: props.network.icon,
  symbol: 'Loading',
  balance: '0',
  price: '0',
  name: 'loading',
  decimals: props.network.decimals,
});

const addressInputTo = ref();
const route = useRoute();
const router = useRouter();
const selected: string = route.params.id as string;
const paramNFTData: NFTItem = JSON.parse(
  route.params.tokenData ? (route.params.tokenData as string) : '{}',
) as NFTItem;
const isSendToken = ref<boolean>(JSON.parse(route.params.isToken as string));
const accountAssets = ref<BTCToken[]>([]);
const selectedAsset = ref<BTCToken>(loadingAsset);
const amount = ref<string>('');
// Fork: everything the account holds; only the spendable ones reach a send.
const accountCoins = ref<WalletCoin[]>([]);
// Fork: opened from the assets view's warning, this send moves only the coins
// whose address has spent before (public key on the chain) to a fresh address.
const isMovingExposed = route.query.move === 'exposed';
const accountUTXOs = computed(() =>
  accountCoins.value.filter(
    c => isSpendable(c) && (!isMovingExposed || c.keyPublic),
  ),
);
const isOpenSelectNft = ref(false);
const isOpenSelectToken = ref(false);

const sendAmount = computed(() => {
  if (amount.value && amount.value !== '') return amount.value;
  return '0';
});

const isMaxSelected = ref<boolean>(isMovingExposed);
// moving exposed coins: the sooner it confirms, the shorter the race
const selectedFee = ref<GasPriceTypes>(
  isMovingExposed ? GasPriceTypes.FASTEST : GasPriceTypes.REGULAR,
);
const feeRates = ref<Record<GasPriceTypes, number> | null>(null);
const feeError = ref('');
const utxoError = ref('');
const assetsError = ref('');
const customFeeRate = ref('');
const addressFrom = ref<string>(
  props.accountInfo.selectedAccount?.address ?? '',
);
const addressTo = ref<string>('');
const isLoadingAssets = ref(true);

const showMax = computed(() => {
  return true;
});

onMounted(async () => {
  trackSendEvents(SendEventType.SendOpen, { network: props.network.name });
  fetchAssets().then(setBaseCosts);
  loadFeeRates();
});

const loadFeeRates = () =>
  props.network
    .feeHandler()
    .then(rates => {
      feeRates.value = rates;
      feeError.value = '';
    })
    .catch(() => {
      feeRates.value = null;
      feeError.value =
        'Could not load fee rates. Enter a custom fee rate, or try again later.';
    });

const parsedCustomRate = computed<number | null>(() => {
  const rate = Number(customFeeRate.value);
  return customFeeRate.value !== '' && Number.isFinite(rate) && rate > 0
    ? rate
    : null;
});

const effectiveFeeRate = computed<number | null>(
  () => parsedCustomRate.value ?? feeRates.value?.[selectedFee.value] ?? null,
);

// A failed coin lookup comes first: without coins nothing else is meaningful.
// A failed fee lookup no longer matters once a custom rate is entered.
const loadError = computed(() => {
  if (utxoError.value) return utxoError.value;
  if (assetsError.value) return assetsError.value;
  if (feeError.value && parsedCustomRate.value === null) return feeError.value;
  return '';
});

// Fork: the balance counts coins that aren't spent yet, so say why they're short.
const heldBackNote = computed(() => {
  if (isMovingExposed) return ''; // moveNote says what is and isn't moved
  if (!isInsufficient.value || !selectedAsset.value.balance) return '';
  return UTXOBalance.value.lt(toBN(selectedAsset.value.balance))
    ? 'Not enough to spend: part of your balance is still unconfirmed, holds inscriptions or runes, or is on hold.'
    : '';
});

const isBitcoin = computed(() =>
  [NetworkNames.Bitcoin, NetworkNames.BitcoinTest].includes(
    props.network.name as NetworkNames,
  ),
);

const feeETAs = computed(() => (isBitcoin.value ? BTCFeeETAs : null));

const toCoinAmount = (sats: number) =>
  formatFloatingPointValue(fromBase(sats.toString(), props.network.decimals))
    .value;

const moveNote = computed(() => {
  const note = moveNoteBody.value;
  if (!note || !exposedPending.value) return note;
  return `${note} ${toCoinAmount(exposedPending.value)} ${props.network.currencyName} is still arriving at those addresses and can't move until it confirms: come back to this warning then.`;
});

const moveNoteBody = computed(() => {
  if (!isMovingExposed || utxoError.value || !changeTarget.value) return '';
  const split = exposedSplit.value;
  if (exposedAssetCoins.value.length) {
    if (split === 'too-many-outputs')
      return 'These coins carry more inscriptions than this account has unused addresses to give them. Free them one at a time under Coins.';
    if (!isPlan(split))
      return 'Not enough plain BTC to pay the fee for moving the coins with inscriptions or runes. Try a lower fee, or receive a little BTC first.';
    const assets = split.outputs.filter(o => o.asset).length;
    return `Moving every coin on addresses whose public keys are out (they spent, or a site got the key), including ${exposedAssetCoins.value.length === 1 ? 'a coin' : `${exposedAssetCoins.value.length} coins`} with inscriptions or runes. Each asset keeps a small output of its own (${assets === 1 ? 'one' : assets}, ${toCoinAmount(split.kept)} ${props.network.currencyName}), and ${toCoinAmount(split.freed)} ${props.network.currencyName} becomes plain. Everything goes to fresh addresses of this account; the next screen lists each output. Coins on hold stay.`;
  }
  const moving = accountUTXOs.value.length;
  const stuck = accountCoins.value.filter(
    c => c.keyPublic && !isSpendable(c),
  ).length;
  const stuckNote = stuck
    ? ` ${stuck === 1 ? 'A coin' : `${stuck} coins`} on hold on those addresses ${stuck === 1 ? 'stays' : 'stay'} where ${stuck === 1 ? 'it is' : 'they are'}.`
    : '';
  if (!moving)
    return `No spendable coins sit on an address whose public key is out.${stuckNote}`;
  const what = moving === 1 ? 'the coin' : `the ${moving} coins`;
  const where = changeTarget.value.path
    ? 'to a fresh address of this account'
    : 'to the recipient you choose (this account has only one address, so pick a Bitcoin account made by this wallet)';
  return `Moving ${what} whose public key is out (its address spent, or a site got the key) ${where}. Your other coins stay where they are.${stuckNote}`;
});

// Fork: Max never silently sends less than the balance, so say what stays behind.
const coinsNote = computed(() => {
  if (isMovingExposed) return '';
  if (!isBitcoin.value || utxoError.value || !changeTarget.value) return '';
  const { assets, held, other, total } = summarizeHeldBack(
    accountCoins.value,
    Number(selectedAsset.value.balance ?? 0),
  );
  if (!total) return '';
  const parts = [
    assets ? `${toCoinAmount(assets)} with inscriptions or runes` : '',
    held ? `${toCoinAmount(held)} on hold` : '',
    other ? `${toCoinAmount(other)} unconfirmed` : '',
  ].filter(Boolean);
  const lead = isMaxSelected.value
    ? 'Max leaves out'
    : 'Not available to send:';
  return `${lead} ${toCoinAmount(total)} ${props.network.currencyName} (${parts.join(', ')}).`;
});

const setHeld = async ({ txid, index }: WalletCoin, held: boolean) => {
  await setCoinHeld(
    (props.network as BitcoinNetwork).networkInfo.name,
    `${txid}:${index}`,
    held,
  );
  accountCoins.value = accountCoins.value.map(c =>
    c.txid === txid && c.index === index ? { ...c, held } : c,
  );
};

const feeEta = computed(() =>
  parsedCustomRate.value !== null
    ? 'Custom'
    : feeETAs.value?.[selectedFee.value],
);

const UTXOBalance = computed(() => {
  return toBN(accountUTXOs.value.reduce((a, c) => a + c.value, 0));
});

// An ordinal send spends the ordinal input into its own output, so the plan
// only covers the regular UTXOs: amount 0, the fee and change come from them.
// Max spends every coin; any other send picks only the coins it needs.
const selectionFor = (
  feeRate: number,
  isMax = isMaxSelected.value,
): CoinSelection<WalletCoin> => {
  const network = props.network as BitcoinNetwork;
  const paymentType = network.networkInfo.paymentType;
  const dust = Number(toBase(network.dust.toString(), network.decimals));
  if (isSendToken.value && isMax) {
    return {
      coins: accountUTXOs.value,
      plan: planBTCSend({
        inputCount: accountUTXOs.value.length,
        inputTotal: UTXOBalance.value.toNumber(),
        amount: 0,
        isMax: true,
        feeRate,
        paymentType,
        dust,
      }),
    };
  }
  let sendSats = 0;
  if (
    isSendToken.value &&
    isNumericPositive(sendAmount.value) &&
    isValidDecimals(sendAmount.value, network.decimals)
  ) {
    sendSats = Number(toBase(sendAmount.value, network.decimals));
  }
  return selectCoins({
    utxos: accountUTXOs.value,
    amount: sendSats,
    feeRate,
    paymentType,
    dust,
    fixedInputs: isSendToken.value ? 0 : 1,
    // Fork: spend every coin of an address together, so none is left behind
    // the public key this send publishes. A single-address account gets its
    // change back on that address anyway, so it gains nothing from it.
    groupKey: changeTarget.value?.path ? c => c.address : undefined,
  });
};

const planFor = (feeRate: number, isMax = isMaxSelected.value): BTCSendPlan =>
  selectionFor(feeRate, isMax).plan;

const toFeeInfo = (feeSats: number): GasFeeInfo => {
  const nativeValue = fromBase(feeSats.toString(), props.network.decimals);
  return {
    nativeValue,
    fiatValue: new BigNumber(nativeValue)
      .times(selectedAsset.value.price || '0')
      .toString(),
    nativeSymbol: props.network.currencyName,
    fiatSymbol: 'USD',
  };
};

const gasCostValues = computed<GasFeeType>(() => {
  const rates = feeRates.value;
  if (!rates) return defaultGasCostVals;
  return {
    [GasPriceTypes.ECONOMY]: toFeeInfo(planFor(rates.ECONOMY).fee),
    [GasPriceTypes.REGULAR]: toFeeInfo(planFor(rates.REGULAR).fee),
    [GasPriceTypes.FAST]: toFeeInfo(planFor(rates.FAST).fee),
    [GasPriceTypes.FASTEST]: toFeeInfo(planFor(rates.FASTEST).fee),
  };
});

const currentSelection = computed<CoinSelection<WalletCoin> | null>(() =>
  effectiveFeeRate.value === null ? null : selectionFor(effectiveFeeRate.value),
);

const currentPlan = computed<BTCSendPlan | null>(
  () => currentSelection.value?.plan ?? null,
);

const dustInSend = computed(() => {
  const selection = currentSelection.value;
  if (!isBitcoin.value || !selection || selection.plan.insufficient) return 0;
  if (!isMaxSelected.value && !isNumericPositive(sendAmount.value)) return 0;
  return selection.coins.filter(c => c.possibleDust).length;
});

// Fork (WP11): a locked coin (inscriptions, runes) split so its BTC comes free
// and the asset keeps an output of its own, all to this account's own unused
// change addresses. See libs/asset-split.ts.
const splitFor = (
  locked: WalletCoin[],
  plainAddresses?: string[],
): SplitPlan<WalletCoin> | SplitError | null => {
  if (effectiveFeeRate.value === null || !unusedChange.value.length)
    return null;
  return buildAssetSplit({
    locked,
    coins: accountCoins.value,
    feeRate: effectiveFeeRate.value,
    paymentType: (props.network as BitcoinNetwork).networkInfo.paymentType,
    maxOutputs: unusedChange.value.length,
    plainAddresses,
  });
};
const isPlan = (
  plan: SplitPlan<WalletCoin> | SplitError | null,
): plan is SplitPlan<WalletCoin> => !!plan && typeof plan === 'object';

/** For the Coins panel, by outpoint: the sats each locked coin would free, or
 * why it can't be freed. Absent while the fee or the addresses still load. */
const freeability = computed(() => {
  const freeable: Record<string, number> = {};
  const unfreeable: Record<string, string> = {};
  if (!isBitcoin.value) return { freeable, unfreeable };
  accountCoins.value.filter(isAssetCoin).forEach(coin => {
    const key = `${coin.txid}:${coin.index}`;
    const plan = splitFor([coin]);
    if (isPlan(plan) && plan.freed > 0) freeable[key] = plan.freed;
    else if (isPlan(plan))
      unfreeable[key] =
        'Nothing to free: at this fee the whole coin is what the asset keeps.';
    else if (plan === 'insufficient')
      unfreeable[key] =
        "Can't be freed yet: the split's fee is more than this coin and your plain coins can pay.";
    else if (plan === 'too-many-outputs')
      unfreeable[key] =
        'Carries more assets than one split can keep apart. To move them, restore the seed in Xverse or UniSat.';
  });
  return { freeable, unfreeable };
});
const freeable = computed(() => freeability.value.freeable);
const unfreeable = computed(() => freeability.value.unfreeable);

// Move exposed coins: locked coins behind a published key move too, split.
const exposedAssetCoins = computed(() =>
  isMovingExposed
    ? accountCoins.value.filter(c => c.keyPublic && isAssetCoin(c))
    : [],
);
// The split decides every output itself: no recipient or amount to enter.
const isSplitMove = computed(() => exposedAssetCoins.value.length > 0);
const exposedSplit = computed(() =>
  exposedAssetCoins.value.length
    ? splitFor(exposedAssetCoins.value, [
        ...new Set(
          accountCoins.value.filter(c => c.keyPublic).map(c => c.address),
        ),
      ])
    : null,
);

const displayedFee = computed<GasFeeInfo>(() => {
  if (isPlan(exposedSplit.value)) return toFeeInfo(exposedSplit.value.fee);
  return currentPlan.value
    ? toFeeInfo(currentPlan.value.fee)
    : defaultGasCostVals[selectedFee.value];
});

const isInsufficient = computed(() => {
  // Fork: coins still loading (changeTarget is set with them) isn't "not enough".
  if (!changeTarget.value || !currentPlan.value?.insufficient) return false;
  return (
    !isSendToken.value ||
    isMaxSelected.value ||
    isNumericPositive(sendAmount.value)
  );
});

const isAlertShown = computed(
  () =>
    !!loadError.value ||
    isInsufficient.value ||
    (Number(sendAmount.value) < (props.network as BitcoinNetwork).dust &&
      Number(sendAmount.value) > 0),
);

const shortfall = computed(() => {
  if (!currentPlan.value || !isInsufficient.value) return toBN(0);
  const { amount: planAmount, fee } = currentPlan.value;
  return toBN(Math.max(planAmount + fee - UTXOBalance.value.toNumber(), 0));
});

const setBaseCosts = () => {
  updateUTXOs().then(() => {
    if (isMaxSelected.value) setMaxValue();
  });
};

// Fork: BIP-84 accounts pay change to their first unused change address.
const changeTarget = ref<{ address: string; path?: BTCAddressPath } | null>(
  null,
);
// Fork (WP11): a split pays several of them, one per output.
const unusedChange = ref<{ address: string; path: BTCAddressPath }[]>([]);
// Move mode: sats on exposed addresses that aren't coins yet (still arriving).
const exposedPending = ref(0);

const updateUTXOs = async () => {
  const api = (await props.network.api()) as BitcoinAPI;
  changeTarget.value = null;
  return Promise.all([
    api.getCoins(addressFrom.value),
    api.getChangeAddress(addressFrom.value),
    api.getUnusedChangeAddresses(addressFrom.value),
  ])
    .then(async ([coins, change, unused]) => {
      unusedChange.value = unused;
      if (isMovingExposed) {
        const exposed = await api
          .getExposedFunds(addressFrom.value)
          .catch(() => null);
        const listed = coins
          .filter(c => c.keyPublic)
          .reduce((sum, c) => sum + c.value, 0);
        exposedPending.value = exposed ? Math.max(exposed.sats - listed, 0) : 0;
      }
      if (isMovingExposed && change.path)
        addressTo.value = props.network.displayAddress(
          await api.getReceiveAddress(addressFrom.value),
        );
      accountCoins.value = coins;
      changeTarget.value = change;
      utxoError.value = '';
    })
    .catch(() => {
      accountCoins.value = [];
      utxoError.value =
        "Couldn't load your coins or check them for inscriptions and runes. Close and reopen Send to try again.";
    });
};

const fetchAssets = () => {
  selectedAsset.value = loadingAsset;
  isLoadingAssets.value = true;
  return props.network
    .getAllTokens(addressFrom.value)
    .then(allAssets => {
      accountAssets.value = allAssets as BTCToken[];
      selectedAsset.value = allAssets[0] as BTCToken;
      assetsError.value = '';
    })
    .catch(() => {
      assetsError.value =
        "Couldn't load your balance from the network. Close and reopen Send to try again.";
    })
    .finally(() => {
      isLoadingAssets.value = false;
    });
};

const toggleSelectToken = () => {
  isOpenSelectToken.value = !isOpenSelectToken.value;
};

const selectToken = (token: BTCToken) => {
  selectedAsset.value = token;
  isOpenSelectToken.value = false;
};

const sendButtonTitle = computed(() => {
  if (isSplitMove.value) return 'Review the move';
  let title = 'Send';
  if (Number(sendAmount.value) > 0)
    title =
      'Send ' +
      formatFloatingPointValue(sendAmount.value).value +
      ' ' +
      selectedAsset.value?.symbol!.toUpperCase();
  return title;
});

const isInputsValid = computed<boolean>(() => {
  if (exposedAssetCoins.value.length)
    return isPlan(exposedSplit.value) && !utxoError.value;
  if (
    !isAddress(addressTo.value, (props.network as BitcoinNetwork).networkInfo)
  )
    return false;
  if (
    isSendToken.value &&
    !isValidDecimals(sendAmount.value, selectedAsset.value.decimals!)
  ) {
    return false;
  }
  if (!isSendToken.value && !selectedNft.value.id) {
    return false;
  }
  if (
    Number(sendAmount.value) < (props.network as BitcoinNetwork).dust &&
    isSendToken.value
  )
    return false;

  const sendAmountBigNumber = new BigNumber(sendAmount.value);
  if (sendAmountBigNumber.isNaN()) return false;
  if (!currentPlan.value || currentPlan.value.insufficient) return false;
  if (utxoError.value || assetsError.value) return false;
  if (currentPlan.value.change > 0 && !changeTarget.value) return false;
  return true;
});

watch([addressFrom], () => {
  if (addressFrom.value) {
    fetchAssets().then(setBaseCosts);
  }
});

const isOpenSelectContactFrom = ref<boolean>(false);
const isOpenSelectContactTo = ref<boolean>(false);

const isOpenSelectFee = ref<boolean>(false);

const selectedNft = ref<NFTItemWithCollectionName>({
  id: '',
  contract: '',
  image: '',
  name: 'Loading',
  url: '',
  collectionName: '',
  type: NFTType.Ordinals,
});

const close = () => {
  trackSendEvents(SendEventType.SendDecline, {
    network: props.network.name,
  });
  router.go(-1);
};

const assetMaxValue = computed(() => {
  if (effectiveFeeRate.value === null) return '0';
  return fromBase(
    planFor(effectiveFeeRate.value, true).amount.toString(),
    props.network.decimals,
  );
});

const setMaxValue = () => {
  isMaxSelected.value = true;
  amount.value = assetMaxValue.value;
};

watch([effectiveFeeRate, accountUTXOs], () => {
  if (isMaxSelected.value) setMaxValue();
});
const inputAddressFrom = (text: string) => {
  addressFrom.value = text;
};

const inputAddressTo = (text: string) => {
  addressTo.value = text;
};

const toggleSelectContactFrom = (open: boolean) => {
  isOpenSelectContactFrom.value = open;
};

const toggleSelectContactTo = (open: boolean) => {
  isOpenSelectContactTo.value = open;
};

const selectAccountFrom = (account: string) => {
  addressFrom.value = account;
  isOpenSelectContactFrom.value = false;
  fetchAssets();
};

const selectAccountTo = (account: string) => {
  addressTo.value = props.network.displayAddress(account);
  isOpenSelectContactTo.value = false;
};

const inputAmount = (inputAmount: string) => {
  if (inputAmount === '') {
    inputAmount = '0';
  }
  const inputAmountBn = new BigNumber(inputAmount);
  isMaxSelected.value = false;
  amount.value = inputAmountBn.lt(0) ? '0' : inputAmount;
};

const toggleSelectFee = () => {
  isOpenSelectFee.value = !isOpenSelectFee.value;
};

const selectFee = (type: GasPriceTypes) => {
  selectedFee.value = type;
  customFeeRate.value = '';
  isOpenSelectFee.value = false;
  if (isMaxSelected.value) setMaxValue();
};

const toggleSelectNft = (open: boolean) => {
  isOpenSelectNft.value = open;
};

const selectNFT = (item: NFTItemWithCollectionName) => {
  selectedNft.value = item;
  isOpenSelectNft.value = false;
};

const recentlySentAddresses = new RecentlySentAddressesState();

const goToSplit = async (plan: SplitPlan<WalletCoin>) => {
  const keyring = new PublicKeyRing();
  const fromAccountInfo = await keyring.getAccount(addressFrom.value);
  const txInfo = getBTCTxInfo(plan.inputs);
  const targets = unusedChange.value.slice(0, plan.outputs.length);
  const splitOutputs = plan.outputs.map((o, i) => ({
    address: targets[i].address,
    value: o.value,
    asset: o.asset,
    carries: o.carries,
  }));
  splitOutputs.forEach(o =>
    txInfo.outputs.push({ address: o.address, value: o.value }),
  );
  const plainTo = splitOutputs.filter(o => !o.asset).pop() ?? splitOutputs[0];
  const txVerifyInfo: VerifyTransactionParams = {
    TxInfo: JSON.stringify(txInfo),
    isNFT: false,
    toToken: {
      amount: plan.freed.toString(),
      decimals: selectedAsset.value.decimals!,
      icon: selectedAsset.value.icon as string,
      symbol: selectedAsset.value.symbol,
      valueUSD: new BigNumber(selectedAsset.value.price || '0')
        .times(fromBase(plan.freed.toString(), props.network.decimals))
        .toString(),
      name: selectedAsset.value.name,
      price: selectedAsset.value.price || '0',
    },
    fromAddress: fromAccountInfo.address,
    fromAddressName: fromAccountInfo.name,
    gasFee: toFeeInfo(plan.fee),
    gasPriceType: selectedFee.value,
    toAddress: plainTo.address,
    changePath: targets[targets.length - 1].path,
    splitOutputs,
  };
  router.push({
    name: RouterNames.verify.name,
    query: {
      id: selected,
      txData: Buffer.from(JSON.stringify(txVerifyInfo), 'utf8').toString(
        'base64',
      ),
    },
  });
};

const freeCoin = (coin: WalletCoin) => {
  const plan = splitFor([coin]);
  if (isPlan(plan)) goToSplit(plan);
};

const sendAction = async () => {
  if (exposedAssetCoins.value.length) {
    if (isPlan(exposedSplit.value)) goToSplit(exposedSplit.value);
    return;
  }
  await recentlySentAddresses.addRecentlySentAddress(
    props.network,
    addressTo.value,
  );

  const keyring = new PublicKeyRing();
  const fromAccountInfo = await keyring.getAccount(addressFrom.value);
  const selection = currentSelection.value;
  if (!selection || selection.plan.insufficient) return;
  const { coins, plan } = selection;
  let txInfo = getBTCTxInfo(coins);
  let toAmount = toBN(plan.amount);
  if (isSendToken.value) {
    txInfo.outputs.push({
      address: addressTo.value,
      value: plan.amount,
    });
  } else {
    const api = (await props.network.api()) as BitcoinAPI;
    const [txid, index] = selectedNft.value.id.split(':');
    const ordinalTx = await api.getTransactionStatus(txid);
    const ordinalOutput = ordinalTx!.outputs[parseInt(index)];
    txInfo = getBTCTxInfo(coins, {
      address: ordinalOutput.address,
      block: {
        height: ordinalTx!.blockNumber,
        position: -1, // not needed
      },
      index: parseInt(index),
      pkscript: ordinalOutput.pkscript,
      txid,
      value: ordinalOutput.value,
    });
    toAmount = toBN(ordinalOutput.value);
    txInfo.outputs.push({
      address: addressTo.value,
      value: ordinalOutput.value,
    });
  }
  const change = plan.change > 0 ? changeTarget.value : null;
  if (plan.change > 0) {
    if (!change) return;
    txInfo.outputs.push({
      address: change.address,
      value: plan.change,
    });
  }

  const txVerifyInfo: VerifyTransactionParams = {
    TxInfo: JSON.stringify(txInfo),
    isNFT: !isSendToken.value,
    NFTData: !isSendToken.value ? selectedNft.value : undefined,
    toToken: {
      amount: toAmount.toString(),
      decimals: selectedAsset.value.decimals!,
      icon: selectedAsset.value.icon as string,
      symbol: selectedAsset.value.symbol,
      valueUSD: new BigNumber(selectedAsset.value.price || '0')
        .times(sendAmount.value)
        .toString(),
      name: selectedAsset.value.name,
      price: selectedAsset.value.price || '0',
    },
    fromAddress: fromAccountInfo.address,
    fromAddressName: fromAccountInfo.name,
    gasFee: displayedFee.value,
    gasPriceType: selectedFee.value,
    toAddress: addressTo.value,
    changePath: change?.path,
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

  if (fromAccountInfo.isHardware) {
    await Browser.windows.create({
      url: Browser.runtime.getURL(
        getUiPath(
          `btc-hw-verify?id=${routedRoute.query.id}&txData=${routedRoute.query.txData}`,
          ProviderName.bitcoin,
        ),
      ),
      type: 'popup',
      focused: true,
      height: 600,
      width: 460,
    });
    window.close();
  } else {
    router.push(routedRoute);
  }
};

const toggleSelector = (isTokenSend: boolean) => {
  isSendToken.value = isTokenSend;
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

  &__note,
  &__warning {
    font-size: 12px;
    line-height: 16px;
    margin: 0 28px 6px 28px;
  }

  &__note {
    color: @secondaryLabel;
  }

  &__warning {
    color: @warningText;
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
    background: @primaryBg;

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
