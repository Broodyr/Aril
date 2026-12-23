<template>
  <div class="container">
    <!-- Loading State -->
    <div v-if="view.isLoading" class="send-transaction__loading">
      <div class="send-transaction__loading-content">
        <div class="send-transaction__loading-spinner"></div>
        <p class="send-transaction__loading-text">Loading...</p>
      </div>
    </div>

    <div v-else class="send-transaction">
      <send-header @close="close" />

      <send-address-input
        ref="addressInputFrom"
        :from="true"
        :value="view.from"
        :network="network"
        :disable-direct-input="true"
        @click="open.from = true"
        @toggle:show-contacts="open.from = $event"
      />

      <send-from-contacts-list
        :show-accounts="open.from"
        :account-info="accountInfo"
        :address="view.from"
        :network="network"
        @selected:account="selectFrom"
        @close="open.from = $event"
      />

      <send-load-error
        v-if="view.loadError || view.termsError"
        :error="view.loadError || view.termsError"
        :cancel="close"
        :retry="() => state.retry()"
      />

      <template v-else>
        <send-address-input
          v-show="plan.split === undefined"
          ref="addressInputTo"
          :value="view.recipient.text"
          :network="network"
          @update:input-address="state.setRecipient($event)"
          @toggle:show-contacts="open.to = $event"
        />

        <send-contacts-list
          :show-accounts="open.to"
          :account-info="accountInfo"
          :address="view.recipient.text"
          :network="network"
          @selected:account="selectTo"
          @update:paste-from-clipboard="
            () => {
              addressInputTo.pasteFromClipboard();
              open.to = false;
            }
          "
          @close="open.to = $event"
        />

        <send-token-select
          :token="view.token"
          @update:toggle-token-select="open.token = !open.token"
        />

        <assets-select-list
          v-model="open.token"
          :assets="view.tokens"
          @update:select-asset="selectToken"
        />

        <send-input-amount
          v-if="plan.split === undefined"
          :amount="fieldOf(plan.amount)"
          :show-max="true"
          :price="view.token?.price"
          :value="toCoins(plan.amount)"
          :has-enough-balance="!plan.problem"
          @update:input-amount="state.setAmount($event)"
          @update:input-set-max="state.setMax()"
        />
        <p v-if="moveNote" class="send-transaction__warning">
          {{ moveNote }}
        </p>
        <p v-if="coinsNote && !problem" class="send-transaction__note">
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
          :selected="view.tier"
          :fee="fee"
          :eta="feeEta"
          @open-popup="open.fee = !open.fee"
        />

        <transaction-fee-view
          v-model="open.fee"
          :fees="fees"
          :selected="view.tier"
          :eta="feeEta"
          :custom-fee="customRate !== null ? fee : undefined"
          :is-header="true"
          @gas-type-changed="selectFee"
        >
          <send-fee-rate
            v-model="customFeeRate"
            :active="customRate !== null"
            :preset-rate="rates ? rates[view.tier] : null"
            @apply="open.fee = false"
          />
        </transaction-fee-view>

        <label v-if="plan.oddFee" class="send-transaction__odd-fee">
          <input v-model="isFeeAccepted" type="checkbox" />
          <span>{{ plan.oddFee }} Use this fee anyway.</span>
        </label>

        <send-alert v-show="problem" :error-msg="problem" />

        <send-coins
          v-if="isBitcoin(network) && coinsOf"
          :coins="coinsOf.coins"
          :decimals="network.decimals"
          :symbol="network.currencyName"
          :freeable="freeability.freeable"
          :unfreeable="freeability.unfreeable"
          @update:held="setHeld"
          @free="freeCoin"
        />

        <div class="send-transaction__buttons">
          <div class="send-transaction__buttons-cancel">
            <base-button title="Cancel" :click="close" :no-background="true" />
          </div>
          <div class="send-transaction__buttons-send">
            <base-button
              v-if="ratesError"
              title="Try again"
              :click="() => rateLookup.again()"
            />
            <base-button
              v-else
              :title="
                plan.split !== undefined
                  ? 'Review the move'
                  : titleOf(plan.amount)
              "
              :click="send"
              :disabled="!plan.canSend || !isFeeAccepted"
            />
          </div>
        </div>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onUnmounted, PropType, ref, shallowRef } from 'vue';
