<template>
  <app-dialog v-model="model" width="344px" is-centered>
    <div class="delete-account-form">
      <h3>Delete {{ account.name }}?</h3>

      <p class="delete-account-form__address">
        {{ network.displayAddress(account.address) }}
      </p>
      <p>
        This account was imported, so your recovery phrase can't bring it back.
        To add it again, you need its private key or keystore file.
      </p>
      <p v-if="account.walletType === WalletType.privkey">
        Its key is erased from this device the next time you enter your
        password.
      </p>

      <p v-if="error" class="delete-account-form__error">{{ error }}</p>

      <div class="delete-account-form__buttons">
        <div class="delete-account-form__buttons-cancel">
          <base-button
            title="Cancel"
            :click="closeWindow"
            :no-background="true"
          />
        </div>
        <div class="delete-account-form__buttons-send">
          <base-button
            title="Delete account"
            :click="deleteAccount"
            :disabled="isProcessing"
            :red="true"
          />
        </div>
      </div>
    </div>
  </app-dialog>
</template>

<script setup lang="ts">
import AppDialog from '@action/components/app-dialog/index.vue';
import { deleteAccount as remove } from '@/libs/keyring/client';
import BaseButton from '@action/components/base-button/index.vue';
import { EnkryptAccount, WalletType } from '@enkryptcom/types';
import { NodeType } from '@/types/provider';
import { PropType, ref } from 'vue';
import { accountChangeError } from '../account-change-error';

const model = defineModel<boolean>();
const closeWindow = () => {
  model.value = false;
};
const emit = defineEmits<{
  (e: 'update:init'): void;
}>();

const props = defineProps({
  network: {
    type: Object as PropType<NodeType>,
    default: () => ({}),
  },
  account: {
    type: Object as PropType<EnkryptAccount>,
    default: () => ({}),
  },
});
const isProcessing = ref(false);
const error = ref('');
const deleteAccount = async () => {
  isProcessing.value = true;
  try {
    await remove(props.account.address);
  } catch (e) {
    error.value = accountChangeError(e);
    isProcessing.value = false;
    return;
  }
  closeWindow();
  emit('update:init');
};
</script>

<style lang="less" scoped>
@import '@action/styles/theme.less';
.delete-account-form {
  padding: 16px;

  h3 {
    font-style: normal;
    font-weight: 700;
    font-size: 24px;
    line-height: 32px;
    color: @primaryLabel;
    margin: 0 0 12px 0;
    overflow-wrap: anywhere;
  }
  p {
    font-style: normal;
    font-weight: 400;
    font-size: 16px;
    line-height: 24px;
    color: @secondaryLabel;
    margin: 0 0 12px 0;
  }
  .delete-account-form__address {
    color: @primaryLabel;
    overflow-wrap: anywhere;
  }
  .delete-account-form__error {
    color: @error;
  }
  &__buttons {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-direction: row;
    width: 100%;
    &-cancel {
      width: 132px;
    }
    &-send {
      width: 172px;
    }
  }
}
</style>
