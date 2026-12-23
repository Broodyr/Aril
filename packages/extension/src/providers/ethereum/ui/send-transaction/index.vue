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
        v-if="view.loadError"
        :error="view.loadError"
        :cancel="close"
        :retry="() => state.retry()"
      />

      <template v-else>
        <send-address-input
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

        <send-name-note :recipient="view.recipient" :network="network" />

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
          :amount="fieldOf(plan.amount)"
          :show-max="!!view.token && canSendAll(network, view.token)"
          :price="view.token?.price"
          :value="
            plan.amount && view.token
              ? fromBase(plan.amount.toString(), view.token.decimals)
              : '0'
          "
          :has-enough-balance="!plan.problem && !!plan.amount"
          @update:input-amount="state.setAmount($event)"
          @update:input-set-max="state.setMax()"
        />

        <send-fee-select
          :in-swap="false"
          :selected="view.tier"
          :fee="fees[view.tier]"
          @open-popup="open.fee = !open.fee"
        />

        <transaction-fee-view
          v-model="open.fee"
          :fees="fees"
          :selected="view.tier"
          :is-header="true"
          @gas-type-changed="selectTier"
        />

        <send-consent
          v-if="plan.warning"
          v-model="isAgreed"
          :text="plan.warning"
          agree="Send to it anyway."
        />

        <send-alert v-show="problem" :error-msg="problem" />

        <div class="send-transaction__buttons">
          <div class="send-transaction__buttons-cancel">
            <base-button title="Cancel" :click="close" :no-background="true" />
          </div>
          <div class="send-transaction__buttons-send">
            <base-button
              v-if="canRetry"
              title="Try again"
              :click="() => state.retry()"
            />
            <base-button
              v-else
              :title="titleOf(plan.amount)"
              :click="send"
              :disabled="!plan.canSend || !isAgreed"
            />
          </div>
        </div>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, PropType, ref } from 'vue';
import { useRoute } from 'vue-router';
import SendHeader from '@/providers/common/ui/send-transaction/send-header.vue';
import SendAddressInput from './components/send-address-input.vue';
import SendFromContactsList from '@/providers/common/ui/send-transaction/send-from-contacts-list.vue';
import SendContactsList from '@/providers/common/ui/send-transaction/send-contacts-list.vue';
import SendLoadError from '@/providers/common/ui/send-transaction/send-load-error.vue';
import SendNameNote from '@/providers/common/ui/send-transaction/send-name-note.vue';
import AssetsSelectList from '@action/views/assets-select-list/index.vue';
import SendTokenSelect from './components/send-token-select.vue';
import SendAlert from '@/providers/common/ui/send-transaction/send-alert.vue';
import SendInputAmount from '@/providers/common/ui/send-transaction/send-input-amount.vue';
import SendFeeSelect from '@/providers/common/ui/send-transaction/send-fee-select.vue';
import TransactionFeeView from '@action/views/transaction-fee/index.vue';
import SendConsent from '@/providers/common/ui/send-transaction/send-consent.vue';
import { useConsent } from '@/providers/common/ui/send-transaction/use-consent';
import BaseButton from '@action/components/base-button/index.vue';
import { AccountsHeaderData } from '@action/types/account';
import { parseCurrency } from '@/ui/action/utils/filters';
import { fromBase } from '@enkryptcom/utils';
import { GasFeeType, GasPriceTypes } from '@/providers/common/types';
import { defaultGasCostVals } from '@/providers/common/libs/default-vals';
import { toFeeInfo } from '@/providers/common/libs/fee-info';
import {
  ConfirmParams,
  useSend,
} from '@/providers/common/ui/send-transaction/use-send';
import { GenericNameResolver, CoinType } from '@/libs/name-resolver';
import { worth } from '@/libs/market-data/prices';
import { EvmNetwork } from '../../types/evm-network';
import { Erc20Token } from '../../types/erc20-token';
import {
  canSendAll,
  EVM_TIERS,
  EvmTier,
  packTier,
  planSend,
  prepareSend,
} from '../../libs/send';
import type { PreparedTransaction } from '../../libs/transaction/prepared';
import type { EvmConfirmParams } from '../types';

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

const route = useRoute();
const { network } = props;
const addressInputTo = ref();
const { contract }: { contract?: string } = JSON.parse(
  (route.params.tokenData as string) || '{}',
);
const nameResolver = new GenericNameResolver();

const {
  state,
  view,
  open,
  canRetry,
  confirm,
  close,
  selectFrom,
  selectTo,
  selectToken,
  selectTier,
  fieldOf,
  titleOf,
} = useSend<Erc20Token, PreparedTransaction>(
  {
    loadTokens: from => network.getAllTokens(from) as Promise<Erc20Token[]>,
    tokenId: token => token.contract,
    isAddress: address => network.isAddress(address),
    lookUpName: name =>
      nameResolver.resolveName(name, [network.name as CoinType, 'ETH']),
    loadTerms: question => prepareSend(network, question),
  },
  {
    network,
    accountInfo: () => props.accountInfo,
    tokenId: contract,
    // Fork (WP12): the exposed-account card opens Send with its target and Max
    // (see network-assets-evm-exposed-banner.vue)
    to: route.query.moveTo as string | undefined,
    isMax: route.query.max === '1',
    // Upstream meant this for Ethereum and BNB, and the cheapest tier for the
    // rest; its comparison was always true, and that is the better choice: the
    // cheapest has no room for a base fee that rises.
    tier: GasPriceTypes.REGULAR,
  },
);

const plan = computed(() => planSend(view.value, network));
const isAgreed = useConsent(() => plan.value.warning);

const fees = computed<GasFeeType>(() => {
  const { terms, coin } = view.value;
  if (!terms) return defaultGasCostVals;
  return Object.fromEntries(
    EVM_TIERS.map(tier => [
      tier,
      toFeeInfo(
        fromBase(terms.tiers[tier].fee.toString(), network.decimals),
        network.currencyName,
        coin?.price,
      ),
    ]),
  ) as unknown as GasFeeType;
});

const problem = computed(() => {
  const { problem, short } = plan.value;
  if (!short || !problem) return problem;
  // in dollars too, if the coin has a price
  const value = worth(
    fromBase(short.toString(), network.decimals),
    view.value.coin?.price,
  );
  return value
    ? problem.replace(' short.', ` (${parseCurrency(value)}) short.`)
    : problem;
});

const send = () => {
  const { token, terms, recipient, isMax, tier } = view.value;
  if (!plan.value.canSend || !isAgreed.value || !token || !terms) return;
  const transaction: Omit<EvmConfirmParams, keyof ConfirmParams> = {
    prepared: packTier(terms, tier as EvmTier),
    tier: tier as EvmTier,
    contract: token.contract,
    toAddress: recipient.address!,
    isMax,
    coinPrice: view.value.coin?.price ?? null,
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

  // always in view, and what is above can be scrolled clear of them
  &__buttons {
    position: sticky;
    bottom: 0;
    flex-shrink: 0;
    margin-top: auto;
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
        box-shadow: 0 4px 12px color-mix(in srgb, @primary 30%, transparent);
        transition: all 200ms ease-in-out;

        &:hover:not(:disabled) {
          transform: translateY(-1px);
          box-shadow: 0 6px 16px color-mix(in srgb, @primary 40%, transparent);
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
      border: 3px solid color-mix(in srgb, @primary 15%, transparent);
      border-top-color: @primary;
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