import { useRoute } from 'vue-router';
import SendHeader from '@/providers/common/ui/send-transaction/send-header.vue';
import SendAddressInput from './components/send-address-input.vue';
import SendFromContactsList from '@/providers/common/ui/send-transaction/send-from-contacts-list.vue';
import SendContactsList from '@/providers/common/ui/send-transaction/send-contacts-list.vue';
import SendLoadError from '@/providers/common/ui/send-transaction/send-load-error.vue';
import AssetsSelectList from '@action/views/assets-select-list/index.vue';
import SendTokenSelect from './components/send-token-select.vue';
import SendAlert from '@/providers/common/ui/send-transaction/send-alert.vue';
import SendInputAmount from '@/providers/common/ui/send-transaction/send-input-amount.vue';
import SendFeeSelect from '@/providers/common/ui/send-transaction/send-fee-select.vue';
import TransactionFeeView from '@action/views/transaction-fee/index.vue';
import BaseButton from '@action/components/base-button/index.vue';
import SendFeeRate from './components/send-fee-rate.vue';
import SendCoins from './components/send-coins.vue';
import { AccountsHeaderData } from '@action/types/account';
import { fromBase } from '@enkryptcom/utils';
import { formatFloatingPointValue } from '@/libs/utils/number-formatter';
import { GasFeeType, GasPriceTypes } from '@/providers/common/types';
import { defaultGasCostVals } from '@/providers/common/libs/default-vals';
import { toFeeInfo } from '@/providers/common/libs/fee-info';
import { Lookup } from '@/providers/common/libs/send/lookup';
import {
  LONG_PATIENCE,
  PATIENCE,
  TESTNET_PATIENCE,
} from '@/providers/common/libs/send/waits';
import {
  ConfirmParams,
  useSend,
} from '@/providers/common/ui/send-transaction/use-send';
import { BitcoinNetwork } from '@/providers/bitcoin/types/bitcoin-network';
import { BTCToken } from '../../types/btc-token';
import { WalletCoin } from '../../types';
import { isAddress, unsafeSegwit } from '../../libs/utils';
import {
  isAssetCoin,
  isSpendable,
  summarizeHeldBack,
} from '../../libs/tx-plan';
import { BTCFeeETAs } from '../../libs/btc-fee-handler';
import { setCoinHeld } from '../../libs/coin-holds';
import {
  AccountCoins,
  buildSend,
  buildSplit,
  isBitcoin,
  isPlan,
  loadCoins,
  planSend,
  Rates,
  Split,
  splitCoins,
} from '../../libs/send';
import type { BitcoinConfirmParams } from '../types';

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

const route = useRoute();
const { network } = props;
const addressInputTo = ref();
// Fork: opened from the assets view's warning, this send moves only the coins
// whose address has spent before (public key on the chain) to a fresh address.
const isMovingExposed = route.query.move === 'exposed';
let movesTo: string | undefined;

const {
  state,
  view,
  open,
  confirm,
  close,
  selectFrom,
  selectTo,
  selectToken,
  selectTier,
  fieldOf,
  titleOf,
} = useSend<BTCToken, AccountCoins>(
  {
    loadTokens: from => network.getAllTokens(from) as Promise<BTCToken[]>,
    // there is only the coin
    tokenId: () => 'coin',
    isAddress: address => isAddress(address, network.networkInfo),
    whyNot: address => unsafeSegwit(address, network.networkInfo),
    loadTerms: ({ from }) => loadCoins(network, from, isMovingExposed),
    // which coins there are doesn't depend on what is sent
    termsKey: ({ from }) => from,
    onTerms: ({ moveTo }) => {
      if (!isMovingExposed) return;
      // an account with one address has none to give: its owner picks one
      if (moveTo || movesTo) state.setRecipient(moveTo ?? '');
      movesTo = moveTo;
    },
    patience: network.isTestNetwork ? TESTNET_PATIENCE : LONG_PATIENCE,
  },
  {
    network,
    accountInfo: () => props.accountInfo,
    isMax: isMovingExposed,
    // moving exposed coins: the sooner it confirms, the shorter the race
    tier: isMovingExposed ? GasPriceTypes.FASTEST : GasPriceTypes.REGULAR,
  },
);
const coinsOf = computed(() => view.value.terms);

const rates = shallowRef<Rates>();
const ratesFailed = ref(false);
const rateLookup = new Lookup<Rates>({
  patience: PATIENCE,
  onChange: () => {
    rates.value = rateLookup.value;
    ratesFailed.value = !!rateLookup.error;
  },
});
rateLookup.ask('rates', () => network.feeHandler());
onUnmounted(() => rateLookup.stop());

