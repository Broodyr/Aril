<template>
  <import-account-header v-bind="$attrs" :is-back="true" />

  <div class="import-account-private-key" :class="{ process: isProcessing }">
    <h2>Import account with Private Key</h2>
    <p class="import-account-private-key__desc">
      Enter your private key string here
    </p>

    <textarea
      v-model="privKey"
      autocomplete="off"
      class="import-account-private-key__input"
      :class="{ error: !keyPair }"
      placeholder="Private key"
      autofocus
      @input="accountAlreadyExists = false"
      @keyup.enter="importAction"
    >
    </textarea>

    <p class="import-account-private-key__error">{{ error }}</p>

    <base-button
      title="Import account"
      :click="importAction"
      :disabled="!keyPair"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, type PropType } from 'vue';
import ImportAccountHeader from '../components/import-account-header.vue';
import BaseButton from '@action/components/base-button/index.vue';
import { type KeyPairAdd } from '@enkryptcom/types';
import PublicKeyRing from '@/libs/keyring/public-keyring';
import { BaseNetwork } from '@/types/base-network';
import { ProviderName } from '@/types/provider';
import { readPrivateKey } from '../read-private-key';

const isProcessing = ref(false);
const privKey = ref('');

const props = defineProps({
  network: {
    type: Object as PropType<BaseNetwork>,
    default: () => ({}),
  },
});

const emit = defineEmits<{
  (e: 'update:wallet', keypair: KeyPairAdd): void;
}>();

const accountAlreadyExists = ref(false);

const keyPair = computed(() =>
  readPrivateKey(props.network.provider, privKey.value),
);

const CHAINS: Partial<Record<ProviderName, string>> = {
  [ProviderName.ethereum]: 'Ethereum',
  [ProviderName.bitcoin]: 'Bitcoin',
  [ProviderName.solana]: 'Solana',
};
const error = computed(() => {
  if (accountAlreadyExists.value) return 'This account has already been added';
  if (!privKey.value.trim() || keyPair.value) return '';
  return `This is not a valid ${CHAINS[props.network.provider]} private key`;
});

const importAction = async () => {
  const account = keyPair.value;
  if (!account) return;
  if (await new PublicKeyRing().accountAlreadyAdded(account.address)) {
    accountAlreadyExists.value = true;
    return;
  }
  privKey.value = '';
  emit('update:wallet', account);
};
</script>

<style lang="less">
@import '@action/styles/theme.less';

.import-account-private-key {
  width: 100%;

  &.process {
    height: 228px;
    overflow: hidden;
  }

  h2 {
    font-style: normal;
    font-weight: 700;
    font-size: 34px;
    line-height: 40px;
    letter-spacing: 0.25px;
    color: @primaryLabel;
    margin: 0 0 24px 0;
  }

  &__desc {
    font-style: normal;
    font-weight: 400;
    font-size: 16px;
    line-height: 24px;
    color: @secondaryLabel;
    margin: 0 0 8px 0;
  }

  &__input {
    width: 100%;
    height: auto;
    background: @primaryBg;
    font-family: 'Roboto';
    box-sizing: border-box;
    border-radius: 10px;
    margin-bottom: 8px;
    resize: none;
    font-style: normal;
    font-weight: 400;
    font-size: 14px;
    line-height: 20px;
    color: @primaryLabel;
    outline: none !important;
    padding: 10px 12px;
    border: 2px solid @primary;
    &.error {
      border: 2px solid @error;
    }
  }

  &__error {
    color: @error;
    font-size: 14px;
    line-height: 16px;
    min-height: 16px;
    text-align: left;
    margin: 0px;
    margin-bottom: 16px;
  }
}
</style>
