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
          <verify-transaction-amount :token="shown.token" />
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
import { DEFAULT_EVM_NETWORK } from '@/libs/utils/networks';
import { useConfirm } from '@/providers/common/ui/verify-transaction/use-confirm';
import { EvmNetwork } from '../../../types/evm-network';
import type { EvmConfirmParams } from '../../types';
import { ShownEvmSend, showSend, signSend } from '../../libs/confirm-send';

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
} = useConfirm<EvmConfirmParams, EvmNetwork, ShownEvmSend>({
  network: DEFAULT_EVM_NETWORK,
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
  overflow: hidden;

  &::before {
    content: '';
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    height: 180px;
    pointer-events: none;
    z-index: 0;
  }
}

.verify-transaction {
  width: 100%;
  height: 100%;
  box-sizing: border-box;
  position: relative;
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

  &__header {
    position: relative;
    padding: 20px 72px 8px 24px;

    h3 {
      font-style: normal;
      font-weight: 700;
      font-size: 22px;
      line-height: 28px;
      color: @primaryLabel;
      margin: 0;
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
      background-clip: text;
    }
  }

  &__close {
    position: absolute;
    top: 14px;
    right: 16px;
    border-radius: 10px;
    cursor: pointer;
    transition: all 200ms ease-in-out;
    padding: 6px;
    display: flex;
    align-items: center;
    justify-content: center;

    &:hover {
      background: @black006;
      transform: scale(1.05);
    }

    &:active {
      transform: scale(0.95);
    }
  }

  &__description {
    font-style: normal;
    font-weight: 400;
    font-size: 14px;
    line-height: 20px;
    color: @secondaryLabel;
    padding: 4px 24px 16px 24px;
    margin: 0;
  }

  &__info {
    background: @primaryBg;
    border: 1.5px solid @black006;
    box-sizing: border-box;
    border-radius: 16px;
    margin: 0 24px;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.04);
    overflow: hidden;
    animation: infoFadeIn 400ms ease-out 100ms backwards;

    @keyframes infoFadeIn {
      from {
        opacity: 0;
        transform: translateY(10px);
      }
      to {
        opacity: 1;
        transform: translateY(0);
      }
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

    &.border {
      box-shadow:
        0px 0px 6px rgba(0, 0, 0, 0.05),
        0px 0px 1px rgba(0, 0, 0, 0.25);
    }

    &-cancel {
      flex: 1;
      min-width: 0;

      :deep(.base-button) {
        border: 1.5px solid @black01;
        border-radius: 12px;
        font-weight: 600;
        transition: all 200ms ease-in-out;

        &:hover:not(:disabled) {
          border-color: @black02;
          background: @black002;
        }
      }
    }

    &-send {
      flex: 1.4;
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