const customFeeRate = ref('');
const customRate = computed<number | null>(() => {
  const rate = Number(customFeeRate.value);
  return customFeeRate.value !== '' && Number.isFinite(rate) && rate > 0
    ? rate
    : null;
});
const selectFee = (tier: GasPriceTypes) => {
  customFeeRate.value = '';
  selectTier(tier);
};

const plan = computed(() =>
  planSend(view.value, {
    network,
    rates: rates.value,
    customRate: customRate.value,
    isMoving: isMovingExposed,
  }),
);

/** the text the user agreed to: another fee or amount has to be agreed anew */
const acceptedFee = ref('');
const isFeeAccepted = computed({
  get: () => acceptedFee.value === plan.value.oddFee || !plan.value.oddFee,
  set: isAccepted => {
    acceptedFee.value = isAccepted ? plan.value.oddFee : '';
  },
});

// A failed fee lookup no longer matters once a custom rate is entered.
const ratesError = computed(() =>
  ratesFailed.value && customRate.value === null
    ? 'Could not load fee rates. Enter a custom fee rate, or try again.'
    : '',
);
const problem = computed(() => ratesError.value || plan.value.problem);

const toCoins = (sats: number | bigint | undefined) =>
  fromBase((sats ?? 0).toString(), network.decimals);
const toFee = (sats: number) =>
  toFeeInfo(toCoins(sats), network.currencyName, view.value.coin?.price);
const toCoinAmount = (sats: number) =>
  formatFloatingPointValue(toCoins(sats)).value;

const fees = computed<GasFeeType>(() => {
  const sats = plan.value.tierFees;
  if (!sats) return defaultGasCostVals;
  return {
    [GasPriceTypes.ECONOMY]: toFee(sats.ECONOMY),
    [GasPriceTypes.REGULAR]: toFee(sats.REGULAR),
    [GasPriceTypes.FAST]: toFee(sats.FAST),
    [GasPriceTypes.FASTEST]: toFee(sats.FASTEST),
  };
});
const fee = computed(() =>
  plan.value.fee === undefined
    ? defaultGasCostVals[view.value.tier]
    : toFee(plan.value.fee),
);
const feeEta = computed(() => {
  if (customRate.value !== null) return 'Custom';
  return isBitcoin(network) ? BTCFeeETAs[view.value.tier] : undefined;
});

const moveNote = computed(() => {
  const note = moveNoteBody.value;
  if (!note || !coinsOf.value?.exposedPending) return note;
  return `${note} ${toCoinAmount(coinsOf.value.exposedPending)} ${network.currencyName} is still arriving at those addresses and can't move until it confirms: come back to this warning then.`;
});

const moveNoteBody = computed(() => {
  const found = coinsOf.value;
  if (!isMovingExposed || !found) return '';
  const { split } = plan.value;
  if (split !== undefined) {
    const assetCoins = found.coins.filter(
      c => c.keyPublic && isAssetCoin(c),
    ).length;
    if (split === 'too-many-outputs')
      return 'These coins carry more inscriptions than this account has unused addresses to give them. Free them one at a time under Coins.';
    if (!isPlan(split))
      return 'Not enough plain BTC to pay the fee for moving the coins with inscriptions or runes. Try a lower fee, or receive a little BTC first.';
    const assets = split.outputs.filter(o => o.asset).length;
    return `Moving every coin on addresses whose public keys are out (they spent, or a site got the key), including ${assetCoins === 1 ? 'a coin' : `${assetCoins} coins`} with inscriptions or runes. Each asset keeps a small output of its own (${assets === 1 ? 'one' : assets}, ${toCoinAmount(split.kept)} ${network.currencyName}), and ${toCoinAmount(split.freed)} ${network.currencyName} becomes plain. Everything goes to fresh addresses of this account; the next screen lists each output. Coins on hold stay.`;
  }
  const moving = plan.value.spendable.length;
  const stuck = found.coins.filter(c => c.keyPublic && !isSpendable(c)).length;
  const stuckNote = stuck
    ? ` ${stuck === 1 ? 'A coin' : `${stuck} coins`} on hold on those addresses ${stuck === 1 ? 'stays' : 'stay'} where ${stuck === 1 ? 'it is' : 'they are'}.`
    : '';
  if (!moving)
    return `No spendable coins sit on an address whose public key is out.${stuckNote}`;
  const what = moving === 1 ? 'the coin' : `the ${moving} coins`;
  const where = found.change.path
    ? 'to a fresh address of this account'
    : 'to the recipient you choose (this account has only one address, so pick a Bitcoin account made by this wallet)';
  return `Moving ${what} whose public key is out (its address spent, or a site got the key) ${where}. Your other coins stay where they are.${stuckNote}`;
});

