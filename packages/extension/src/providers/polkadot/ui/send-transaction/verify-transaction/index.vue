<template>
  <div class="container">
    <div class="verify-transaction">
      <custom-scrollbar
        ref="verifyScrollRef"
        class="verify-transaction__scroll-area"
      >
        <div class="verify-transaction__header">
          <h3>Verify Transaction</h3>
          <a class="verify-transaction__close" @click="back">
            <close-icon />
          </a>
        </div>
        <p
          v-if="message"
          class="verify-transaction__description"
          style="color: red"
          role="alert"
        >
          {{ message }}
        </p>
        <p class="verify-transaction__description">
          Double check the information and confirm transaction
        </p>
        <div
          v-if="shown"
          class="verify-transaction__info"
          :class="{ border: isHasScroll() }"
        >
          <verify-transaction-network :network="network" />
          <verify-transaction-account
            :name="params.fromAddressName"
            :address="network.displayAddress(params.fromAddress)"
            :from="true"
            :network="network"
          />
          <verify-transaction-account
            :address="shown.toAddress"
            :found-by="params.toName"
            :network="network"
          />
          <verify-transaction-amount
            :token="shown.token"
            :is-everything="shown.isEverything"
          />
          <verify-transaction-fee :fee="shown.fee" />
        </div>
      </custom-scrollbar>

      <div
        class="verify-transaction__buttons"
        :class="{ border: isHasScroll() }"
      >
        <div class="verify-transaction__buttons-cancel">
          <base-button
            :title="backTitle"
            :click="back"
            :gray="true"
            :disabled="isBusy"
          />
        </div>
        <div class="verify-transaction__buttons-send">
          <base-button :title="sendTitle" :click="send" :disabled="isBlocked" />
        </div>
      </div>
    </div>

    <send-process
      v-if="isDialogOpen && shown"
      v-model="isDialogOpen"
      :to-address="shown.toAddress"
      :network="network"
      :token="shown.token"
      :is-done="isDone"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, ComponentPublicInstance } from 'vue';
import CloseIcon from '@action/icons/common/close-icon.vue';
import BaseButton from '@action/components/base-button/index.vue';
import VerifyTransactionNetwork from '@/providers/common/ui/verify-transaction/verify-transaction-network.vue';
import VerifyTransactionAccount from '@/providers/common/ui/verify-transaction/verify-transaction-account.vue';
import VerifyTransactionAmount from '@/providers/common/ui/verify-transaction/verify-transaction-amount.vue';
import VerifyTransactionFee from '@/providers/common/ui/verify-transaction/verify-transaction-fee.vue';
import SendProcess from '@action/views/send-process/index.vue';
import CustomScrollbar from '@action/components/custom-scrollbar/index.vue';
import { DEFAULT_SUBSTRATE_NETWORK } from '@/libs/utils/networks';
import { useConfirm } from '@/providers/common/ui/verify-transaction/use-confirm';
import { SubstrateNetwork } from '../../../types/substrate-network';
import type { SubstrateConfirmParams } from '../../types';
import {
  ShownSubstrateSend,
  showSend,
  signSend,
} from '../../libs/confirm-send';

const verifyScrollRef = ref<ComponentPublicInstance<HTMLElement>>();
defineExpose({ verifyScrollRef });

const {
  params,
  network,
  shown,
  message,
  isDialogOpen,
  isDone,
  isBusy,
  isBlocked,
  sendTitle,
  backTitle,
  send,
  back,
} = useConfirm<SubstrateConfirmParams, SubstrateNetwork, ShownSubstrateSend>({
  network: DEFAULT_SUBSTRATE_NETWORK,
  load: showSend,
  sign: signSend,
});

const isHasScroll = () => {
  if (verifyScrollRef.value) {
    return verifyScrollRef.value.$el.classList.contains('ps--active-y');
  }

  return false;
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

.verify-transaction {
  width: 100%;
  height: 100%;
  box-sizing: border-box;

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

    &:hover {
      background: @black007;
    }
  }

  &__description {
    font-style: normal;
    font-weight: 400;
    font-size: 16px;
    line-height: 24px;
    color: @secondaryLabel;
    padding: 4px 141px 16px 32px;
    margin: 0;
  }

  &__info {
    border: 1px solid @gray02;
    box-sizing: border-box;
    border-radius: 10px;
    margin: 0 32px 0 32px;
  }

  &__buttons {
    position: absolute;
    left: 0;
    bottom: 0;
    padding: 0 32px 32px 32px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-direction: row;
    width: 100%;
    box-sizing: border-box;
    font-size: 0;

    &.border {
      box-shadow:
        0px 0px 6px rgba(0, 0, 0, 0.05),
        0px 0px 1px rgba(0, 0, 0, 0.25);
    }

    &-cancel {
      width: 170px;
    }

    &-send {
      width: 218px;
    }
  }

  &__scroll-area {
    position: relative;
    margin: auto;
    width: calc(~'100% + 53px');
    height: calc(~'100% - 88px');
    margin: 0;
    padding: 0 53px 0 0 !important;
    margin-right: -53px;
    box-sizing: border-box;

    &.ps--active-y {
      padding-bottom: 0 !important;
    }

    & > .ps__rail-y {
      right: 0 !important;
    }
  }
}
</style>
