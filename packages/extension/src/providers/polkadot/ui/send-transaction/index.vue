<template>
  <div class="container">
    <div class="send-transaction">
      <div class="send-transaction__header">
        <h3>Send</h3>
        <a class="send-transaction__close" @click="close">
          <close-icon />
        </a>
      </div>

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
          @update:paste-from-clipboard="addressInputTo.pasteFromClipboard()"
          @close="open.to = $event"
        />

        <send-name-note :recipient="view.recipient" :network="network" />

        <send-token-select
          :token="view.token ?? loadingToken"
          @update:toggle-token-select="open.token = !open.token"
        />

        <assets-select-list
          v-model="open.token"
          :assets="view.tokens"
          :is-loading="view.isLoading"
          @update:select-asset="selectToken"
        />

        <send-input-amount
          :amount="fieldOf(plan.amount)"
          :show-max="!!view.token"
          :price="view.token?.price"
          :value="
            view.token
              ? fromBase((plan.amount ?? 0n).toString(), view.token.decimals)
              : '0'
          "
          :has-enough-balance="plan.hasEnough"
          @update:input-amount="state.setAmount($event)"
          @update:input-set-max="state.setMax()"
        />

        <send-fee-select
          v-if="!plan.problems.some(p => p.kind === 'leavesTooLittle')"
          :fee="fee ?? { nativeSymbol: network.currencyName }"
        />

        <send-consent
          v-if="plan.warning"
          v-model="isAgreed"
          :text="plan.warning"
          agree="Send to it anyway."
        />

        <send-alert
          v-for="problem in plan.problems"
          :key="problem.kind"
          :problem="problem"
          :currency="network.currencyName"
        />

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
import CloseIcon from '@action/icons/common/close-icon.vue';
import SendAddressInput from './components/send-address-input.vue';
import SendContactsList from '@/providers/common/ui/send-transaction/send-contacts-list.vue';
import SendFromContactsList from '@/providers/common/ui/send-transaction/send-from-contacts-list.vue';
import SendLoadError from '@/providers/common/ui/send-transaction/send-load-error.vue';
import SendNameNote from '@/providers/common/ui/send-transaction/send-name-note.vue';
import SendTokenSelect from './components/send-token-select.vue';
import AssetsSelectList from '@action/views/assets-select-list/index.vue';
import SendInputAmount from '@/providers/common/ui/send-transaction/send-input-amount.vue';
import SendFeeSelect from './components/send-fee-select.vue';
import SendAlert from './components/send-alert.vue';
import SendConsent from '@/providers/common/ui/send-transaction/send-consent.vue';
import { useConsent } from '@/providers/common/ui/send-transaction/use-consent';
import BaseButton from '@action/components/base-button/index.vue';
import { AccountsHeaderData } from '@action/types/account';
import { fromBase } from '@enkryptcom/utils';
import { GenericNameResolver } from '@/libs/name-resolver';
import { toFeeInfo } from '@/providers/common/libs/fee-info';
import { LONG_PATIENCE } from '@/providers/common/libs/send/waits';
import {
  ConfirmParams,
  useSend,
} from '@/providers/common/ui/send-transaction/use-send';
import { SubstrateNetwork } from '../../types/substrate-network';
import { SubstrateToken } from '../../types/substrate-token';
import { SubstrateNativeToken } from '../../types/substrate-native-token';
import {
  loadTokens,
  planSend,
  prepareSend,
  SubstrateTerms,
} from '../../libs/send';
import { isAccountAddress, whyNotAddress } from '../../libs/address';
import type { SubstrateConfirmParams } from '../types';

const props = defineProps({
  network: {
    type: Object as PropType<SubstrateNetwork>,
    default: () => ({}),
  },
  accountInfo: {
    type: Object as PropType<AccountsHeaderData>,
    default: () => ({}),
  },
});

const { network } = props;
const addressInputTo = ref();
const nameResolver = new GenericNameResolver();
const loadingToken = new SubstrateNativeToken({
  icon: network.icon,
  balance: '0',
  name: 'loading',
  symbol: 'loading',
  decimals: 12,
});

/** Assets have a number; what is left are the coin and named tokens. */
const tokenId = (token: SubstrateToken): string =>
  token instanceof SubstrateNativeToken
    ? 'coin'
    : JSON.stringify([
        (token as any).id,
        (token as any).assetType,
        (token as any).lookupValue,
      ]);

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
  fieldOf,
  titleOf,
} = useSend<SubstrateToken, SubstrateTerms>(
  {
    loadTokens: from => loadTokens(network, from),
    tokenId,
    isAddress: isAccountAddress,
    whyNot: whyNotAddress,
    lookUpName: name => nameResolver.resolveName(name, ['DOT', 'KSM']),
    loadTerms: question => prepareSend(network, question),
    patience: LONG_PATIENCE,
  },
  { network, accountInfo: () => props.accountInfo },
);

const plan = computed(() => planSend(view.value, network));
const isAgreed = useConsent(() => plan.value.warning);
const fee = computed(() =>
  plan.value.fee === undefined
    ? null
    : toFeeInfo(
        fromBase(plan.value.fee.toString(), network.decimals),
        network.currencyName,
        view.value.coin?.price,
      ),
);

const send = () => {
  const { terms, coin } = view.value;
  if (!plan.value.canSend || !isAgreed.value || !terms) return;
  const transaction: Omit<SubstrateConfirmParams, keyof ConfirmParams> = {
    call: terms.call,
    toAddress: view.value.recipient.address!,
    fee: terms.fee.toString(),
    coinPrice: coin?.price ?? null,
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
}

.send-transaction {
  width: 100%;
  height: 100%;
  box-sizing: border-box;
  position: relative;
  overflow-y: auto;
  overflow-x: hidden;

  &__header {
    position: relative;
    padding: 24px 72px 12px 32px;

    h3 {
      font-style: normal;
      font-weight: 700;
      font-size: 24px;
      line-height: 32px;
      color: @primaryLabel;
      margin: 0;
    }
  }

  &__close {
    position: absolute;
    top: 20px;
    right: 24px;
    border-radius: 8px;
    cursor: pointer;
    transition: background 300ms ease-in-out;
    font-size: 0;

    &:hover {
      background: @black007;
    }
  }

  &__buttons {
    position: sticky;
    bottom: 0;
    z-index: 10;
    background: @primaryBg;
    padding: 5px 32px 32px 32px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-direction: row;
    width: 100%;
    box-sizing: border-box;

    &-cancel {
      width: 170px;
    }

    &-send {
      width: 218px;
    }
  }
}
</style>