// Fork: Max never silently sends less than the balance, so say what stays behind.
const coinsNote = computed(() => {
  if (isMovingExposed) return '';
  if (!isBitcoin(network) || !coinsOf.value) return '';
  const { assets, held, other, total } = summarizeHeldBack(
    coinsOf.value.coins,
    Number(view.value.token?.balance ?? 0),
  );
  if (!total) return '';
  const parts = [
    assets ? `${toCoinAmount(assets)} with inscriptions or runes` : '',
    held ? `${toCoinAmount(held)} on hold` : '',
    other ? `${toCoinAmount(other)} unconfirmed` : '',
  ].filter(Boolean);
  const lead = view.value.isMax ? 'Max leaves out' : 'Not available to send:';
  return `${lead} ${toCoinAmount(total)} ${network.currencyName} (${parts.join(', ')}).`;
});

const setHeld = async ({ txid, index }: WalletCoin, held: boolean) => {
  await setCoinHeld(network.networkInfo.name, `${txid}:${index}`, held);
  state.changeTerms(terms => ({
    ...terms,
    coins: terms.coins.map(c =>
      c.txid === txid && c.index === index ? { ...c, held } : c,
    ),
  }));
};

const dustInSend = computed(() => {
  const { selection, amount } = plan.value;
  if (!isBitcoin(network) || !selection || selection.plan.insufficient)
    return 0;
  return amount ? selection.coins.filter(c => c.possibleDust).length : 0;
});

const splitFor = (coin: WalletCoin): Split =>
  coinsOf.value
    ? splitCoins(coinsOf.value, network, plan.value.feeRate, [coin])
    : null;

/** For the Coins panel, by outpoint: the sats each locked coin would free, or
 * why it can't be freed. Absent while the fee or the addresses still load. */
const freeability = computed(() => {
  const freeable: Record<string, number> = {};
  const unfreeable: Record<string, string> = {};
  if (!isBitcoin(network)) return { freeable, unfreeable };
  const mustAgree = !isFeeAccepted.value;
  coinsOf.value?.coins.filter(isAssetCoin).forEach(coin => {
    const key = `${coin.txid}:${coin.index}`;
    const split = splitFor(coin);
    if (mustAgree) unfreeable[key] = 'Agree to the unusual fee first.';
    else if (isPlan(split) && split.freed > 0) freeable[key] = split.freed;
    else if (isPlan(split))
      unfreeable[key] =
        'Nothing to free: at this fee the whole coin is what the asset keeps.';
    else if (split === 'insufficient')
      unfreeable[key] =
        "Can't be freed yet: the split's fee is more than this coin and your plain coins can pay.";
    else if (split === 'too-many-outputs')
      unfreeable[key] =
        'Carries more assets than one split can keep apart. To move them, restore the seed in Xverse or UniSat.';
  });
  return { freeable, unfreeable };
});

type Transaction = Omit<BitcoinConfirmParams, keyof ConfirmParams>;

const confirmSplit = (split: Split) => {
  if (!isPlan(split) || !coinsOf.value) return;
  const { txInfo, outputs, change } = buildSplit(split, coinsOf.value);
  const transaction: Transaction = {
    txInfo,
    changePath: change.path,
    splitOutputs: outputs,
  };
  confirm(transaction);
};
const freeCoin = (coin: WalletCoin) => confirmSplit(splitFor(coin));

const send = () => {
  const { canSend, split, selection } = plan.value;
  if (!canSend || !isFeeAccepted.value || !coinsOf.value) return;
  if (split !== undefined) return confirmSplit(split);
  const to = view.value.recipient.address!;
  const { txInfo, change } = buildSend(selection!, to, coinsOf.value.change);
  const transaction: Transaction = {
    txInfo,
    toAddress: to,
    changeAddress: change?.address,
    changePath: change?.path,
  };
  confirm(transaction);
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

  &__odd-fee {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    margin: 0 28px 8px 28px;
    padding: 10px 12px;
    border: 1px solid rgba(245, 158, 11, 0.35);
    border-radius: 10px;
    background: rgba(245, 158, 11, 0.1);
    font-size: 13px;
    line-height: 18px;
    color: @primaryLabel;
    cursor: pointer;

    input {
      flex-shrink: 0;
      margin: 2px 0 0;
    }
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
